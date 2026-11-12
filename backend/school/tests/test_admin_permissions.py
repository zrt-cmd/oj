from django.contrib.admin.sites import site
from django.contrib.auth.models import Permission
from django.test import RequestFactory, TestCase
from school.admin import ProblemAdmin, SubmissionAdmin
from school.models import Problem, Submission, User


class AdminPermissionTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create_user('admin', password='Admin-pass-1q2w', role='teacher',
                                             is_staff=True, is_superuser=True)
        cls.teacher = User.objects.create_user('teacher', password='Teacher-pass-2w3e', role='teacher',
                                               is_staff=True)
        cls.other_teacher = User.objects.create_user('other', password='Other-pass-3e4r', role='teacher')
        cls.teacher.user_permissions.set(Permission.objects.filter(
            codename__in=['view_problem', 'change_problem', 'add_problem', 'delete_problem']))
        cls.own_problem = Problem.objects.create(slug='own', title='Own', statement='x',
                                                 owner=cls.teacher, published=True)
        cls.other_problem = Problem.objects.create(slug='other', title='Other', statement='x',
                                                   owner=cls.other_teacher, published=True)
        cls.submission = Submission.objects.create(owner=cls.other_teacher, problem=cls.other_problem,
                                                   code='x', source_sha256='a' * 64, status='succeeded',
                                                   verdict='AC', language='python')

    def request_for(self, user):
        request = RequestFactory().get('/admin/')
        request.user = user
        return request

    def test_problem_admin_scopes_teachers_to_their_own_problems(self):
        model_admin = ProblemAdmin(Problem, site)
        request = self.request_for(self.teacher)
        self.assertTrue(model_admin.has_view_permission(request, self.own_problem))
        self.assertFalse(model_admin.has_view_permission(request, self.other_problem))
        self.assertFalse(model_admin.has_change_permission(request, self.other_problem))
        self.assertEqual(set(model_admin.get_queryset(request).values_list('pk', flat=True)),
                         {self.own_problem.pk})

    def test_submission_and_run_admin_are_superuser_only(self):
        model_admin = SubmissionAdmin(Submission, site)
        self.assertFalse(model_admin.has_view_permission(self.request_for(self.teacher)))
        self.assertFalse(model_admin.has_view_permission(self.request_for(self.other_teacher)))
        self.assertTrue(model_admin.has_view_permission(self.request_for(self.admin)))
