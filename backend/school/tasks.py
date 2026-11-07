import logging
from celery import shared_task
from django.utils import timezone
from .models import HintRequest, Submission

logger = logging.getLogger(__name__)


@shared_task
def judge_submission(identifier):
    claimed = Submission.objects.filter(pk=identifier, status='queued').update(status='running', updated_at=timezone.now())
    if not claimed:
        return
    submission = Submission.objects.get(pk=identifier)
    try:
        from .judging import grade_submission
        verdict, report = grade_submission(submission)
        Submission.objects.filter(pk=identifier, status='running').update(
            status='succeeded', verdict=verdict, report=report, error='', updated_at=timezone.now())
    except Exception:
        logger.exception('Submission %s failed', identifier)
        Submission.objects.filter(pk=identifier, status='running').update(
            status='failed', error='评测服务未能完成任务，请管理员检查队列及沙箱。', updated_at=timezone.now())


@shared_task
def generate_hint(identifier):
    if not HintRequest.objects.filter(pk=identifier, status='queued').update(status='running', updated_at=timezone.now()):
        return
    hint = HintRequest.objects.select_related('submission').get(pk=identifier)
    try:
        from django.conf import settings
        if settings.AI_PROVIDER == 'disabled':
            raise RuntimeError('AI 助教尚未配置。')
        from .ai import generate_guidance
        answer = generate_guidance(hint)
        HintRequest.objects.filter(pk=identifier).update(status='succeeded', answer=answer, updated_at=timezone.now())
    except Exception:
        logger.exception('Hint %s failed', identifier)
        HintRequest.objects.filter(pk=identifier).update(
            status='failed', error='AI 助教未配置或模型服务暂不可用，请管理员检查。', updated_at=timezone.now())
