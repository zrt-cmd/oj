import logging
from celery import shared_task
from django.utils import timezone
from .models import HintRequest, Run, Submission

logger = logging.getLogger(__name__)


@shared_task
def judge_submission(identifier):
    claimed = Submission.objects.filter(pk=identifier, status='queued').update(status='running', updated_at=timezone.now())
    if not claimed:
        return
    submission = Submission.objects.get(pk=identifier)
    logger.info('Submission id=%s claimed', identifier)
    try:
        from .judging import grade_submission
        verdict, report = grade_submission(submission)
        completed = Submission.objects.filter(pk=identifier, status='running').update(
            status='succeeded', verdict=verdict, report=report, error='', updated_at=timezone.now())
        if completed:
            logger.info('Submission id=%s finished status=succeeded verdict=%s', identifier, verdict)
        else:
            logger.warning('Submission id=%s result discarded after state changed', identifier)
    except Exception:
        logger.exception('Submission %s failed', identifier)
        failed = Submission.objects.filter(pk=identifier, status='running').update(
            status='failed', error='评测服务未能完成任务，请管理员检查队列及沙箱。', updated_at=timezone.now())
        if failed:
            logger.info('Submission id=%s finished status=failed', identifier)
        else:
            logger.warning('Submission id=%s failure discarded after state changed', identifier)


@shared_task
def run_code(identifier):
    """Practice run: never writes a suggestion/verdict, history or grade record."""
    claimed = Run.objects.filter(pk=identifier, status='queued').update(status='running', updated_at=timezone.now())
    if not claimed:
        return
    run = Run.objects.select_related('problem', 'sample').get(pk=identifier)
    logger.info('Run id=%s claimed', identifier)
    try:
        from .judging import normalized_output, prepare_program, sandbox_metrics, validate_sandbox_result
        with prepare_program(run.language, run.code) as program:
            result = program.compile_result
            if result is None:
                result = validate_sandbox_result(
                    program.run(run.stdin, run.problem.time_limit_ms, run.problem.memory_limit_mb))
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
            payload['matched'] = (sandbox_status == 'Accepted' and payload['exit_status'] == 0
                                  and normalized_output(payload['stdout']) == normalized_output(run.sample.expected_stdout))
        completed = Run.objects.filter(pk=identifier, status='running').update(
            status='succeeded', result=payload, error='', updated_at=timezone.now())
        if completed:
            logger.info('Run id=%s finished status=succeeded sandbox=%s', identifier, sandbox_status)
        else:
            logger.warning('Run id=%s result discarded after state changed', identifier)
    except Exception:
        logger.exception('Run %s failed', identifier)
        failed = Run.objects.filter(pk=identifier, status='running').update(
            status='failed', error='运行服务未能完成任务，请管理员检查队列及沙箱。', updated_at=timezone.now())
        if failed:
            logger.info('Run id=%s finished status=failed', identifier)
        else:
            logger.warning('Run id=%s failure discarded after state changed', identifier)


@shared_task
def generate_hint(identifier):
    if not HintRequest.objects.filter(pk=identifier, status='queued').update(status='running', updated_at=timezone.now()):
        return
    hint = HintRequest.objects.select_related('submission').get(pk=identifier)
    logger.info('Hint id=%s claimed', identifier)
    try:
        from django.conf import settings
        if settings.AI_PROVIDER == 'disabled':
            raise RuntimeError('AI 助教尚未配置。')
        from .ai import generate_guidance
        answer = generate_guidance(hint)
        HintRequest.objects.filter(pk=identifier).update(status='succeeded', answer=answer, updated_at=timezone.now())
        logger.info('Hint id=%s finished status=succeeded', identifier)
    except Exception:
        logger.exception('Hint %s failed', identifier)
        HintRequest.objects.filter(pk=identifier).update(
            status='failed', error='AI 助教未配置或模型服务暂不可用，请管理员检查。', updated_at=timezone.now())
        logger.info('Hint id=%s finished status=failed', identifier)
