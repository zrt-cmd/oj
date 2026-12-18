from django.contrib.auth.password_validation import validate_password as django_validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers
from .judge_languages import LANGUAGES
from .models import Assignment, Classroom, HintRequest, Problem, Run, Submission, Tag, TestCase, User

MAX_CODE_BYTES = 128 * 1024
MAX_STDIN_CHARS = 64 * 1024


def password_errors(password, user=None, field='new_password'):
    try:
        django_validate_password(password, user=user)
    except DjangoValidationError as exc:
        raise serializers.ValidationError({field: exc.messages})
    return password


class TagNamesField(serializers.Field):
    """Tags travel as a list of names; storage stays a normalized M2M table."""

    def to_representation(self, value):
        return [tag.name for tag in value.all()]

    def to_internal_value(self, data):
        if not isinstance(data, list):
            raise serializers.ValidationError('标签必须是字符串数组。')
        if len(data) > 10:
            raise serializers.ValidationError('每题最多 10 个标签。')
        names, seen = [], set()
        for item in data:
            if not isinstance(item, str):
                raise serializers.ValidationError('标签必须是字符串。')
            name = item.strip()
            if not 1 <= len(name) <= 30:
                raise serializers.ValidationError('每个标签应为 1–30 个字符。')
            key = name.casefold()
            if key not in seen:
                seen.add(key)
                names.append(name)
        return names


class SubmissionInputSerializer(serializers.Serializer):
    id = serializers.UUIDField(required=False)
    problem = serializers.IntegerField(min_value=1)
    assignment = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    code = serializers.CharField(trim_whitespace=False, max_length=MAX_CODE_BYTES)
    language = serializers.ChoiceField(choices=tuple(LANGUAGES), default='python')


class RunInputSerializer(serializers.Serializer):
    problem = serializers.IntegerField(min_value=1)
    code = serializers.CharField(trim_whitespace=False, max_length=MAX_CODE_BYTES)
    language = serializers.ChoiceField(choices=tuple(LANGUAGES), default='python')
    stdin = serializers.CharField(trim_whitespace=False, allow_blank=True, required=False,
                                  max_length=MAX_STDIN_CHARS)
    sample = serializers.IntegerField(min_value=1, required=False)

    def validate(self, attrs):
        if 'sample' in attrs and 'stdin' in attrs:
            raise serializers.ValidationError('公开样例与自定义输入不能同时指定。')
        return attrs


class HintInputSerializer(serializers.Serializer):
    submission = serializers.UUIDField()
    question = serializers.CharField(max_length=2000)
    level = serializers.IntegerField(min_value=1, max_value=3, default=1)


class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ['id', 'username', 'first_name', 'role', 'is_staff']


class UserAdminSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False, trim_whitespace=False)

    class Meta:
        model = User
        fields = ['id', 'username', 'first_name', 'role', 'is_active', 'is_staff', 'is_superuser',
                  'date_joined', 'password']
        read_only_fields = ['is_staff', 'is_superuser', 'date_joined']

    def validate(self, attrs):
        if self.instance is None and not attrs.get('password'):
            raise serializers.ValidationError({'password': '请设置初始密码。'})
        if self.instance is not None and 'password' in attrs:
            raise serializers.ValidationError({'password': '请使用重置密码接口。'})
        return super().validate(attrs)

    def validate_role(self, value):
        if value not in User.Role.values:
            raise serializers.ValidationError('角色只能是学生或教师。')
        return value

    def validate_is_active(self, value):
        request = self.context.get('request')
        if self.instance is not None and request and self.instance == request.user and not value:
            raise serializers.ValidationError('不能停用自己的管理员账号。')
        return value

    def create(self, validated_data):
        password = validated_data.pop('password')
        user = User(**validated_data)
        password_errors(password, user=user, field='password')
        user.set_password(password)
        user.save()
        return user

    def update(self, instance, validated_data):
        validated_data.pop('password', None)
        return super().update(instance, validated_data)


class ClassroomSerializer(serializers.ModelSerializer):
    student_count = serializers.IntegerField(source='students.count', read_only=True)

    class Meta:
        model = Classroom
        fields = ['id', 'name', 'teacher', 'join_code', 'student_count']
        read_only_fields = ['teacher', 'join_code']

    def to_representation(self, instance):
        value = super().to_representation(instance)
        user = self.context['request'].user
        if instance.teacher_id != user.id and not user.is_superuser:
            value.pop('join_code', None)
        return value


class PublicTestCaseSerializer(serializers.ModelSerializer):
    class Meta:
        model = TestCase
        fields = ['id', 'stdin', 'expected_stdout', 'position']


