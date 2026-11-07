import uuid
from django.contrib.auth import authenticate, login, logout
from django.db.models import Q, F
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle, ScopedRateThrottle
from rest_framework.views import APIView
from .models import Assignment, Classroom, Enrollment, HintRequest, Problem, Submission, TestCase, User
from .permissions import TeacherWrites, is_teacher
from .serializers import AssignmentSerializer, ClassroomSerializer, HintSerializer, HintInputSerializer, ProblemSerializer, SubmissionSerializer, SubmissionInputSerializer, TestCaseSerializer, UserSerializer
from .services import create_hint, create_submission, visible_assignments, visible_problems, visible_submissions


class SessionView(APIView):
    permission_classes = [AllowAny]

    @method_decorator(ensure_csrf_cookie)
    def get(self, request):
        return Response({'user': UserSerializer(request.user).data if request.user.is_authenticated else None,
                         'csrfToken': get_token(request)})


@method_decorator(csrf_protect, name='dispatch')
class LoginView(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'login'

    def post(self, request):
        username, password = request.data.get('username'), request.data.get('password')
        if not isinstance(username, str) or not isinstance(password, str):
            return Response({'error': '请输入用户名和密码。'}, status=400)
        user = authenticate(request, username=username, password=password)
        if not user:
            return Response({'error': '用户名或密码不正确。'}, status=400)
        login(request, user)
        return Response({'user': UserSerializer(user).data, 'csrfToken': get_token(request)})


class LogoutView(APIView):
    def post(self, request):
        logout(request)
        return Response({'ok': True})


class HealthView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        from django.conf import settings
        return Response({'ok': True, 'mode': 'school', 'version': '0.1.0',
                         'auth_required': True, 'judge': {'ready': request.user.is_authenticated},
                         'ai': {'configured': settings.AI_PROVIDER != 'disabled'}})


class ClassroomViewSet(viewsets.ModelViewSet):
    serializer_class = ClassroomSerializer
    permission_classes = [TeacherWrites]
    http_method_names = ['get', 'post', 'patch', 'head', 'options']

    def get_queryset(self):
        qs = Classroom.objects.select_related('teacher').prefetch_related('students').order_by('id')
        if self.request.user.is_superuser:
            return qs
        if self.action in ('update', 'partial_update', 'enroll'):
            return qs.filter(teacher=self.request.user)
        return qs.filter(Q(teacher=self.request.user) | Q(students=self.request.user)).distinct()

    def perform_create(self, serializer):
        serializer.save(teacher=self.request.user)

    @action(detail=True, methods=['post'])
    def enroll(self, request, pk=None):
        classroom = self.get_object()
        student = get_object_or_404(User, username=request.data.get('username'), role='student', is_active=True)
        Enrollment.objects.get_or_create(classroom=classroom, student=student)
        return Response({'ok': True})

    @action(detail=False, methods=['post'], permission_classes=[])
    def join(self, request):
        if not request.user.is_authenticated or request.user.role != 'student':
            raise PermissionDenied('仅学生可以通过班级码加入。')
        code = request.data.get('join_code')
        if not isinstance(code, str) or not 1 <= len(code) <= 20:
            raise ValidationError({'join_code': '请输入有效班级码。'})
        classroom = get_object_or_404(Classroom, join_code=code)
        Enrollment.objects.get_or_create(classroom=classroom, student=request.user)
        return Response(ClassroomSerializer(classroom, context={'request': request}).data)


class ProblemViewSet(viewsets.ModelViewSet):
    serializer_class = ProblemSerializer
    permission_classes = [TeacherWrites]
    http_method_names = ['get', 'post', 'patch', 'head', 'options']

    def get_queryset(self):
        qs = visible_problems(self.request.user)
        if self.action in ('update', 'partial_update') and not self.request.user.is_superuser:
            qs = qs.filter(owner=self.request.user)
        return qs.order_by('id')

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)

    def perform_update(self, serializer):
        serializer.save(version=F('version') + 1)
        serializer.instance.refresh_from_db()


class TestCaseViewSet(viewsets.ModelViewSet):
    serializer_class = TestCaseSerializer
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']

    def get_queryset(self):
        if not is_teacher(self.request.user):
            return TestCase.objects.none()
        qs = TestCase.objects.select_related('problem')
        return qs if self.request.user.is_superuser else qs.filter(problem__owner=self.request.user)

    def check_problem(self, problem):
        if not is_teacher(self.request.user) or (not self.request.user.is_superuser and problem.owner_id != self.request.user.pk):
            raise PermissionDenied('只能管理自己题目的测试数据。')

    def perform_create(self, serializer):
        self.check_problem(serializer.validated_data['problem'])
        serializer.save()

    def perform_update(self, serializer):
        self.check_problem(serializer.validated_data.get('problem', serializer.instance.problem))
        serializer.save()


