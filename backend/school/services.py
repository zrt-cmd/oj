"""Application operations shared by REST endpoints and compatibility routes."""
from datetime import timedelta
import hashlib
import logging
import uuid
from django.conf import settings
from django.db import transaction
from django.db.models import Exists, F, OuterRef, Q
from django.utils import timezone
from rest_framework.exceptions import NotFound, PermissionDenied, Throttled, ValidationError
from .exceptions import ServiceUnavailable
from .judge_languages import LANGUAGES, effective_limits
from .models import Assignment, HintRequest, Problem, Run, Submission, TaskOutbox
from .permissions import is_teacher

logger = logging.getLogger(__name__)

MAX_CODE_BYTES = 128 * 1024
MAX_STDIN_BYTES = 64 * 1024
UNFINISHED = (Submission.Status.QUEUED, Submission.Status.RUNNING)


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


def annotate_user_status(qs, user):
    """Attach solved/attempted flags for the problem bank's status filter."""
    if not user or not user.is_authenticated:
        return qs
    solved = Submission.objects.filter(
        owner=user, problem=OuterRef('pk'), status=Submission.Status.SUCCEEDED, verdict='AC')
    attempted = Submission.objects.filter(owner=user, problem=OuterRef('pk'))
    return qs.annotate(_is_solved=Exists(solved), _has_submission=Exists(attempted))


def publish(instance, task, queue, *, outbox_id=None):
    """DB is the source of truth; an unavailable broker is a visible failure."""
    now = timezone.now()
    try:
        task.apply_async(args=[str(instance.pk)], queue=queue, retry=False)
        if outbox_id is not None:
            TaskOutbox.objects.filter(pk=outbox_id).update(
                status=TaskOutbox.Status.DISPATCHED, attempts=F('attempts') + 1,
                last_error='', updated_at=now,
            )
        logger.info('%s id=%s published queue=%s', type(instance).__name__, instance.pk, queue)
    except Exception as exc:
        logger.exception('Could not publish %s job %s', queue, instance.pk)
        if outbox_id is not None:
            TaskOutbox.objects.filter(pk=outbox_id).update(
                status=TaskOutbox.Status.FAILED, attempts=F('attempts') + 1,
                last_error=str(exc)[:500], updated_at=now,
            )
        type(instance).objects.filter(pk=instance.pk, status='queued').update(
            status='failed', error='任务队列暂不可用，请联系管理员后重新提交。', updated_at=now,
        )
        instance.refresh_from_db()


def dispatch_pending_outbox(limit=100):
    """Re-dispatch outbox rows whose API process died between DB commit and broker publish."""
    from .tasks import generate_hint, judge_submission, run_code

    task_map = {
        'school.tasks.judge_submission': (Submission, judge_submission),
        'school.tasks.run_code': (Run, run_code),
        'school.tasks.generate_hint': (HintRequest, generate_hint),
    }
    now = timezone.now()
    max_attempts = getattr(settings, 'OUTBOX_MAX_ATTEMPTS', 5)
    dispatched = 0
    failed = 0
    rows = list(TaskOutbox.objects.filter(
        status=TaskOutbox.Status.PENDING, next_retry_at__lte=now,
    ).order_by('id')[:limit])
    for row in rows:
        entry = task_map.get(row.task_name)
        if not entry:
            TaskOutbox.objects.filter(pk=row.pk).update(
                status=TaskOutbox.Status.FAILED, last_error='Unknown task', updated_at=now)
            failed += 1
            continue
        model, task = entry
        instance = model.objects.filter(pk=row.object_id).first()
        if not instance or instance.status != 'queued':
            TaskOutbox.objects.filter(pk=row.pk).update(
                status=TaskOutbox.Status.DISPATCHED, updated_at=now)
            continue
        if row.attempts >= max_attempts:
            TaskOutbox.objects.filter(pk=row.pk).update(
                status=TaskOutbox.Status.FAILED, last_error='Exceeded max dispatch attempts', updated_at=now)
            model.objects.filter(pk=row.object_id, status='queued').update(
                status='failed', error='任务投递重试耗尽，请联系管理员后重新提交。', updated_at=now)
            failed += 1
            continue
        try:
            task.apply_async(args=[str(instance.pk)], queue=row.queue, retry=False)
            TaskOutbox.objects.filter(pk=row.pk).update(
                status=TaskOutbox.Status.DISPATCHED, attempts=F('attempts') + 1,
                last_error='', updated_at=timezone.now(),
            )
            dispatched += 1
        except Exception as exc:
            backoff = min(60, 2 ** min(row.attempts, 5))
            TaskOutbox.objects.filter(pk=row.pk).update(
                attempts=F('attempts') + 1, last_error=str(exc)[:500],
                next_retry_at=timezone.now() + timedelta(seconds=backoff),
                updated_at=timezone.now(),
            )
    return {'dispatched': dispatched, 'failed': failed}


