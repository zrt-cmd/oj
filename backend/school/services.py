"""Application operations shared by REST endpoints and compatibility routes."""
import hashlib
import logging
import uuid
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from .models import Assignment, HintRequest, Problem, Submission
from .permissions import is_teacher

logger = logging.getLogger(__name__)


def visible_problems(user):
    qs = Problem.objects.all()
    return qs if user.is_superuser else qs.filter(Q(published=True) | Q(owner=user))


def visible_assignments(user):
    qs = Assignment.objects.select_related('classroom').prefetch_related('problems')
    if user.is_superuser:
        return qs
    return qs.filter(Q(classroom__teacher=user) | Q(classroom__students=user, published=True)).distinct()


def visible_submissions(user):
    qs = Submission.objects.select_related('problem', 'owner', 'assignment__classroom')
    if user.is_superuser:
        return qs
    # A teacher can inspect a student's work only when submitted to their assignment.
    return qs.filter(Q(owner=user) | Q(assignment__classroom__teacher=user)).distinct()


def publish(instance, task, queue):
    """DB is the source of truth; an unavailable broker is a visible failure."""
    try:
        task.apply_async(args=[str(instance.pk)], queue=queue, retry=False)
    except Exception:
        logger.exception('Could not publish %s job %s', queue, instance.pk)
        type(instance).objects.filter(pk=instance.pk, status='queued').update(
            status='failed', error='任务队列暂不可用，请联系管理员后重新提交。', updated_at=timezone.now(),
        )
        instance.refresh_from_db()


def create_submission(user, data):
    try:
        identifier = uuid.UUID(str(data.get('id'))) if data.get('id') else uuid.uuid4()
    except (ValueError, TypeError):
        raise ValidationError({'id': '提交编号必须是有效 UUID。'})
    problem = visible_problems(user).filter(pk=data.get('problem')).first()
    if not problem:
        raise NotFound('题目不存在或没有访问权限。')
    if problem.kind != Problem.Kind.STDIO:
        raise ValidationError({'problem': '这是一道 PaperLeet 本地学习题。可信在线评测适配器尚未启用，请先使用教学工作台中的 Python 输入输出题。'})
    code = data.get('code')
    if not isinstance(code, str) or not code.strip() or len(code.encode()) > 128 * 1024:
        raise ValidationError({'code': '代码不能为空，且不能超过 128 KB。'})
    if data.get('language', 'python') != 'python':
        raise ValidationError({'language': '首版在线判题支持 Python；其他语言通过判题适配器扩展。'})
    assignment = None
    if data.get('assignment'):
        assignment = visible_assignments(user).filter(pk=data['assignment'], published=True).first()
        if not assignment or not assignment.problems.filter(pk=problem.pk).exists():
            raise PermissionDenied('作业不可访问，或不包含这道题。')
        if assignment.due_at and assignment.due_at <= timezone.now():
            raise ValidationError({'assignment': '作业已经截止。'})
        if not user.is_superuser and not assignment.classroom.students.filter(pk=user.pk).exists():
            raise PermissionDenied('只有本班学生可以提交该作业。')
    digest = hashlib.sha256(code.encode()).hexdigest()
    with transaction.atomic():
        previous = Submission.objects.filter(pk=identifier).first()
        if previous:
            if previous.owner_id != user.pk:
                raise NotFound('提交不存在。')
            if previous.problem_id != problem.pk or previous.source_sha256 != digest or previous.assignment_id != getattr(assignment, 'pk', None):
                raise ValidationError({'id': '该编号已用于另一份提交，请生成新的编号。'})
            return previous, False
        cases = list(problem.cases.values('stdin', 'expected_stdout', 'position'))
        if not cases:
            raise ValidationError({'problem': '这道题尚未配置服务端测试数据。'})
        if len(cases) > 50:
            raise ValidationError({'problem': '首版每题最多支持 50 组测试，请管理员调整。'})
        submission, created = Submission.objects.get_or_create(
            id=identifier, defaults=dict(owner=user, problem=problem, assignment=assignment, code=code, source_sha256=digest,
            snapshot={'version': problem.version, 'slug': problem.slug, 'title': problem.title,
                      'statement': problem.statement, 'kind': problem.kind, 'time_limit_ms': problem.time_limit_ms,
                      'memory_limit_mb': problem.memory_limit_mb, 'cases': cases}),
        )
        # get_or_create handles a concurrent insert with the same UUID on PostgreSQL.
        if not created:
            if submission.owner_id != user.pk:
                raise NotFound('提交不存在。')
            if submission.problem_id != problem.pk or submission.source_sha256 != digest or submission.assignment_id != getattr(assignment, 'pk', None):
                raise ValidationError({'id': '该编号已用于另一份提交。'})
            return submission, False
        from .tasks import judge_submission
        transaction.on_commit(lambda: publish(submission, judge_submission, 'judge'))
    return submission, True


def create_hint(user, data):
    submission = Submission.objects.filter(pk=data.get('submission'), owner=user).first()
    if not submission:
        raise NotFound('只能为自己的提交请求提示。')
    question = data.get('question', '')
    level = data.get('level', 1)
    if not isinstance(question, str) or not 1 <= len(question.strip()) <= 2000:
        raise ValidationError({'question': '请填写 1–2000 字的问题。'})
    if not isinstance(level, int) or isinstance(level, bool) or level not in (1, 2, 3):
        raise ValidationError({'level': '提示级别应为 1、2 或 3。'})
    with transaction.atomic():
        hint = HintRequest.objects.create(owner=user, submission=submission, question=question, level=level)
        from .tasks import generate_hint
        transaction.on_commit(lambda: publish(hint, generate_hint, 'ai'))
    return hint