class AssignmentViewSet(viewsets.ModelViewSet):
    serializer_class = AssignmentSerializer
    permission_classes = [TeacherWrites]
    http_method_names = ['get', 'post', 'patch', 'head', 'options']

    def get_queryset(self):
        qs = visible_assignments(self.request.user)
        if self.action in ('update', 'partial_update') and not self.request.user.is_superuser:
            qs = qs.filter(classroom__teacher=self.request.user)
        return qs.order_by('-created_at')

    def validate_assignment(self, serializer):
        classroom = serializer.validated_data.get('classroom', getattr(serializer.instance, 'classroom', None))
        if not self.request.user.is_superuser and classroom.teacher_id != self.request.user.pk:
            raise PermissionDenied('只能为自己负责的班级布置作业。')
        for problem in serializer.validated_data.get('problems', []):
            if not visible_problems(self.request.user).filter(pk=problem.pk).exists():
                raise PermissionDenied('作业包含不可访问的题目。')

    def perform_create(self, serializer):
        self.validate_assignment(serializer)
        serializer.save()

    def perform_update(self, serializer):
        self.validate_assignment(serializer)
        serializer.save()


class SubmissionViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = SubmissionSerializer
    http_method_names = ['get', 'post', 'head', 'options']

    def get_queryset(self):
        qs = visible_submissions(self.request.user)
        if self.request.query_params.get('assignment'):
            qs = qs.filter(assignment_id=self.request.query_params['assignment'])
        return qs

    def create(self, request):
        if not request.user.is_authenticated:
            raise PermissionDenied()
        serializer = SubmissionInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        submission, created = create_submission(request.user, serializer.validated_data)
        submission.refresh_from_db()
        return Response(SubmissionSerializer(submission).data, status=201 if created else 200)

    def get_throttles(self):
        if self.action == 'create':
            self.throttle_scope = 'submit'
            return [ScopedRateThrottle()]
        return super().get_throttles()

    @action(detail=True, methods=['post'])
    def cancel(self, request, pk=None):
        submission = get_object_or_404(Submission, pk=pk, owner=request.user)
        if not Submission.objects.filter(pk=pk, status='queued').update(status='cancelled', updated_at=timezone.now()):
            raise ValidationError('只能取消尚未开始的任务。')
        submission.refresh_from_db()
        return Response(SubmissionSerializer(submission).data)


class HintViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = HintSerializer

    def get_queryset(self):
        return HintRequest.objects.filter(owner=self.request.user).order_by('-created_at')

    def create(self, request):
        serializer = HintInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        hint = create_hint(request.user, serializer.validated_data)
        hint.refresh_from_db()
        return Response(HintSerializer(hint).data, status=201)

    def get_throttles(self):
        if self.action == 'create':
            self.throttle_scope = 'hint'
            return [ScopedRateThrottle()]
        return super().get_throttles()


class LegacyJobsView(APIView):
    """Small bridge for PaperLeet's existing polling UI; browser IDs are not auth."""

    def serialize(self, job):
        return {'id': job.pk.hex, 'problem': job.problem.upstream_id or job.problem.slug,
                'status': job.status, 'ahead': 0, **({'report': job.report} if job.report else {}),
                **({'error': job.error} if job.error else {})}

    def post(self, request, identifier=None, cancel=False):
        if identifier and cancel:
            job = get_object_or_404(Submission, pk=uuid.UUID(identifier), owner=request.user)
            if not Submission.objects.filter(pk=job.pk, status='queued').update(status='cancelled', updated_at=timezone.now()):
                raise ValidationError('任务已经开始，无法取消。')
            job.refresh_from_db()
            return Response(self.serialize(job))
        problem = visible_problems(request.user).filter(upstream_id=request.data.get('problem')).first()
        if not problem:
            raise ValidationError({'problem': '请先导入题库。'})
        job, created = create_submission(request.user, {**request.data, 'problem': problem.pk})
        job.refresh_from_db()
        return Response(self.serialize(job), status=202)

    def get(self, request, identifier):
        job = get_object_or_404(Submission.objects.select_related('problem'), pk=uuid.UUID(identifier), owner=request.user)
        return Response(self.serialize(job))