def recover_expired_leases(*, stale_minutes=15):
    """Fail running jobs with expired worker leases and legacy stale queued/running jobs."""
    now = timezone.now()
    cutoff = now - timedelta(minutes=max(stale_minutes, 5))
    total = 0
    for model in (Submission, Run, HintRequest):
        expired_running = model.objects.filter(
            status='running', lease_expires_at__isnull=False, lease_expires_at__lt=now,
        ).update(
            status='failed', error='评测执行租约已过期（工作进程可能中断），请重新提交。',
            lease_owner='', lease_expires_at=None, updated_at=now,
        )
        stale_legacy = model.objects.filter(
            status__in=['queued', 'running'], updated_at__lt=cutoff,
        ).update(
            status='failed', error='任务超时或工作进程中断，请重新提交。',
            lease_owner='', lease_expires_at=None, updated_at=now,
        )
        total += expired_running + stale_legacy
    return total


def _validate_code(code):
    if not isinstance(code, str) or not code.strip():
        raise ValidationError({'code': '代码不能为空。'})
    if len(code.encode()) > MAX_CODE_BYTES:
        raise ValidationError({'code': '代码不能超过 128 KB。'})


def online_judge_enabled_for(problem):
    if problem.kind == Problem.Kind.STDIO:
        return True
    return (
        problem.kind == Problem.Kind.PAPERLEET
        and problem.judge_mode == Problem.JudgeMode.FUNCTIONAL
        and getattr(settings, 'PAPERLEET_ONLINE_JUDGE_ENABLED', False)
    )


def _problem_for(user, identifier):
    problem = visible_problems(user).filter(pk=identifier).first()
    if not problem:
        raise NotFound('题目不存在或没有访问权限。')
    if not online_judge_enabled_for(problem):
        raise ValidationError({'problem': '这是一道 PaperLeet 本地学习题。在线评测仅适用于标准输入输出题。'})
    return problem


def _assignment_for(user, data, problem):
    if not data.get('assignment'):
        return None
    assignment = visible_assignments(user).filter(pk=data['assignment'], published=True).first()
    if not assignment or not assignment.problems.filter(pk=problem.pk).exists():
        raise PermissionDenied('作业不可访问，或不包含这道题。')
    if not user.is_superuser and not assignment.classroom.students.filter(pk=user.pk).exists():
        raise PermissionDenied('只有本班学生可以提交该作业。')
    return assignment


def _unfinished_count(model, user):
    return model.objects.filter(owner=user, status__in=[status.value for status in UNFINISHED]).count()


def create_submission(user, data):
    try:
        identifier = uuid.UUID(str(data.get('id'))) if data.get('id') else uuid.uuid4()
    except (ValueError, TypeError):
        raise ValidationError({'id': '提交编号必须是有效 UUID。'})
    problem = _problem_for(user, data.get('problem'))
    code = data.get('code')
    _validate_code(code)
    language = data.get('language', 'python')
    if not isinstance(language, str) or language not in LANGUAGES:
        raise ValidationError({'language': '评测暂不支持该语言。'})
    if problem.judge_mode == Problem.JudgeMode.FUNCTIONAL and language != 'python':
        raise ValidationError({'language': '函数式评测当前仅支持 Python。'})
    assignment = _assignment_for(user, data, problem)
    digest = hashlib.sha256(code.encode()).hexdigest()

    # A network retry with the same UUID returns the original record even if the
    # deadline has passed in the meantime. It must not create a second submission.
    previous = Submission.objects.filter(pk=identifier).first()
    if previous:
        if previous.owner_id != user.pk:
            raise NotFound('提交不存在。')
        if (previous.problem_id != problem.pk or previous.source_sha256 != digest
                or previous.assignment_id != getattr(assignment, 'pk', None) or previous.language != language):
            raise ValidationError({'id': '该编号已用于另一份提交，请生成新的编号。'})
        logger.info('Submission id=%s owner=%s replayed', previous.pk, user.pk)
        return previous, False

    limit = getattr(settings, 'MAX_UNFINISHED_SUBMISSIONS', 5)
    if _unfinished_count(Submission, user) >= limit:
        raise Throttled(detail='未完成评测任务过多，请等待已有任务结束后再提交。')
    if assignment and assignment.due_at and assignment.due_at <= timezone.now():
        raise ValidationError({'assignment': '作业已经截止。'})

    with transaction.atomic():
        cases = list(problem.cases.values('stdin', 'expected_stdout', 'position', 'subtask', 'score'))
        if not cases:
            raise ValidationError({'problem': '这道题尚未配置服务端测试数据。'})
        if len(cases) > 50:
            raise ValidationError({'problem': '首版每题最多支持 50 组测试，请管理员调整。'})
        eff_time, eff_mem = effective_limits(language, problem.time_limit_ms, problem.memory_limit_mb)
        snapshot = {
            'version': problem.version, 'slug': problem.slug, 'title': problem.title,
            'statement': problem.statement, 'input_description': problem.input_description,
            'output_description': problem.output_description, 'constraints': problem.constraints,
            'kind': problem.kind, 'judge_mode': problem.judge_mode,
            'float_tolerance': problem.float_tolerance, 'fail_fast': problem.fail_fast,
            'difficulty': problem.difficulty, 'language': language,
            'time_limit_ms': problem.time_limit_ms, 'memory_limit_mb': problem.memory_limit_mb,
            'effective_time_limit_ms': eff_time, 'effective_memory_limit_mb': eff_mem,
            'cases': cases,
        }
        if problem.judge_mode == Problem.JudgeMode.SPJ:
            snapshot['checker_code'] = problem.checker_code
            snapshot['checker_language'] = problem.checker_language
        submission, created = Submission.objects.get_or_create(
            id=identifier, defaults=dict(
                owner=user, problem=problem, assignment=assignment, language=language, code=code,
                source_sha256=digest, snapshot=snapshot,
            ),
        )
        # get_or_create handles a concurrent insert with the same UUID on PostgreSQL.
        if not created:
            if submission.owner_id != user.pk:
                raise NotFound('提交不存在。')
            if (submission.problem_id != problem.pk or submission.source_sha256 != digest
                    or submission.assignment_id != getattr(assignment, 'pk', None)
                    or submission.language != language):
                raise ValidationError({'id': '该编号已用于另一份提交。'})
            return submission, False
        outbox = TaskOutbox.objects.create(
            task_name='school.tasks.judge_submission', queue='judge',
            model_label='submission', object_id=str(submission.pk),
        )
        from .tasks import judge_submission
        transaction.on_commit(lambda: publish(submission, judge_submission, 'judge', outbox_id=outbox.pk))
        # IDs and routing only: never source code, stdin or private test data.
        logger.info('Submission id=%s owner=%s problem=%s assignment=%s language=%s status=queued',
                    submission.pk, user.pk, problem.pk, getattr(assignment, 'pk', None), language)
    return submission, True


