import calendar
import secrets
import uuid
from datetime import datetime, timedelta
from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.db.models import Case, Count, FloatField, IntegerField, Q, Value, When
from django.db.models.functions import Cast
from django.db.models.functions import TruncDate
from django.http import HttpResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from .judge_languages import VERDICTS
from .models import Assignment, Classroom, Enrollment, HintRequest, Problem, Run, Submission, TestCase, User
from .permissions import IsSuperUser, TeacherWrites, is_teacher
from .problem_import import ImportFormatError, build_template, load_rows_from_bytes, run_problem_import
from .reports import assignment_results, assignment_results_csv
from .serializers import (AssignmentSerializer, ClassroomSerializer, HintInputSerializer, HintSerializer,
                          ProblemSerializer, PublicTestCaseSerializer, RunInputSerializer, RunSerializer,
                          SubmissionInputSerializer, SubmissionSerializer, TestCaseSerializer,
                          UserAdminSerializer, UserSerializer, password_errors)
from .services import (annotate_user_status, create_hint, create_run, create_submission, user_progress,
                       visible_assignments, visible_problems, visible_submissions)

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


class PasswordChangeView(APIView):
    def post(self, request):
        current = request.data.get('current_password')
        new = request.data.get('new_password')
        if not isinstance(current, str) or not isinstance(new, str):
            return Response({'error': '请填写当前密码和新密码。'}, status=400)
        if not request.user.check_password(current):
            return Response({'current_password': ['当前密码不正确。']}, status=400)
        password_errors(new, user=request.user)
        request.user.set_password(new)
        request.user.save(update_fields=['password'])
        update_session_auth_hash(request, request.user)
        return Response({'ok': True, 'csrfToken': get_token(request)})


class HealthView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        from django.conf import settings
        return Response({'ok': True, 'mode': 'school', 'version': '0.1.0',
                         'auth_required': True, 'judge': {'ready': request.user.is_authenticated},
                         'ai': {'configured': settings.AI_PROVIDER != 'disabled'}})


class UserViewSet(viewsets.ModelViewSet):
    """Admin-only account provisioning; roles never change through other APIs."""
    serializer_class = UserAdminSerializer
    permission_classes = [IsSuperUser]
    http_method_names = ['get', 'post', 'patch', 'head', 'options']

    def get_queryset(self):
        qs = User.objects.order_by('id')
        role = self.request.query_params.get('role')
        if role:
            if role not in User.Role.values:
                raise ValidationError({'role': '角色筛选无效。'})
            qs = qs.filter(role=role)
        active = self.request.query_params.get('is_active')
        if active in ('true', 'false'):
            qs = qs.filter(is_active=active == 'true')
        q = self.request.query_params.get('q', '').strip()
        if q:
            qs = qs.filter(Q(username__icontains=q) | Q(first_name__icontains=q))
        return qs

    @action(detail=True, methods=['post'], url_path='reset-password')
    def reset_password(self, request, pk=None):
        user = self.get_object()
        new = request.data.get('new_password')
        if not isinstance(new, str) or not new:
            return Response({'new_password': ['请设置新密码。']}, status=400)
        password_errors(new, user=user)
        user.set_password(new)
        user.save(update_fields=['password'])
        if user == request.user:
            update_session_auth_hash(request, user)
        return Response({'ok': True})


