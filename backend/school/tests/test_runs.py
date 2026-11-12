from datetime import timedelta
from unittest.mock import patch
from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from school.models import Problem, Run, Submission, User
from school.models import TestCase as JudgeCase
from school.tasks import run_code


class RunTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create_user('teacher', password='a-test-password!', role='teacher')
        cls.student = User.objects.create_user('student', password='a-test-password!')
        cls.other = User.objects.create_user('other', password='a-test-password!')
        cls.problem = Problem.objects.create(
            slug='sum', title='Sum', statement='Add', owner=cls.teacher, published=True,
            time_limit_ms=500, memory_limit_mb=64)
        cls.public = JudgeCase.objects.create(
            problem=cls.problem, stdin='1 2\n', expected_stdout='3\n', position=0, is_public=True)
        cls.private = JudgeCase.objects.create(
            problem=cls.problem, stdin='7 8\n', expected_stdout='15\n', position=1, is_public=False)

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.student)

    def create_run(self, **extra):
        payload = {'problem': self.problem.pk, 'code': 'print(3)', 'stdin': '1 2\n'}
        for key, value in extra.items():
            if value is None:
                payload.pop(key, None)
            else:
                payload[key] = value
        with patch('school.tasks.run_code.apply_async') as task:
            with self.captureOnCommitCallbacks(execute=True):
                response = self.client.post('/api/v1/runs/', payload, format='json')
        return response, task

    def test_run_is_queued_and_owner_only(self):
        response, task = self.create_run()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data['status'], 'queued')
        self.assertEqual(response.data['language'], 'python')
        self.assertEqual(task.call_count, 1)
        run_id = response.data['id']
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(f'/api/v1/runs/{run_id}/').status_code, 404)
        self.client.force_authenticate(self.student)
        self.assertEqual(self.client.get(f'/api/v1/runs/{run_id}/').status_code, 200)

    def test_public_sample_run_matches_without_creating_submission(self):
        response, _ = self.create_run(sample=self.public.pk, stdin=None)
        self.assertEqual(response.status_code, 201)
        self.assertTrue(response.data['is_sample'])
        self.assertEqual(response.data['stdin'], '1 2\n')
        with patch('school.judging.run_python', return_value={
                'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': '3\n', 'stderr': ''},
                'time': 2_000_000, 'memory': 4096}) as runner:
            run_code(response.data['id'])
        run = Run.objects.get(pk=response.data['id'])
        self.assertEqual(run.status, 'succeeded')
        self.assertTrue(run.result['matched'])
        self.assertEqual(run.result['stdout'], '3\n')
        self.assertEqual(run.result['time_ms'], 2)
        self.assertEqual(run.result['memory_kb'], 4)
        self.assertNotIn('expected_stdout', run.result)
        self.assertEqual(runner.call_count, 1)
        self.assertEqual(Submission.objects.count(), 0)
        progress = self.client.get('/api/v1/progress/').data
        self.assertEqual((progress['solved'], progress['attempted']), (0, 0))

    def test_custom_run_has_no_official_match_flag(self):
        response, _ = self.create_run(stdin='5 6\n')
        with patch('school.judging.run_python', return_value={
                'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': '11\n'}, 'time': 1000}):
            run_code(response.data['id'])
        run = Run.objects.get(pk=response.data['id'])
        self.assertFalse(run.is_sample)
        self.assertNotIn('matched', run.result)
        self.assertEqual(run.result['stdout'], '11\n')

    def test_private_sample_and_paperleet_problem_are_rejected(self):
        response, _ = self.create_run(sample=self.private.pk, stdin=None)
        self.assertEqual(response.status_code, 404)
        local = Problem.objects.create(slug='local', title='Local', statement='x', owner=self.teacher,
                                       published=True, kind=Problem.Kind.PAPERLEET)
        response, _ = self.create_run(problem=local.pk, stdin=None)
        self.assertEqual(response.status_code, 400)

    def test_run_rejects_sample_and_stdin_together(self):
        response, _ = self.create_run(sample=self.public.pk)
        self.assertEqual(response.status_code, 400)

    def test_unknown_sandbox_status_is_a_service_failure(self):
        response, _ = self.create_run()
        with patch('school.judging.run_python', return_value={'status': 'Mystery Status'}), \
                patch('school.tasks.logger'):
            run_code(response.data['id'])
        run = Run.objects.get(pk=response.data['id'])
        self.assertEqual(run.status, 'failed')
        self.assertIn('运行服务', run.error)
        self.assertFalse(run.result)

    def test_unfinished_run_quota_is_enforced(self):
        with override_settings(MAX_UNFINISHED_RUNS=1):
            first, _ = self.create_run()
            self.assertEqual(first.status_code, 201)
            second, _ = self.create_run()
            self.assertEqual(second.status_code, 429)

    def test_stdin_and_code_size_limits(self):
        response, _ = self.create_run(stdin='x' * (64 * 1024 + 1))
        self.assertEqual(response.status_code, 400)
        response, _ = self.create_run(code='x' * (128 * 1024 + 1))
        self.assertEqual(response.status_code, 400)

    def test_duplicate_delivery_does_not_rerun(self):
        response, _ = self.create_run()
        with patch('school.judging.run_python', return_value={
                'status': 'Accepted', 'files': {'stdout': '3\n'}}) as runner:
            run_code(response.data['id'])
            run_code(response.data['id'])
        self.assertEqual(runner.call_count, 1)

    def test_stale_run_is_recovered_as_failed(self):
        run = Run.objects.create(owner=self.student, problem=self.problem, code='x', stdin='',
                                 status='queued')
        Run.objects.filter(pk=run.pk).update(updated_at=timezone.now() - timedelta(hours=1))
        call_command('recover_tasks', minutes=15, verbosity=0)
        run.refresh_from_db()
        self.assertEqual(run.status, 'failed')
        self.assertIn('超时', run.error)
