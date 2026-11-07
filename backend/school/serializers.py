from rest_framework import serializers
from .models import Assignment, Classroom, HintRequest, Problem, Submission, TestCase, User


class SubmissionInputSerializer(serializers.Serializer):
    id = serializers.UUIDField(required=False)
    problem = serializers.IntegerField(min_value=1)
    assignment = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    code = serializers.CharField(trim_whitespace=False, max_length=128 * 1024)
    language = serializers.ChoiceField(choices=['python'], default='python')


class HintInputSerializer(serializers.Serializer):
    submission = serializers.UUIDField()
    question = serializers.CharField(max_length=2000)
    level = serializers.IntegerField(min_value=1, max_value=3, default=1)


class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ['id', 'username', 'first_name', 'role', 'is_staff']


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


class ProblemSerializer(serializers.ModelSerializer):
    online_judge_available = serializers.SerializerMethodField()

    def get_online_judge_available(self, obj):
        return obj.kind == Problem.Kind.STDIO

    class Meta:
        model = Problem
        fields = ['id', 'slug', 'title', 'statement', 'starter', 'kind', 'upstream_id', 'version',
                  'time_limit_ms', 'memory_limit_mb', 'published', 'owner', 'online_judge_available']
        read_only_fields = ['owner', 'upstream_id', 'version', 'kind']

    def validate_time_limit_ms(self, value):
        if not 100 <= value <= 10000:
            raise serializers.ValidationError('时间限制应为 100–10000 毫秒。')
        return value

    def validate_memory_limit_mb(self, value):
        if not 16 <= value <= 1024:
            raise serializers.ValidationError('内存限制应为 16–1024 MB。')
        return value


class TestCaseSerializer(serializers.ModelSerializer):
    class Meta:
        model = TestCase
        fields = ['id', 'problem', 'stdin', 'expected_stdout', 'position']


class AssignmentSerializer(serializers.ModelSerializer):
    classroom_name = serializers.CharField(source='classroom.name', read_only=True)

    class Meta:
        model = Assignment
        fields = ['id', 'classroom', 'classroom_name', 'title', 'description', 'problems', 'due_at', 'published']


class SubmissionSerializer(serializers.ModelSerializer):
    problem_title = serializers.CharField(source='problem.title', read_only=True)

    class Meta:
        model = Submission
        # Never serialize snapshot: it contains private test inputs/answers.
        fields = ['id', 'owner', 'problem', 'problem_title', 'assignment', 'code', 'source_sha256',
                  'status', 'verdict', 'report', 'error', 'created_at', 'updated_at']
        read_only_fields = fields


class HintSerializer(serializers.ModelSerializer):
    class Meta:
        model = HintRequest
        fields = ['id', 'submission', 'question', 'level', 'status', 'answer', 'error', 'created_at']
        read_only_fields = fields
