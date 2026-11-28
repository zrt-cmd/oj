import uuid
from datetime import timedelta
from unittest.mock import patch
from django.core.cache import cache
from django.test import TestCase, Client, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from school.models import Assignment, Classroom, Enrollment, HintRequest, Problem, Submission, TestCase as JudgeCase, User


class SchoolAPItests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create_user('teacher', password='a-test-password!', role='teacher')
        cls.other_teacher = User.objects.create_user('other-teacher', password='a-test-password!', role='teacher')
        cls.student = User.objects.create_user('student', password='a-test-password!')
        cls.other = User.objects.create_user('other', password='a-test-password!')
        cls.classroom = Classroom.objects.create(name='C1', teacher=cls.teacher)
        Enrollment.objects.create(classroom=cls.classroom, student=cls.student)
        cls.problem = Problem.objects.create(slug='sum', title='Sum', statement='Add two numbers', owner=cls.teacher, published=True)
        cls.case = JudgeCase.objects.create(problem=cls.problem, stdin='41 1', expected_stdout='42')
        cls.work = Assignment.objects.create(classroom=cls.classroom, title='HW1', published=True)
        cls.work.problems.add(cls.problem)

    def setUp(self):
        # Throttle history is kept in the process cache; isolate tests from each other.
        cache.clear()
        self.client = APIClient()
        self.client.force_authenticate(self.student)

    def submit(self, **extra):
        payload = {'id': str(uuid.uuid4()), 'problem': self.problem.pk, 'code': 'print(42)', 'assignment': self.work.pk}
        payload.update(extra)
        with patch('school.tasks.judge_submission.apply_async') as task:
            with self.captureOnCommitCallbacks(execute=True):
                response = self.client.post('/api/v1/submissions/', payload, format='json')
        return response, task

    def test_login_requires_csrf_and_rotates_session(self):
        client = Client(enforce_csrf_checks=True)
        self.assertEqual(client.post('/api/v1/login/', {'username': 'student', 'password': 'a-test-password!'}, content_type='application/json').status_code, 403)
        bootstrap = client.get('/api/v1/session/')
        response = client.post('/api/v1/login/', {'username': 'student', 'password': 'a-test-password!'},
                               content_type='application/json', HTTP_X_CSRFTOKEN=bootstrap.json()['csrfToken'])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(client.get('/api/v1/session/').json()['user']['username'], 'student')

    def test_student_cannot_create_class_or_see_other_students_work(self):
        self.assertEqual(self.client.post('/api/v1/classrooms/', {'name': 'Forged'}, format='json').status_code, 403)
        response, _ = self.submit()
        self.assertEqual(response.status_code, 201)
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(f"/api/v1/submissions/{response.data['id']}/").status_code, 404)
        self.assertEqual(self.client.get('/api/v1/assignments/').data['count'], 0)

    def test_teacher_cannot_read_other_teachers_class_or_change_it(self):
        self.client.force_authenticate(self.other_teacher)
        self.assertEqual(self.client.get('/api/v1/classrooms/').data['count'], 0)
        self.assertEqual(self.client.patch(f'/api/v1/classrooms/{self.classroom.pk}/', {'name': 'Hijack'}, format='json').status_code, 404)

    def test_hidden_cases_and_snapshot_never_leave_student_api(self):
        response, _ = self.submit()
        self.assertNotIn('snapshot', response.data)
        self.assertNotIn('expected_stdout', str(response.data))
        self.assertEqual(self.client.get('/api/v1/test-cases/').data['count'], 0)
        problem = self.client.get(f'/api/v1/problems/{self.problem.pk}/').data
        self.assertNotIn('cases', problem)
        self.assertNotIn('join_code', self.client.get('/api/v1/classrooms/').data['results'][0])

    def test_idempotent_submission_and_immutable_test_snapshot(self):
        identifier = str(uuid.uuid4())
        response, first_task = self.submit(id=identifier)
        again, second_task = self.submit(id=identifier)
        self.assertEqual((response.status_code, again.status_code), (201, 200))
        self.assertEqual(first_task.call_count, 1)
        self.assertEqual(second_task.call_count, 0)
        self.case.expected_stdout = '999'
        self.case.save()
        self.assertEqual(Submission.objects.get(pk=identifier).snapshot['cases'][0]['expected_stdout'], '42')
        different, _ = self.submit(id=identifier, code='print(0)')
        self.assertEqual(different.status_code, 400)

    def test_expired_assignment_and_unsupported_problem_are_rejected(self):
        self.work.due_at = timezone.now() - timedelta(seconds=1)
        self.work.save()
        self.assertEqual(self.submit()[0].status_code, 400)
        self.problem.kind = 'paperleet'
        self.problem.save()
        self.assertEqual(self.submit(assignment=None)[0].status_code, 400)

    def test_unavailable_broker_is_persisted_as_failure(self):
        with patch('school.services.logger'), patch('school.tasks.judge_submission.apply_async', side_effect=ConnectionError('offline')):
            with self.captureOnCommitCallbacks(execute=True):
                response = self.client.post('/api/v1/submissions/', {'problem': self.problem.pk, 'code': 'print(42)'}, format='json')
        job = Submission.objects.get(pk=response.data['id'])
        self.assertEqual(job.status, 'failed')
        self.assertIn('队列', job.error)

    def test_teacher_only_sees_submissions_to_own_assignments(self):
        response, _ = self.submit()
        own_id = response.data['id']
        private, _ = self.submit(assignment=None)
        self.client.force_authenticate(self.teacher)
        self.assertEqual(self.client.get(f'/api/v1/submissions/{own_id}/').status_code, 200)
        self.assertEqual(self.client.get(f"/api/v1/submissions/{private.data['id']}/").status_code, 404)

    def test_malformed_input_returns_validation_error_not_server_error(self):
        self.assertEqual(self.client.post('/api/v1/submissions/', {'problem': {}, 'code': 'x'}, format='json').status_code, 400)
        self.assertEqual(self.client.post('/api/v1/hints/', {'submission': 'bad-id', 'question': 'help'}, format='json').status_code, 400)

    def test_hint_ownership_and_disabled_provider(self):
        response, _ = self.submit()
        self.client.force_authenticate(self.other)
        denied = self.client.post('/api/v1/hints/', {'submission': response.data['id'], 'question': 'help'}, format='json')
        self.assertEqual(denied.status_code, 404)
        self.client.force_authenticate(self.student)
        with patch('school.tasks.generate_hint.apply_async') as task:
            with self.captureOnCommitCallbacks(execute=True):
                created = self.client.post('/api/v1/hints/', {'submission': response.data['id'], 'question': 'help'}, format='json')
        # Disabled AI must fail immediately, without persisting a job or calling the model.
        self.assertEqual(created.status_code, 503)
        self.assertEqual(HintRequest.objects.count(), 0)
        task.assert_not_called()

    def test_private_problem_and_cross_teacher_assignment_cannot_be_published(self):
        private = Problem.objects.create(slug='private', title='Private', statement='secret', owner=self.other_teacher)
        self.client.force_authenticate(self.teacher)
        response = self.client.post('/api/v1/assignments/', {'classroom': self.classroom.pk, 'title': 'bad', 'problems': [private.pk], 'published': True}, format='json')
        self.assertEqual(response.status_code, 403)

    def test_published_assignment_rejects_draft_problem(self):
        draft = Problem.objects.create(slug='draft', title='Draft', statement='x',
                                       owner=self.teacher, published=False)
        self.client.force_authenticate(self.teacher)
        response = self.client.post('/api/v1/assignments/', {
            'classroom': self.classroom.pk, 'title': 'bad', 'problems': [draft.pk], 'published': True},
            format='json')
        self.assertEqual(response.status_code, 400)
        allowed = self.client.post('/api/v1/assignments/', {
            'classroom': self.classroom.pk, 'title': 'draft homework', 'problems': [draft.pk],
            'published': False}, format='json')
        self.assertEqual(allowed.status_code, 201)

    def test_student_can_join_with_code_but_cannot_enroll_other_people(self):
        self.client.force_authenticate(self.other)
        response = self.client.post('/api/v1/classrooms/join/', {'join_code': self.classroom.join_code}, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(Enrollment.objects.filter(classroom=self.classroom, student=self.other).exists())
        self.assertEqual(self.client.post(f'/api/v1/classrooms/{self.classroom.pk}/enroll/', {'username': 'other'}, format='json').status_code, 403)

    def test_duplicate_worker_delivery_does_not_grade_twice(self):
        response, _ = self.submit()
        from school.tasks import judge_submission
        with patch('school.judging.grade_submission', return_value=('AC', {'tests': []})) as grade:
            judge_submission(response.data['id'])
            judge_submission(response.data['id'])
        self.assertEqual(grade.call_count, 1)
        self.assertEqual(Submission.objects.get(pk=response.data['id']).verdict, 'AC')

    def test_duplicate_uuid_retry_after_deadline_returns_original(self):
        identifier = str(uuid.uuid4())
        response, _ = self.submit(id=identifier)
        self.assertEqual(response.status_code, 201)
        self.work.due_at = timezone.now() - timedelta(seconds=1)
        self.work.save()
        again, task = self.submit(id=identifier)
        self.assertEqual(again.status_code, 200)
        self.assertEqual(again.data['id'], identifier)
        self.assertEqual(task.call_count, 0)
        self.assertEqual(self.submit(id=identifier, code='print(0)')[0].status_code, 400)
        self.assertEqual(self.submit(id=identifier, language='cpp')[0].status_code, 400)
        self.assertEqual(self.submit()[0].status_code, 400)

    @override_settings(MAX_UNFINISHED_SUBMISSIONS=1)
    def test_unfinished_submission_quota_is_enforced(self):
        first, _ = self.submit()
        self.assertEqual(first.status_code, 201)
        second, _ = self.submit()
        self.assertEqual(second.status_code, 429)

    def test_language_and_history_filters(self):
        response, _ = self.submit()
        self.assertEqual(response.data['language'], 'python')
        job = Submission.objects.get(pk=response.data['id'])
        job.status, job.verdict = 'succeeded', 'AC'
        job.save(update_fields=['status', 'verdict'])
        self.assertEqual(self.client.get(f'/api/v1/submissions/?problem={self.problem.pk}').data['count'], 1)
        self.assertEqual(self.client.get(f'/api/v1/submissions/?assignment={self.work.pk}').data['count'], 1)
        self.assertEqual(self.client.get('/api/v1/submissions/?status=succeeded').data['count'], 1)
        self.assertEqual(self.client.get('/api/v1/submissions/?verdict=AC').data['count'], 1)
        self.assertEqual(self.client.get('/api/v1/submissions/?verdict=WA').data['count'], 0)
        self.assertEqual(self.client.get('/api/v1/submissions/?status=unknown').status_code, 400)
        self.assertEqual(self.client.get('/api/v1/submissions/?verdict=unknown').status_code, 400)
        self.assertEqual(self.client.get('/api/v1/submissions/?problem=abc').status_code, 400)

    def test_submission_lifecycle_logs_id_not_source(self):
        with self.assertLogs('school.services', level='INFO') as captured:
            response, _ = self.submit()
        output = '\n'.join(captured.output)
        self.assertIn(str(response.data['id']), output)
        self.assertNotIn('print(42)', output)

    def test_forged_owner_and_verdict_fields_are_ignored(self):
        response, _ = self.submit(owner=self.other.pk, verdict='AC', source_sha256='fake')
        self.assertEqual(response.status_code, 201)
        job = Submission.objects.get(pk=response.data['id'])
        self.assertEqual(job.owner_id, self.student.pk)
        self.assertEqual(job.verdict, '')
        self.assertNotEqual(job.source_sha256, 'fake')
