import secrets
import uuid
from django.contrib.auth.models import AbstractUser
from django.core.exceptions import ValidationError
from django.db import models


def join_code():
    return secrets.token_hex(5)


class User(AbstractUser):
    class Role(models.TextChoices):
        STUDENT = 'student', '学生'
        TEACHER = 'teacher', '教师'
    role = models.CharField(max_length=16, choices=Role.choices, default=Role.STUDENT)


class Classroom(models.Model):
    name = models.CharField(max_length=120)
    teacher = models.ForeignKey(User, on_delete=models.PROTECT, related_name='taught_classes')
    join_code = models.CharField(max_length=20, default=join_code, unique=True)
    students = models.ManyToManyField(User, through='Enrollment', related_name='classrooms')
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class Enrollment(models.Model):
    classroom = models.ForeignKey(Classroom, on_delete=models.CASCADE)
    student = models.ForeignKey(User, on_delete=models.CASCADE)
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['classroom', 'student'], name='unique_class_student')]


class Tag(models.Model):
    name = models.CharField(max_length=50, unique=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name


class Problem(models.Model):
    class Kind(models.TextChoices):
        STDIO = 'stdio', '标准输入输出'
        PAPERLEET = 'paperleet', 'PaperLeet 本地练习'
        PREVIEW = 'preview', '云码待复核'

    class Difficulty(models.TextChoices):
        EASY = 'easy', '简单'
        MEDIUM = 'medium', '中等'
        HARD = 'hard', '困难'

    slug = models.SlugField(max_length=180, unique=True)
    title = models.CharField(max_length=200)
    statement = models.TextField()
    input_description = models.TextField(blank=True)
    output_description = models.TextField(blank=True)
    constraints = models.TextField(blank=True)
    starter = models.TextField(blank=True)
    kind = models.CharField(max_length=20, choices=Kind.choices, default=Kind.STDIO)
    difficulty = models.CharField(max_length=10, choices=Difficulty.choices, default=Difficulty.MEDIUM)
    tags = models.ManyToManyField(Tag, blank=True, related_name='problems')
    source = models.CharField(max_length=300, blank=True)
    upstream_id = models.CharField(max_length=180, blank=True)
    version = models.PositiveIntegerField(default=1)
    time_limit_ms = models.PositiveIntegerField(default=2000)
    memory_limit_mb = models.PositiveIntegerField(default=256)
    published = models.BooleanField(default=False)
    owner = models.ForeignKey(User, on_delete=models.PROTECT, related_name='authored_problems')
    created_at = models.DateTimeField(auto_now_add=True)

    VERSIONED_FIELDS = (
        'slug', 'title', 'statement', 'input_description', 'output_description', 'constraints',
        'starter', 'kind', 'difficulty', 'source', 'time_limit_ms', 'memory_limit_mb', 'published',
    )

    def __str__(self):
        return self.title

    def save(self, *args, **kwargs):
        # Every content edit, including update_fields saves, bumps the version.
        if self.pk:
            previous = type(self).objects.filter(pk=self.pk).values('version', *self.VERSIONED_FIELDS).first()
            if previous and any(getattr(self, field) != previous[field] for field in self.VERSIONED_FIELDS):
                self.version = previous['version'] + 1
                if kwargs.get('update_fields') is not None:
                    kwargs['update_fields'] = set(kwargs['update_fields']) | {'version'}
        super().save(*args, **kwargs)

    def clean(self):
        super().clean()
        # Publishing is only meaningful once the server has a hidden test.
        if self.published and self.kind == self.Kind.STDIO and self.pk and not self.cases.filter(is_public=False).exists():
            raise ValidationError({'published': '已发布题目至少需要一组私有测试。'})


class TestCase(models.Model):
    problem = models.ForeignKey(Problem, on_delete=models.CASCADE, related_name='cases')
    stdin = models.TextField()
    expected_stdout = models.TextField()
    position = models.PositiveIntegerField(default=0)
    is_public = models.BooleanField(default=False)

    class Meta:
        ordering = ['position', 'id']


class Assignment(models.Model):
    classroom = models.ForeignKey(Classroom, on_delete=models.CASCADE, related_name='assignments')
    title = models.CharField(max_length=160)
    description = models.TextField(blank=True)
    problems = models.ManyToManyField(Problem, related_name='assignments')
    due_at = models.DateTimeField(null=True, blank=True)
    published = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)


