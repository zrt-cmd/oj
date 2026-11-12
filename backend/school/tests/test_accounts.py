from django.test import Client, TestCase
from rest_framework.test import APIClient
from school.models import User


class AccountManagementTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create_user('admin', password='Admin-pass-1q2w', role='teacher',
                                             is_staff=True, is_superuser=True)
        cls.teacher = User.objects.create_user('teacher', password='Teacher-pass-2w3e', role='teacher')
        cls.student = User.objects.create_user('student', password='Student-pass-3e4r')

    def setUp(self):
        self.client = APIClient()

    def test_student_changes_own_password(self):
        self.client.force_authenticate(self.student)
        wrong = self.client.post('/api/v1/password/', {
            'current_password': 'wrong-pass', 'new_password': 'Fresh-pass-9k2m'}, format='json')
        self.assertEqual(wrong.status_code, 400)
        weak = self.client.post('/api/v1/password/', {
            'current_password': 'Student-pass-3e4r', 'new_password': '123'}, format='json')
        self.assertEqual(weak.status_code, 400)
        response = self.client.post('/api/v1/password/', {
            'current_password': 'Student-pass-3e4r', 'new_password': 'Fresh-pass-9k2m'}, format='json')
        self.assertEqual(response.status_code, 200)
        self.student.refresh_from_db()
        self.assertTrue(self.student.check_password('Fresh-pass-9k2m'))

    def test_password_change_requires_csrf(self):
        client = Client(enforce_csrf_checks=True)
        bootstrap = client.get('/api/v1/session/')
        login = client.post('/api/v1/login/', {
            'username': 'student', 'password': 'Student-pass-3e4r'}, content_type='application/json',
            HTTP_X_CSRFTOKEN=bootstrap.json()['csrfToken'])
        self.assertEqual(login.status_code, 200)
        denied = client.post('/api/v1/password/', {
            'current_password': 'Student-pass-3e4r', 'new_password': 'Fresh-pass-9k2m'},
            content_type='application/json')
        self.assertEqual(denied.status_code, 403)
        allowed = client.post('/api/v1/password/', {
            'current_password': 'Student-pass-3e4r', 'new_password': 'Fresh-pass-9k2m'},
            content_type='application/json', HTTP_X_CSRFTOKEN=login.json()['csrfToken'])
        self.assertEqual(allowed.status_code, 200)

    def test_only_admin_can_manage_users(self):
        for user in (self.teacher, self.student):
            self.client.force_authenticate(user)
            self.assertEqual(self.client.get('/api/v1/users/').status_code, 403)
            self.assertEqual(self.client.post('/api/v1/users/', {
                'username': 'forged', 'password': 'Forged-pass-8j7h', 'role': 'teacher'},
                format='json').status_code, 403)

    def test_admin_creates_updates_deactivates_and_resets(self):
        self.client.force_authenticate(self.admin)
        created = self.client.post('/api/v1/users/', {
            'username': 'new-teacher', 'password': 'Created-pass-5t6y', 'role': 'teacher',
            'first_name': '新教师', 'is_superuser': True}, format='json')
        self.assertEqual(created.status_code, 201)
        self.assertFalse(created.data['is_superuser'])
        user = User.objects.get(username='new-teacher')
        self.assertEqual(user.role, 'teacher')
        self.assertFalse(user.is_superuser)
        self.assertTrue(user.check_password('Created-pass-5t6y'))
        updated = self.client.patch(f'/api/v1/users/{user.pk}/', {'role': 'student', 'is_active': False},
                                    format='json')
        self.assertEqual(updated.status_code, 200)
        user.refresh_from_db()
        self.assertEqual((user.role, user.is_active), ('student', False))
        reset = self.client.post(f'/api/v1/users/{user.pk}/reset-password/',
                                 {'new_password': 'Reset-pass-7y8u'}, format='json')
        self.assertEqual(reset.status_code, 200)
        user.refresh_from_db()
        self.assertTrue(user.check_password('Reset-pass-7y8u'))
        self.assertEqual(self.client.patch(f'/api/v1/users/{self.admin.pk}/', {'is_active': False},
                                           format='json').status_code, 400)

    def test_admin_rejects_invalid_role_and_password_use(self):
        self.client.force_authenticate(self.admin)
        self.assertEqual(self.client.post('/api/v1/users/', {
            'username': 'bad-role', 'password': 'Created-pass-5t6y', 'role': 'superhero'},
            format='json').status_code, 400)
        self.assertEqual(self.client.post('/api/v1/users/', {
            'username': 'no-password', 'role': 'student'}, format='json').status_code, 400)
        user = User.objects.get(username='teacher')
        self.assertEqual(self.client.patch(f'/api/v1/users/{user.pk}/', {
            'password': 'Should-not-work-3d4f'}, format='json').status_code, 400)
