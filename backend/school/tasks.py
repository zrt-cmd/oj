import logging
import time
from celery import shared_task
from django.utils import timezone
from .models import AssistantTurn, HintRequest, Run, Submission

logger = logging.getLogger(__name__)


@shared_task
def transcribe_recording(identifier):
    from .transcription import process_recording
    process_recording(identifier)


@shared_task
def answer_assistant(identifier):
    from .ai import flash_reply, ModelUnavailable, SchoolLookup
    from .tutoring import evidence_sources, parse_tutor_reply, teaching_history, teaching_spec, version_conflict, visible_answer
    from .knowledge import retrieve_cards
    from .media_store import exchange
    turns = AssistantTurn.objects.filter(pk=identifier)
    if not turns.filter(status='queued').update(status='running', updated_at=timezone.now()):
        return
    last_write = 0

    def progress(text):
        nonlocal last_write
        if teaching:
            text = visible_answer(text)
        now = time.monotonic()
        if now - last_write > 0.45:
            turns.filter(status='running').update(answer=text[:12000], updated_at=timezone.now())
            last_write = now

    try:
        turn = turns.select_related('parent').get()
        image = turn.context.pop('image', None)
        key = turn.context.pop('frame_key', None)
        if key or image:
            turns.update(context=turn.context)
        if key:
            with exchange() as store:
                raw_frame = store.getdel(key)
            if raw_frame is None:
                raise ModelUnavailable('本次画面已过期，请重新附上画面再提问。')
            image = raw_frame.decode('ascii')
        sources = evidence_sources(turn.context, bool(image))
        conversation, level = teaching_history(turn)
        if any(entry.get('曾附代码') for entry in conversation):
            sources['prior_code'] = '同版本的前轮代码选区'
        teaching = turn.context.get('当前页面') == '云码空间' or len(sources) > 1
        if teaching:
            turn.context['hint_level'] = level
        if turn.context.get('材料冲突'):
            answer, diagnosis = version_conflict(turn.context, sources)
            turns.filter(status='running').update(status='succeeded', answer=answer,
                context={**turn.context, 'diagnosis': diagnosis}, updated_at=timezone.now())
            return
        model_data = {k: v for k, v in turn.context.items() if k not in ('assignment_id', 'diagnosis')}
        if teaching:
            model_data['本轮教学协议'] = teaching_spec(turn.context, sources)
            cards = retrieve_cards(turn)
            if cards:
                model_data['教师已审核课程卡'] = cards
        answer = flash_reply({'本站入口': {'首页': '公开介绍', '高校空间': '班级、作业与成绩',
                                       '云码空间': '选题后在代码编辑区选语言、运行样例和提交'},
                             '此前对话': conversation, **model_data, '当前问题': turn.question},
                             image=image, progress=progress,
                             structured_tutor=teaching,
                             allow_lookup=not image and not any(k in turn.context for k in ('当前题目', '本人运行', '本次提交', '手动选中的代码')))
        fields = {'status': 'succeeded', 'answer': answer}
        if teaching:
            fields['answer'], diagnosis = parse_tutor_reply(answer, sources, level, cards)
            for card in diagnosis.get('course_cards', []):
                fields['answer'] += f'\n\n课程知识卡《{card["title"]}》 v{card["version"]}\n{card["body"]}'
            fields['context'] = {**turn.context, 'diagnosis': diagnosis}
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