class Submission(models.Model):
    class Status(models.TextChoices):
        QUEUED = 'queued', '排队中'
        RUNNING = 'running', '评测中'
        SUCCEEDED = 'succeeded', '评测完成'
        FAILED = 'failed', '服务失败'
        CANCELLED = 'cancelled', '已取消'
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(User, on_delete=models.PROTECT, related_name='submissions')
    problem = models.ForeignKey(Problem, on_delete=models.PROTECT, related_name='submissions')
    assignment = models.ForeignKey(Assignment, on_delete=models.PROTECT, null=True, blank=True)
    language = models.CharField(max_length=20, default='python')
    code = models.TextField()
    source_sha256 = models.CharField(max_length=64)
    # Immutable statement/limits/test snapshot for this exact submission.
    snapshot = models.JSONField(default=dict)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.QUEUED)
    verdict = models.CharField(max_length=20, blank=True)
    report = models.JSONField(null=True, blank=True)
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [models.Index(fields=['owner', 'created_at']), models.Index(fields=['status', 'updated_at'])]


class Run(models.Model):
    """Independent sample/custom run. Never counts toward progress or grades."""
    class Status(models.TextChoices):
        QUEUED = 'queued', '排队中'
        RUNNING = 'running', '运行中'
        SUCCEEDED = 'succeeded', '运行完成'
        FAILED = 'failed', '服务失败'

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(User, on_delete=models.PROTECT, related_name='runs')
    problem = models.ForeignKey(Problem, on_delete=models.PROTECT, related_name='runs')
    language = models.CharField(max_length=20, default='python')
    code = models.TextField()
    stdin = models.TextField(blank=True)
    sample = models.ForeignKey(TestCase, on_delete=models.SET_NULL, null=True, blank=True, related_name='runs')
    is_sample = models.BooleanField(default=False)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.QUEUED)
    result = models.JSONField(default=dict, blank=True)
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [models.Index(fields=['owner', 'created_at']), models.Index(fields=['status', 'updated_at'])]


class HintRequest(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(User, on_delete=models.PROTECT)
    submission = models.ForeignKey(Submission, on_delete=models.PROTECT, related_name='hints')
    question = models.CharField(max_length=2000)
    level = models.PositiveSmallIntegerField(default=1)
    status = models.CharField(max_length=16, choices=Submission.Status.choices, default=Submission.Status.QUEUED)
    answer = models.TextField(blank=True)
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class AssistantTurn(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(User, on_delete=models.CASCADE)
    parent = models.ForeignKey('self', null=True, on_delete=models.SET_NULL)
    question = models.TextField()
    input_hash = models.CharField(max_length=64)
    context = models.JSONField(default=dict)
    status = models.CharField(max_length=16, choices=Submission.Status.choices, default='queued')
    answer = models.TextField(blank=True)
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=['owner', 'created_at']), models.Index(fields=['status', 'updated_at'])]


class AIBudget(models.Model):
    """One persistent application-wide pool, denominated in millionths of one yuan."""
    id = models.PositiveSmallIntegerField(primary_key=True)
    reserved_or_spent = models.PositiveBigIntegerField(default=0)


class CourseKnowledgeCard(models.Model):
    """Editable teacher draft; inference reads only published content snapshots."""
    classroom = models.ForeignKey(Classroom, on_delete=models.PROTECT, verbose_name='适用班级')
    author = models.ForeignKey(User, on_delete=models.PROTECT, verbose_name='作者')
    title = models.CharField('标题', max_length=120)
    keywords = models.CharField('检索词', max_length=240, help_text='使用空格、逗号或顿号分隔，例如 边界、下标、越界。')
    body = models.TextField('知识卡正文', max_length=800)
    updated_at = models.DateTimeField('更新于', auto_now=True)

    class Meta:
        verbose_name = verbose_name_plural = '课程知识卡草稿'
        permissions = [('publish_courseknowledgecard', '可审核并发布所授班级知识卡')]

    def __str__(self):
        return self.title


class CourseKnowledgeEdition(models.Model):
    card = models.ForeignKey(CourseKnowledgeCard, related_name='editions', on_delete=models.PROTECT, verbose_name='知识卡')
    classroom = models.ForeignKey(Classroom, on_delete=models.PROTECT, verbose_name='班级快照')
    version = models.PositiveIntegerField('版本')
    title = models.CharField('标题快照', max_length=120)
    keywords = models.CharField('检索词快照', max_length=240)
    body = models.TextField('正文快照', max_length=800)
    reviewer = models.ForeignKey(User, on_delete=models.PROTECT, verbose_name='审核教师')
    published_at = models.DateTimeField('发布于', auto_now_add=True)

    class Meta:
        verbose_name = verbose_name_plural = '已审核课程知识卡版本'
        constraints = [models.UniqueConstraint(fields=['card', 'version'], name='unique_course_card_version')]

    def __str__(self):
        return f'{self.title} · v{self.version}'

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise ValidationError('已发布版本已冻结，请修改草稿后重新审核。')
        super().save(*args, **kwargs)
