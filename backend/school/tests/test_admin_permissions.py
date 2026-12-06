from django.contrib.admin.sites import site
from django.contrib.auth.models import Permission
from django.test import Client, RequestFactory, TestCase
from school.admin import ProblemAdmin, SubmissionAdmin
from school.models import Problem, Submission, User
from school.models import TestCase as JudgeCase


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

    def make_draft(self, owner, *, private_case=False):
        problem = Problem.objects.create(slug='draft', title='Draft', statement='x', owner=owner)
        if private_case:
            JudgeCase.objects.create(problem=problem, stdin='1', expected_stdout='1')
            problem.refresh_from_db()
        return problem, f'/admin/school/problem/{problem.pk}/publish/'

    def test_publish_button_uses_protected_post_and_updates_visibility(self):
        draft, publish_url = self.make_draft(self.teacher, private_case=True)
        list_url = '/admin/school/problem/'
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.admin)
        page = client.get(list_url + '?published__exact=0')
        self.assertIn(f'formaction="{publish_url}"', page.content.decode())
        self.assertEqual(client.get(publish_url).status_code, 405)
        self.assertEqual(client.post(publish_url).status_code, 403)
        response = client.post(publish_url, {'csrfmiddlewaretoken': client.cookies['csrftoken'].value}, follow=True)
        self.assertRedirects(response, list_url)
        self.assertContains(response, '已发布')
        self.assertNotContains(response, publish_url)
        next_version = draft.version + 1
        draft.refresh_from_db()
        self.assertTrue(draft.published)
        self.assertEqual(draft.version, next_version)
        student = User.objects.create_user('student', role='student')
        self.client.force_login(student)
        self.assertEqual(self.client.get(f'/api/v1/problems/{draft.pk}/').status_code, 200)

    def test_publish_button_explains_missing_private_case(self):
        draft, publish_url = self.make_draft(self.teacher)
        JudgeCase.objects.create(problem=draft, stdin='1', expected_stdout='1', is_public=True)
        self.client.force_login(self.admin)
        response = self.client.post(publish_url, follow=True)
        self.assertContains(response, '至少需要一组私有测试')
        draft.refresh_from_db()
        self.assertFalse(draft.published)

    def test_teacher_cannot_publish_another_owners_draft(self):
        draft, publish_url = self.make_draft(self.other_teacher, private_case=True)
        self.client.force_login(self.teacher)
        self.assertEqual(self.client.post(publish_url).status_code, 404)
        draft.refresh_from_db()
        self.assertFalse(draft.published)
