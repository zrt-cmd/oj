from django.test import TestCase
from rest_framework.test import APIClient
from school.models import Classroom, Enrollment, User


class ClassroomMembersTests(TestCase):
    def setUp(self):
        self.teacher = User.objects.create_user('teacher-a', password='test-password', role='teacher')
        self.other_teacher = User.objects.create_user('teacher-b', password='test-password', role='teacher')
        self.student = User.objects.create_user('student-a', password='test-password')
        self.classroom = Classroom.objects.create(name='A 班', teacher=self.teacher)
        Enrollment.objects.create(classroom=self.classroom, student=self.student)
        self.client = APIClient()
        self.url = f'/api/v1/classrooms/{self.classroom.pk}/members/'
        self.remove_url = f'/api/v1/classrooms/{self.classroom.pk}/remove-member/'

    def test_owner_can_list_and_remove_member(self):
        self.client.force_authenticate(self.teacher)
        members = self.client.get(self.url)
        self.assertEqual(members.status_code, 200)
        self.assertEqual([(row['id'], row['username']) for row in members.data],
                         [(self.student.pk, 'student-a')])
        response = self.client.post(self.remove_url, {'username': 'student-a'}, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertFalse(Enrollment.objects.filter(classroom=self.classroom, student=self.student).exists())

    def test_student_and_other_teacher_cannot_access_or_remove(self):
        for user in (self.student, self.other_teacher):
            self.client.force_authenticate(user)
            self.assertNotEqual(self.client.get(self.url).status_code, 200)
            self.assertNotEqual(self.client.post(self.remove_url, {'username': 'student-a'}, format='json').status_code, 200)
        self.assertTrue(Enrollment.objects.filter(classroom=self.classroom, student=self.student).exists())