class ClassroomViewSet(viewsets.ModelViewSet):
    serializer_class = ClassroomSerializer
    permission_classes = [TeacherWrites]
    http_method_names = ['get', 'post', 'patch', 'head', 'options']

    def get_queryset(self):
        qs = Classroom.objects.select_related('teacher').prefetch_related('students').order_by('id')
        if self.request.user.is_superuser:
            return qs
        if self.action in ('update', 'partial_update', 'enroll', 'members', 'remove_member'):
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

    @action(detail=True, methods=['get'])
    def members(self, request, pk=None):
        if not is_teacher(request.user):
            raise PermissionDenied('只有本班教师可以查看成员名单。')
        classroom = self.get_object()
        enrollments = Enrollment.objects.filter(classroom=classroom).select_related('student').order_by('student__username', 'student_id')
        return Response([{'id': row.student_id, 'username': row.student.username,
                          'first_name': row.student.first_name, 'is_active': row.student.is_active,
                          'joined_at': row.joined_at} for row in enrollments])

    @action(detail=True, methods=['post'], url_path='remove-member')
    def remove_member(self, request, pk=None):
        classroom = self.get_object()
        username = request.data.get('username')
        if not isinstance(username, str) or not username:
            raise ValidationError({'username': '请输入学生用户名。'})
        enrollment = get_object_or_404(Enrollment, classroom=classroom, student__username=username)
        enrollment.delete()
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
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']

    def get_queryset(self):
        qs = visible_problems(self.request.user).select_related('owner').prefetch_related('tags')
        if not is_teacher(self.request.user) or self.action in ('random_problem', 'recommendation', 'tag_counts') or (
                self.action in ('list', 'retrieve') and self.request.query_params.get('online') == '1'):
            # The online problem bank only exposes published, formally judgeable tasks.
            qs = qs.filter(published=True, kind=Problem.Kind.STDIO)
        if self.action in ('update', 'partial_update', 'destroy') and not self.request.user.is_superuser:
            qs = qs.filter(owner=self.request.user)
        params = self.request.query_params
        if is_teacher(self.request.user) and self.action == 'list':
            if params.get('mine') == '1':
                qs = qs.filter(owner=self.request.user)
            published_param = params.get('published')
            if published_param in ('true', 'false'):
                qs = qs.filter(published=(published_param == 'true'))
            judge_mode = params.get('judge_mode')
            if judge_mode:
                if judge_mode not in Problem.JudgeMode.values:
                    raise ValidationError({'judge_mode': '评测模式筛选无效。'})
                qs = qs.filter(judge_mode=judge_mode)
        q = params.get('q', '').strip()
        if q:
            matches = Q(title__icontains=q) | Q(slug__icontains=q) | Q(statement__icontains=q)
            number = q.lower().removeprefix('p')
            if number.isascii() and number.isdecimal() and len(number) <= 18:
                matches |= Q(pk=int(number))
            qs = qs.filter(matches)
        difficulty = params.get('difficulty')
        if difficulty:
            if difficulty not in Problem.Difficulty.values:
                raise ValidationError({'difficulty': '难度筛选无效。'})
            qs = qs.filter(difficulty=difficulty)
        tag = params.get('tag')
        if tag:
            qs = qs.filter(tags__name__iexact=tag)
        qs = annotate_user_status(qs, self.request.user)
        qs = qs.annotate(
            _submission_count=Count('submissions', distinct=True),
            _accepted_count=Count(
                'submissions',
                filter=Q(submissions__status=Submission.Status.SUCCEEDED, submissions__verdict='AC'),
                distinct=True,
            ),
        )
        problem_status = params.get('status')
        if problem_status:
            if problem_status == 'solved':
                qs = qs.filter(_is_solved=True)
            elif problem_status == 'attempted':
                qs = qs.filter(_is_solved=False, _has_submission=True)
            elif problem_status == 'untried':
                qs = qs.filter(_has_submission=False)
            else:
                raise ValidationError({'status': '题目状态筛选无效。'})

        ordering = params.get('ordering', 'id')
        if ordering == '-id':
            return qs.distinct().order_by('-id')
        if ordering in ('difficulty', '-difficulty'):
            qs = qs.annotate(_diff_rank=Case(
                When(difficulty='easy', then=Value(1)),
                When(difficulty='medium', then=Value(2)),
                When(difficulty='hard', then=Value(3)),
                default=Value(4), output_field=IntegerField(),
            ))
            return qs.distinct().order_by('-_diff_rank' if ordering.startswith('-') else '_diff_rank', 'id')
        if ordering in ('submissions', '-submissions'):
            return qs.distinct().order_by('-_submission_count' if ordering.startswith('-') else '_submission_count', 'id')
        if ordering in ('pass_rate', '-pass_rate'):
            qs = qs.annotate(_pass_rate=Case(
                When(_submission_count__gt=0, then=Cast('_accepted_count', FloatField()) / Cast('_submission_count', FloatField())),
                default=Value(-1.0), output_field=FloatField(),
            ))
            return qs.distinct().order_by('-_pass_rate' if ordering.startswith('-') else '_pass_rate', 'id')
        return qs.distinct().order_by('id')

    def destroy(self, request, *args, **kwargs):
        problem = self.get_object()
        if problem.submissions.exists() or problem.assignments.exists():
            raise ValidationError({'detail': '该题目已有提交或作业引用，不能删除；请改为下架。'})
        problem.delete()
        return Response(status=204)

    @action(detail=False, methods=['get'], url_path='random')
    def random_problem(self, request):
        qs = self.get_queryset()
        count = qs.count()
        return Response(self.get_serializer(qs[secrets.randbelow(count)]).data if count else None)

    @action(detail=False, methods=['get'])
    def recommendation(self, request):
        qs = self.get_queryset()
        problem = qs.filter(_has_submission=False).first() or qs.first()
        return Response(self.get_serializer(problem).data if problem else None)

    @action(detail=False, methods=['get'], url_path='tag-counts')
    def tag_counts(self, request):
        tags = self.get_queryset().order_by().exclude(tags__name__isnull=True).values('tags__name').annotate(
            count=Count('pk', distinct=True)).order_by('tags__name')
        return Response({row['tags__name']: row['count'] for row in tags})

    def perform_create(self, serializer):
        serializer.save(owner=self.request.user)

    def perform_update(self, serializer):
        serializer.save()
        serializer.instance.refresh_from_db()

    @action(detail=True, methods=['get'])
    def samples(self, request, pk=None):
        problem = self.get_object()
        cases = problem.cases.filter(is_public=True)
        return Response(PublicTestCaseSerializer(cases, many=True).data)

    @action(detail=False, methods=['get'], url_path='import-template')
    def import_template(self, request):
        if not is_teacher(request.user):
            raise PermissionDenied('仅教师或管理员可下载导入模板。')
        fmt = request.query_params.get('fmt', 'json')
        try:
            payload, content_type, filename = build_template(fmt)
        except ImportFormatError as exc:
            raise ValidationError({'fmt': str(exc)})
        response = HttpResponse(payload, content_type=content_type)
        response['Content-Disposition'] = f'attachment; filename="{filename}"'
        return response

    @action(detail=False, methods=['post'], url_path='import', parser_classes=[MultiPartParser, FormParser, JSONParser])
    def import_problems(self, request):
        if not is_teacher(request.user):
            raise PermissionDenied('仅教师或管理员可批量导入题目。')

        def parse_flag(val, default=False):
            if isinstance(val, bool):
                return val
            if val is None:
                return default
            return str(val).strip().lower() in ('1', 'true', 'yes', 'on')

        dry_run = parse_flag(request.data.get('dry_run'), True)
        update = parse_flag(request.data.get('update'), False)
        publish = parse_flag(request.data.get('publish'), False)

        uploaded = request.FILES.get('file')
        try:
            if uploaded is not None:
                rows = load_rows_from_bytes(uploaded.read(), filename=uploaded.name, fmt=str(request.data.get('format') or ''))
            else:
                content = request.data.get('content')
                if not isinstance(content, str) or not content.strip():
                    raise ValidationError({'content': '请上传题目文件或粘贴导入内容。'})
                fmt = str(request.data.get('format') or 'json')
                rows = load_rows_from_bytes(content.encode('utf-8'), fmt=fmt)
            result = run_problem_import(
                rows, owner=request.user, dry_run=dry_run, update=update, publish=publish,
            )
        except ImportFormatError as exc:
            raise ValidationError({'detail': str(exc)})
        return Response(result, status=status.HTTP_200_OK if dry_run else status.HTTP_201_CREATED)