class ProblemSerializer(serializers.ModelSerializer):
    tags = TagNamesField(required=False)
    samples = serializers.SerializerMethodField()
    sample_count = serializers.SerializerMethodField()
    private_test_count = serializers.SerializerMethodField()
    user_status = serializers.SerializerMethodField()
    online_judge_available = serializers.SerializerMethodField()

    class Meta:
        model = Problem
        fields = ['id', 'slug', 'title', 'statement', 'input_description', 'output_description',
                  'constraints', 'starter', 'kind', 'difficulty', 'tags', 'source', 'upstream_id', 'version',
                  'time_limit_ms', 'memory_limit_mb', 'published', 'owner', 'online_judge_available',
                  'samples', 'sample_count', 'private_test_count', 'user_status']
        read_only_fields = ['owner', 'upstream_id', 'version', 'kind']

    def get_online_judge_available(self, obj):
        return obj.kind == Problem.Kind.STDIO

    def get_samples(self, obj):
        if obj.kind == Problem.Kind.PREVIEW:
            return []
        return PublicTestCaseSerializer(obj.cases.filter(is_public=True), many=True).data

    def get_sample_count(self, obj):
        if obj.kind == Problem.Kind.PREVIEW:
            return 0
        return obj.cases.filter(is_public=True).count()

    def get_private_test_count(self, obj):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        if not user or not user.is_authenticated:
            return None
        if user.is_superuser or obj.owner_id == user.pk:
            return obj.cases.filter(is_public=False).count()
        return None

    def get_user_status(self, obj):
        request = self.context.get('request')
        user = getattr(request, 'user', None)
        if not user or not user.is_authenticated:
            return 'untried'
        solved = getattr(obj, '_is_solved', None)
        attempted = getattr(obj, '_has_submission', None)
        if solved is None:
            solved = obj.submissions.filter(owner=user, status=Submission.Status.SUCCEEDED,
                                            verdict='AC').exists()
        if attempted is None:
            attempted = obj.submissions.filter(owner=user).exists()
        if solved:
            return 'solved'
        return 'attempted' if attempted else 'untried'

    def validate_time_limit_ms(self, value):
        if not 100 <= value <= 10000:
            raise serializers.ValidationError('时间限制应为 100–10000 毫秒。')
        return value

    def validate_memory_limit_mb(self, value):
        if not 16 <= value <= 1024:
            raise serializers.ValidationError('内存限制应为 16–1024 MB。')
        return value

    def validate(self, attrs):
        published = attrs.get('published', self.instance.published if self.instance else False)
        if published and (self.instance is None or self.instance.kind == Problem.Kind.STDIO):
            if self.instance is None:
                raise serializers.ValidationError({'published': '请先保存题目并添加私有测试后再发布。'})
            if not self.instance.cases.filter(is_public=False).exists():
                raise serializers.ValidationError({'published': '发布前至少需要一组私有测试。'})
        return attrs

    @staticmethod
    def _set_tags(problem, names):
        tags = []
        for name in names:
            tag, _ = Tag.objects.get_or_create(name__iexact=name, defaults={'name': name})
            tags.append(tag)
        problem.tags.set(tags)

    def create(self, validated_data):
        tags = validated_data.pop('tags', [])
        problem = super().create(validated_data)
        self._set_tags(problem, tags)
        return problem

    def update(self, instance, validated_data):
        tags = validated_data.pop('tags', None)
        problem = super().update(instance, validated_data)
        if tags is not None:
            self._set_tags(problem, tags)
        return problem


class TestCaseSerializer(serializers.ModelSerializer):
    class Meta:
        model = TestCase
        fields = ['id', 'problem', 'stdin', 'expected_stdout', 'position', 'is_public']

    def validate(self, attrs):
        if self.instance is not None:
            problem = attrs.get('problem', self.instance.problem)
            if problem.pk != self.instance.problem_id:
                raise serializers.ValidationError({'problem': '不能把测试数据移动到其他题目。'})
        return attrs

    def validate_stdin(self, value):
        if len(value.encode()) > MAX_STDIN_CHARS:
            raise serializers.ValidationError('标准输入不能超过 64 KB。')
        return value

    def validate_expected_stdout(self, value):
        if len(value.encode()) > MAX_STDIN_CHARS:
            raise serializers.ValidationError('预期输出不能超过 64 KB。')
        return value


class AssignmentSerializer(serializers.ModelSerializer):
    classroom_name = serializers.CharField(source='classroom.name', read_only=True)
    problem_count = serializers.IntegerField(source='problems.count', read_only=True)

    class Meta:
        model = Assignment
        fields = ['id', 'classroom', 'classroom_name', 'title', 'description', 'problems',
                  'problem_count', 'due_at', 'published']

    def validate(self, attrs):
        problems = attrs.get('problems')
        if problems is None and self.instance is not None:
            problems = list(self.instance.problems.all())
        published = attrs.get('published', self.instance.published if self.instance else False)
        if published and not problems:
            raise serializers.ValidationError({'problems': '已发布作业至少包含一道题。'})
        return attrs


class SubmissionSerializer(serializers.ModelSerializer):
    problem_title = serializers.CharField(source='problem.title', read_only=True)

    class Meta:
        model = Submission
        # Never serialize snapshot: it contains private test inputs/answers.
        fields = ['id', 'owner', 'problem', 'problem_title', 'assignment', 'language', 'code',
                  'source_sha256', 'status', 'verdict', 'report', 'error', 'created_at', 'updated_at']
        read_only_fields = fields


class RunSerializer(serializers.ModelSerializer):
    problem_title = serializers.CharField(source='problem.title', read_only=True)
    time_limit_ms = serializers.IntegerField(source='problem.time_limit_ms', read_only=True)
    memory_limit_mb = serializers.IntegerField(source='problem.memory_limit_mb', read_only=True)

    class Meta:
        model = Run
        # result only contains this run's own stdout/stderr and resource numbers.
        fields = ['id', 'owner', 'problem', 'problem_title', 'language', 'code', 'stdin', 'sample',
                  'is_sample', 'status', 'result', 'error', 'time_limit_ms', 'memory_limit_mb',
                  'created_at', 'updated_at']
        read_only_fields = fields


class HintSerializer(serializers.ModelSerializer):
    class Meta:
        model = HintRequest
        fields = ['id', 'submission', 'question', 'level', 'status', 'answer', 'error', 'created_at']
        read_only_fields = fields