def create_run(user, data):
    problem = _problem_for(user, data.get('problem'))
    code = data.get('code')
    _validate_code(code)
    language = data.get('language', 'python')
    if not isinstance(language, str) or language not in LANGUAGES:
        raise ValidationError({'language': '评测暂不支持该语言。'})
    sample = None
    stdin = data.get('stdin') or ''
    is_sample = False
    if data.get('sample'):
        sample = problem.cases.filter(pk=data['sample'], is_public=True).first()
        if not sample:
            raise NotFound('公开样例不存在。')
        stdin = sample.stdin
        is_sample = True
    if len(stdin.encode()) > MAX_STDIN_BYTES:
        raise ValidationError({'stdin': '自定义输入不能超过 64 KB。'})
    limit = getattr(settings, 'MAX_UNFINISHED_RUNS', 3)
    if _unfinished_count(Run, user) >= limit:
        raise Throttled(detail='未完成运行任务过多，请等待已有任务结束后再运行。')
    with transaction.atomic():
        run = Run.objects.create(owner=user, problem=problem, language=language, code=code,
                                 stdin=stdin, sample=sample, is_sample=is_sample)
        outbox = TaskOutbox.objects.create(
            task_name='school.tasks.run_code', queue='judge',
            model_label='run', object_id=str(run.pk),
        )
        from .tasks import run_code
        transaction.on_commit(lambda: publish(run, run_code, 'judge', outbox_id=outbox.pk))
        logger.info('Run id=%s owner=%s problem=%s sample=%s status=queued',
                    run.pk, user.pk, problem.pk, sample.pk if sample else None)
    return run


def create_hint(user, data):
    submission = Submission.objects.filter(pk=data.get('submission'), owner=user).first()
    if not submission:
        raise NotFound('只能为自己的提交请求提示。')
    if settings.AI_PROVIDER == 'disabled':
        raise ServiceUnavailable('AI 助教未启用，请联系管理员。')
    question = data.get('question', '')
    level = data.get('level', 1)
    if not isinstance(question, str) or not 1 <= len(question.strip()) <= 2000:
        raise ValidationError({'question': '请填写 1–2000 字的问题。'})
    if not isinstance(level, int) or isinstance(level, bool) or level not in (1, 2, 3):
        raise ValidationError({'level': '提示级别应为 1、2 或 3。'})
    with transaction.atomic():
        hint = HintRequest.objects.create(owner=user, submission=submission, question=question, level=level)
        outbox = TaskOutbox.objects.create(
            task_name='school.tasks.generate_hint', queue='ai',
            model_label='hint', object_id=str(hint.pk),
        )
        from .tasks import generate_hint
        transaction.on_commit(lambda: publish(hint, generate_hint, 'ai', outbox_id=outbox.pk))
    return hint


def user_progress(user):
    """Only formal submissions on published stdio problems count here."""
    published = Problem.objects.filter(published=True, kind=Problem.Kind.STDIO)
    formal = Submission.objects.filter(owner=user, problem__published=True, problem__kind=Problem.Kind.STDIO)
    solved = formal.filter(status=Submission.Status.SUCCEEDED, verdict='AC').values('problem_id').distinct().count()
    attempted = formal.values('problem_id').distinct().count()
    total = published.count()
    return {'total': total, 'solved': solved, 'attempted': attempted,
            'unsolved': max(total - attempted, 0)}