class TestCaseViewSet(viewsets.ModelViewSet):
    serializer_class = TestCaseSerializer
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']

    def get_queryset(self):
        if not is_teacher(self.request.user):
            return TestCase.objects.none()
        qs = TestCase.objects.select_related('problem')
        if not self.request.user.is_superuser:
            qs = qs.filter(problem__owner=self.request.user)
        problem = self.request.query_params.get('problem')
        if problem:
            try:
                qs = qs.filter(problem_id=int(problem))
            except ValueError:
                raise ValidationError({'problem': '题目筛选值无效。'})
        return qs

    def check_problem(self, problem):
        if not is_teacher(self.request.user) or (not self.request.user.is_superuser and problem.owner_id != self.request.user.pk):
            raise PermissionDenied('只能管理自己题目的测试数据。')

    def perform_create(self, serializer):
        self.check_problem(serializer.validated_data['problem'])
        serializer.save()

    def perform_update(self, serializer):
        self.check_problem(serializer.validated_data.get('problem', serializer.instance.problem))
        instance = serializer.instance
        if instance.problem.published and not instance.is_public:
            new_public = serializer.validated_data.get('is_public', instance.is_public)
            if new_public and not instance.problem.cases.filter(is_public=False).exclude(pk=instance.pk).exists():
                raise ValidationError({'is_public': '已发布题目至少保留一组私有测试。'})
        serializer.save()

    def perform_destroy(self, instance):
        problem = instance.problem
        if (problem.published and not instance.is_public
                and not problem.cases.filter(is_public=False).exclude(pk=instance.pk).exists()):
            raise ValidationError({'detail': '已发布题目至少保留一组私有测试。'})
        instance.delete()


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
        if classroom is None:
            raise ValidationError({'classroom': '请选择班级。'})
        if not self.request.user.is_superuser and classroom.teacher_id != self.request.user.pk:
            raise PermissionDenied('只能为自己负责的班级布置作业。')
        problems = serializer.validated_data.get('problems')
        if problems is None and serializer.instance is not None:
            problems = list(serializer.instance.problems.all())
        problems = list(problems or [])
        visible = visible_problems(self.request.user)
        for problem in problems:
            if not visible.filter(pk=problem.pk).exists():
                raise PermissionDenied('作业包含不可访问的题目。')
        published = serializer.validated_data.get('published', getattr(serializer.instance, 'published', False))
        if published:
            if not problems:
                raise ValidationError({'problems': '已发布作业至少包含一道题。'})
            if any(problem.kind != Problem.Kind.STDIO or not problem.published for problem in problems):
                raise ValidationError({'problems': '已发布作业只能包含已发布的 Python 输入输出题。'})

    def perform_create(self, serializer):
        self.validate_assignment(serializer)
        serializer.save()

    def perform_update(self, serializer):
        self.validate_assignment(serializer)
        serializer.save()

    @action(detail=False, methods=['get'])
    def completion(self, request):
        if request.user.role != User.Role.STUDENT or request.user.is_superuser:
            raise PermissionDenied('仅学生可以查看本人作业完成度。')
        assignments = self.paginate_queryset(self.get_queryset().filter(
            classroom__students=request.user, published=True).distinct())
        submissions = Submission.objects.filter(owner=request.user, assignment__in=assignments).order_by()
        attempted = set(submissions.values_list('assignment_id', flat=True).distinct())
        passed_pairs = set(submissions.filter(status=Submission.Status.SUCCEEDED, verdict='AC')
                           .values_list('assignment_id', 'problem_id').distinct())
        items = []
        now = timezone.now()
        for assignment in assignments:
            problems = [{'id': problem.pk, 'title': problem.title, 'passed': (assignment.pk, problem.pk) in passed_pairs}
                        for problem in assignment.problems.all()]
            total = len(problems)
            passed = sum(problem['passed'] for problem in problems)
            if total and passed == total:
                state = 'done'
            elif assignment.due_at and assignment.due_at <= now:
                state = 'late'
            else:
                state = 'doing' if assignment.pk in attempted else 'none'
            items.append({'assignment_id': assignment.pk, 'passed': passed, 'total': total,
                          'state': state, 'problems': problems})
        return self.get_paginated_response(items)

    @action(detail=False, methods=['get'])
    def overview(self, request):
        if not is_teacher(request.user):
            raise PermissionDenied('仅教师可以查看教学概览。')
        classes = Classroom.objects.filter(teacher=request.user)
        published = Assignment.objects.filter(classroom__in=classes, published=True)
        needs_review = sum(row['needs_review'] for assignment in published
                           for row in assignment_results(assignment)['rows'])
        return Response({
            'classroom_count': classes.count(),
            'student_count': Enrollment.objects.filter(classroom__in=classes, student__is_active=True)
            .values('student_id').distinct().count(),
            'published_count': published.count(),
            'needs_review_count': needs_review,
        })

    @action(detail=True, methods=['get'])
    def results(self, request, pk=None):
        assignment = self.get_object()
        if not is_teacher(request.user) or (
                not request.user.is_superuser and assignment.classroom.teacher_id != request.user.pk):
            raise PermissionDenied('只有本班教师可以查看作业成绩。')
        data = assignment_results(assignment)
        if request.query_params.get('export') == 'csv':
            response = HttpResponse(assignment_results_csv(data), content_type='text/csv; charset=utf-8')
            response['Content-Disposition'] = f'attachment; filename="assignment-{assignment.pk}-results.csv"'
            return response
        return Response(data)


class SubmissionViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = SubmissionSerializer
    http_method_names = ['get', 'post', 'head', 'options']

    def get_queryset(self):
        qs = visible_submissions(self.request.user)
        params = self.request.query_params
        if params.get('mine') == '1':
            qs = qs.filter(owner=self.request.user)
        for key in ('assignment', 'problem'):
            value = params.get(key)
            if value:
                try:
                    qs = qs.filter(**{f'{key}_id': int(value)})
                except ValueError:
                    raise ValidationError({key: '筛选值无效。'})
        submission_status = params.get('status')
        if submission_status:
            if submission_status not in Submission.Status.values:
                raise ValidationError({'status': '状态筛选无效。'})
            qs = qs.filter(status=submission_status)
        verdict = params.get('verdict')
        if verdict:
            if verdict not in VERDICTS:
                raise ValidationError({'verdict': '评测结果筛选无效。'})
            qs = qs.filter(verdict=verdict)
        student = params.get('student')
        if student:
            qs = qs.filter(owner__username=student)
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


class RunViewSet(viewsets.ReadOnlyModelViewSet):
    """Sample/custom runs are practice only: no official verdict, history or grade."""
    serializer_class = RunSerializer
    http_method_names = ['get', 'post', 'head', 'options']

    def get_queryset(self):
        return Run.objects.filter(owner=self.request.user).select_related('problem').order_by('-created_at')

    def create(self, request):
        serializer = RunInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        run = create_run(request.user, serializer.validated_data)
        run.refresh_from_db()
        return Response(RunSerializer(run).data, status=201)

    def get_throttles(self):
        if self.action == 'create':
            self.throttle_scope = 'run'
            return [ScopedRateThrottle()]
        return super().get_throttles()


class ProgressView(APIView):
    def get(self, request):
        return Response(user_progress(request.user))


class PracticeCalendarView(APIView):
    def get(self, request):
        tz = timezone.get_default_timezone()
        today = timezone.localdate(timezone=tz)
        month = request.query_params.get('month', today.strftime('%Y-%m'))
        try:
            date = datetime.strptime(month, '%Y-%m')
            if date.strftime('%Y-%m') != month or not 2000 <= date.year <= 2099:
                raise ValueError
        except ValueError as exc:
            raise ValidationError({'month': '月份须为 2000-01 至 2099-12，格式 YYYY-MM。'}) from exc
        days = calendar.monthrange(date.year, date.month)[1]
        start = timezone.make_aware(date, tz)
        end = timezone.make_aware(date.replace(day=days), tz)
        end += timedelta(days=1)
        submissions = Submission.objects.filter(owner=request.user, created_at__gte=start, created_at__lt=end)
        grouped = submissions.order_by().annotate(date=TruncDate('created_at', tzinfo=tz)).values('date').annotate(
            count=Count('pk')).order_by('date')
        return Response({'month': month, 'today': today.isoformat(), 'days_in_month': days,
                         'timezone': str(tz), 'dates': list(grouped)})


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
