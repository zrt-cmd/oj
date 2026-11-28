import logging
import time
from celery import shared_task
from django.utils import timezone
from .models import AssistantTurn, HintRequest, Run, Submission

logger = logging.getLogger(__name__)


@shared_task
def answer_assistant(identifier):
    from .ai import flash_reply, ModelUnavailable, SchoolLookup
    turns = AssistantTurn.objects.filter(pk=identifier)
    if not turns.filter(status='queued').update(status='running', updated_at=timezone.now()):
        return
    last_write = 0

    def progress(text):
        nonlocal last_write
        now = time.monotonic()
        if now - last_write > 0.45:
            turns.filter(status='running').update(answer=text[:12000], updated_at=timezone.now())
            last_write = now

    try:
        turn = turns.select_related('parent').get()
        image = turn.context.pop('image', None)
        if image:
            turns.update(context=turn.context)
        conversation = []
        parent = turn.parent
        for _ in range(3):
            if not parent or parent.owner_id != turn.owner_id:
                break
            old_problem = parent.context.get('当前题目', {}).get('编号')
            new_problem = turn.context.get('当前题目', {}).get('编号')
            if parent.context.get('当前页面') != turn.context.get('当前页面') or old_problem != new_problem:
                break
            conversation.append({'问题': parent.question, '回答': parent.answer[:1600],
                                 '曾附代码': parent.context.get('手动选中的代码', '')[:1500]})
            parent = parent.parent
        answer = flash_reply({'本站入口': {'首页': '公开介绍', '高校空间': '班级、作业与成绩',
                                       '云码空间': '选题后在代码编辑区选语言、运行样例和提交'},
                             '此前对话': conversation[::-1], **turn.context, '当前问题': turn.question},
                             image=image, progress=progress,
                             allow_lookup=not image and not any(k in turn.context for k in ('当前题目', '本人运行', '本次提交', '手动选中的代码')))
        fields = {'status': 'succeeded', 'answer': answer}
    except SchoolLookup as action:
        # Only keep the tool identifier. Its answer must be read under current permissions.
        fields = {'status': 'succeeded', 'answer': '', 'context': {**turn.context, 'lookup': action.args[0]}}
    except ModelUnavailable as exc:
        fields = {'status': 'failed', 'error': str(exc)}
    except Exception:
        logger.exception('Assistant turn %s failed', identifier)
        fields = {'status': 'failed', 'error': '助教暂时无法处理本次提问，请稍后重试。'}
    turns.filter(status='running').update(**fields, updated_at=timezone.now())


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
