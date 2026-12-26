from datetime import timedelta
import logging
import os
import socket
from celery import shared_task
from django.conf import settings
from django.utils import timezone
from .judge_languages import effective_limits
from .models import HintRequest, Problem, Run, Submission

logger = logging.getLogger(__name__)


def _worker_id():
    return f'{socket.gethostname()}:{os.getpid()}'


def _lease_deadline():
    seconds = getattr(settings, 'JUDGE_LEASE_SECONDS', 180)
    return timezone.now() + timedelta(seconds=seconds)


@shared_task
def judge_submission(identifier):
    worker = _worker_id()
    now = timezone.now()
    claimed = Submission.objects.filter(pk=identifier, status='queued').update(
        status='running', lease_owner=worker, lease_expires_at=_lease_deadline(), updated_at=now,
    )
    if not claimed:
        return
    submission = Submission.objects.get(pk=identifier)
    logger.info('Submission id=%s claimed worker=%s', identifier, worker)

    def renew_lease():
        Submission.objects.filter(pk=identifier, status='running', lease_owner=worker).update(
            lease_expires_at=_lease_deadline(), updated_at=timezone.now(),
        )

    try:
        from .judging import grade_submission
        try:
            verdict, report = grade_submission(submission, renew_lease=renew_lease)
        except TypeError:
            # Compatibility with mocks that stub grade_submission(submission) without kwargs.
            verdict, report = grade_submission(submission)
        completed = Submission.objects.filter(pk=identifier, status='running').update(
            status='succeeded', verdict=verdict, report=report, error='',
            lease_owner='', lease_expires_at=None, updated_at=timezone.now())
        if completed:
            logger.info('Submission id=%s finished status=succeeded verdict=%s', identifier, verdict)
        else:
            logger.warning('Submission id=%s result discarded after state changed', identifier)
    except Exception:
        logger.exception('Submission %s failed', identifier)
        failed = Submission.objects.filter(pk=identifier, status='running').update(
            status='failed', error='评测服务未能完成任务，请管理员检查队列及沙箱。',
            lease_owner='', lease_expires_at=None, updated_at=timezone.now())
        if failed:
            logger.info('Submission id=%s finished status=failed', identifier)
        else:
            logger.warning('Submission id=%s failure discarded after state changed', identifier)


@shared_task
def run_code(identifier):
    """Practice run: never writes a suggestion/verdict, history or grade record."""
    worker = _worker_id()
    now = timezone.now()
    claimed = Run.objects.filter(pk=identifier, status='queued').update(
        status='running', lease_owner=worker, lease_expires_at=_lease_deadline(), updated_at=now,
    )
    if not claimed:
        return
    run = Run.objects.select_related('problem', 'sample').get(pk=identifier)
    logger.info('Run id=%s claimed worker=%s', identifier, worker)
    try:
        from .judging import (
            _FUNCTIONAL_HARNESS, FUNC_MISSING_TORCH_MARKER, SandboxUnavailable,
            compare_functional_output, float_output_matches, normalized_output,
            prepare_program, run_python, sandbox_metrics, validate_sandbox_result,
        )
        eff_time, eff_mem = effective_limits(run.language, run.problem.time_limit_ms, run.problem.memory_limit_mb)
        if run.problem.judge_mode == Problem.JudgeMode.FUNCTIONAL:
            if run.language != 'python':
                raise SandboxUnavailable('函数式评测当前仅支持 Python。')
            result = validate_sandbox_result(
                run_python(
                    _FUNCTIONAL_HARNESS, run.stdin, eff_time, eff_mem,
                    extra_files={'learner_module.py': {'content': run.code}},
                )
            )
            if FUNC_MISSING_TORCH_MARKER in result.get('files', {}).get('stderr', ''):
                raise SandboxUnavailable('判题沙箱未安装 PyTorch 运行时，无法执行该 PaperLeet 函数题。')
        else:
            with prepare_program(run.language, run.code) as program:
                result = program.compile_result
                if result is None:
                    result = validate_sandbox_result(program.run(run.stdin, eff_time, eff_mem))
        sandbox_status = result.get('status')
        metrics = sandbox_metrics(result)
        payload = {
            'sandbox_status': sandbox_status,
            'stdout': result.get('files', {}).get('stdout', ''),
            'stderr': result.get('files', {}).get('stderr', ''),
            'exit_status': result.get('exitStatus'),
            **metrics,
        }
        if run.is_sample and run.sample_id:
            if sandbox_status == 'Accepted' and payload['exit_status'] == 0:
                if run.problem.judge_mode == Problem.JudgeMode.FLOAT:
                    payload['matched'] = float_output_matches(
                        payload['stdout'], run.sample.expected_stdout, run.problem.float_tolerance,
                    )
                elif run.problem.judge_mode == Problem.JudgeMode.FUNCTIONAL:
                    payload['matched'] = compare_functional_output(
                        payload['stdout'], run.sample.expected_stdout, run.problem.float_tolerance,
                    )
                else:
                    payload['matched'] = normalized_output(payload['stdout']) == normalized_output(run.sample.expected_stdout)
            else:
                payload['matched'] = False
        completed = Run.objects.filter(pk=identifier, status='running').update(
            status='succeeded', result=payload, error='',
            lease_owner='', lease_expires_at=None, updated_at=timezone.now())
        if completed:
            logger.info('Run id=%s finished status=succeeded sandbox=%s', identifier, sandbox_status)
        else:
            logger.warning('Run id=%s result discarded after state changed', identifier)
    except Exception:
        logger.exception('Run %s failed', identifier)
        failed = Run.objects.filter(pk=identifier, status='running').update(
            status='failed', error='运行服务未能完成任务，请管理员检查队列及沙箱。',
            lease_owner='', lease_expires_at=None, updated_at=timezone.now())
        if failed:
            logger.info('Run id=%s finished status=failed', identifier)
        else:
            logger.warning('Run id=%s failure discarded after state changed', identifier)


@shared_task
def generate_hint(identifier):
    worker = _worker_id()
    if not HintRequest.objects.filter(pk=identifier, status='queued').update(
        status='running', lease_owner=worker, lease_expires_at=_lease_deadline(), updated_at=timezone.now(),
    ):
        return
    hint = HintRequest.objects.select_related('submission').get(pk=identifier)
    logger.info('Hint id=%s claimed worker=%s', identifier, worker)
    try:
        if settings.AI_PROVIDER == 'disabled':
            raise RuntimeError('AI 助教尚未配置。')
        from .ai import generate_guidance
        answer = generate_guidance(hint)
        HintRequest.objects.filter(pk=identifier).update(
            status='succeeded', answer=answer,
            lease_owner='', lease_expires_at=None, updated_at=timezone.now())
        logger.info('Hint id=%s finished status=succeeded', identifier)
    except Exception:
        logger.exception('Hint %s failed', identifier)
        HintRequest.objects.filter(pk=identifier).update(
            status='failed', error='AI 助教未配置或模型服务暂不可用，请管理员检查。',
            lease_owner='', lease_expires_at=None, updated_at=timezone.now())
        logger.info('Hint id=%s finished status=failed', identifier)


@shared_task
def maintain_judge_reliability():
    """Periodic maintenance: dispatch pending outbox entries and recover expired leases."""
    from .services import dispatch_pending_outbox, recover_expired_leases
    outbox_stats = dispatch_pending_outbox()
    recovered = recover_expired_leases()
    logger.info('Maintenance finished outbox=%s recovered=%s', outbox_stats, recovered)
    return {'outbox': outbox_stats, 'recovered': recovered}
