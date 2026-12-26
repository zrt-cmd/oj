from datetime import timedelta
import json
from types import SimpleNamespace
from unittest.mock import patch
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from school.judge_languages import MAX_EFFECTIVE_MEMORY_MB, MAX_EFFECTIVE_TIME_MS, effective_limits
from school.judging import (
    FUNC_MISSING_TORCH_MARKER,
    FUNC_RESULT_MARKER,
    SandboxUnavailable,
    compare_functional_output,
    float_output_matches,
    grade_submission,
)
from school.models import Problem, Submission, TaskOutbox, TestCase as ProblemCase, User
from school.services import create_submission, dispatch_pending_outbox, recover_expired_leases
from school.tasks import judge_submission


class JudgeKernelUpgradesTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create_user('t_kernel', password='a-test-password!', role='teacher')
        cls.student = User.objects.create_user('s_kernel', password='a-test-password!', role='student')

    def test_language_effective_limits_and_caps(self):
        self.assertEqual(effective_limits('cpp', 1000, 128), (1000, 128))
        self.assertEqual(effective_limits('python', 1000, 128), (2500, 192))
        self.assertEqual(effective_limits('java', 1000, 128), (2000, 256))
        self.assertEqual(effective_limits('python', 25000, 1024), (MAX_EFFECTIVE_TIME_MS, MAX_EFFECTIVE_MEMORY_MB))

    def test_float_output_matches(self):
        self.assertTrue(float_output_matches('3.141592\n', '3.1415926\n', tol=1e-5))
        self.assertFalse(float_output_matches('3.14\n', '3.1415926\n', tol=1e-5))
        self.assertFalse(float_output_matches('nan\n', 'nan\n', tol=1e-5))
        self.assertFalse(float_output_matches('inf\n', 'inf\n', tol=1e-5))
        self.assertTrue(float_output_matches('OK 1.0000001\n', 'OK 1.0\n', tol=1e-5))

    @patch('school.judging.run_python')
    def test_spj_checker_ac_wa_and_infra_error(self, run_py):
        sub = SimpleNamespace(code='print(42)', source_sha256='a' * 64, language='python', snapshot={
            'slug': 'spj-demo', 'version': 1, 'language': 'python', 'judge_mode': 'spj',
            'checker_code': 'import sys; sys.exit(0)', 'checker_language': 'python',
            'time_limit_ms': 1000, 'memory_limit_mb': 128,
            'cases': [{'stdin': '1\n', 'expected_stdout': '42\n'}],
        })
        # 1st call: student program; 2nd call: SPJ checker exit 0 -> AC
        run_py.side_effect = [
            {'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': '42\n'}},
            {'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': ''}},
        ]
        verdict, report = grade_submission(sub)
        self.assertEqual(verdict, 'AC')
        self.assertEqual(report['judge_mode'], 'spj')

        # Checker exit 1 -> WA
        run_py.side_effect = [
            {'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': '99\n'}},
            {'status': 'Nonzero Exit Status', 'exitStatus': 1, 'files': {'stdout': '', 'stderr': 'wrong'}},
        ]
        self.assertEqual(grade_submission(sub)[0], 'WA')

        # Checker exit 2 -> SandboxUnavailable (never fake AC/WA)
        run_py.side_effect = [
            {'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': '42\n'}},
            {'status': 'Nonzero Exit Status', 'exitStatus': 2, 'files': {'stdout': '', 'stderr': 'crash'}},
        ]
        with self.assertRaises(SandboxUnavailable):
            grade_submission(sub)

    def test_checker_code_hidden_from_students(self):
        problem = Problem.objects.create(
            slug='spj-secret', title='SPJ', statement='x', owner=self.teacher,
            judge_mode=Problem.JudgeMode.SPJ, checker_code='SECRET_CHECKER_LOGIC',
            checker_language='python', published=False,
        )
        ProblemCase.objects.create(problem=problem, stdin='1\n', expected_stdout='1\n', is_public=False)
        problem.published = True
        problem.save()

        client = APIClient()
        client.force_authenticate(user=self.student)
        resp = client.get(f'/api/v1/problems/{problem.pk}/')
        self.assertEqual(resp.status_code, 200)
        self.assertNotIn('checker_code', resp.data)
        self.assertIn('language_limits', resp.data)
        self.assertEqual(resp.data['judge_mode'], 'spj')

        client.force_authenticate(user=self.teacher)
        resp_teacher = client.get(f'/api/v1/problems/{problem.pk}/')
        self.assertEqual(resp_teacher.status_code, 200)
        self.assertEqual(resp_teacher.data['checker_code'], 'SECRET_CHECKER_LOGIC')

    @patch('school.judging.run_python')
    def test_subtasks_partial_scoring_and_fail_fast(self, run_py):
        sub = SimpleNamespace(code='print(1)', source_sha256='b' * 64, language='python', snapshot={
            'slug': 'subtask-demo', 'version': 1, 'language': 'python', 'judge_mode': 'exact',
            'fail_fast': True, 'time_limit_ms': 1000, 'memory_limit_mb': 128,
            'cases': [
                {'stdin': '1\n', 'expected_stdout': '1\n', 'subtask': 'S1', 'score': 20},
                {'stdin': '2\n', 'expected_stdout': '2\n', 'subtask': 'S1', 'score': 20},
                {'stdin': '3\n', 'expected_stdout': '3\n', 'subtask': 'S2', 'score': 30},
                {'stdin': '4\n', 'expected_stdout': '4\n', 'subtask': 'S2', 'score': 30},
            ],
        })
        # S1 passes both (40 pts); S2 fails case 3 -> case 4 skipped by fail_fast (0 pts)
        run_py.side_effect = [
            {'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': '1\n'}},
            {'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': '2\n'}},
            {'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': '999\n'}},
        ]
        verdict, report = grade_submission(sub)
        self.assertEqual(verdict, 'WA')
        self.assertEqual(run_py.call_count, 3)
        self.assertEqual(report['score'], 40)
        self.assertEqual(report['max_score'], 100)
        self.assertEqual(report['subtasks']['S1']['score'], 40)
        self.assertEqual(report['subtasks']['S2']['score'], 0)

    def test_functional_comparator_and_tensor_protocol(self):
        out = f'debug print\n{FUNC_RESULT_MARKER}' + json.dumps({
            '__tensor__': [[1.0, 2.0000001]], 'dtype': 'float32', 'shape': [1, 2],
        })
        exp = json.dumps({
            'expected': {'__tensor__': [[1.0, 2.0]], 'dtype': 'float32', 'shape': [1, 2]},
            'rtol': 1e-5, 'atol': 1e-5,
        })
        self.assertTrue(compare_functional_output(out, exp))
        bad_dtype = json.dumps({
            'expected': {'__tensor__': [[1.0, 2.0]], 'dtype': 'float64', 'shape': [1, 2]},
        })
        self.assertFalse(compare_functional_output(out, bad_dtype))

    @patch('school.judging.run_python')
    def test_functional_missing_torch_is_service_error(self, run_py):
        sub = SimpleNamespace(code='def f(x): return x', source_sha256='c' * 64, language='python', snapshot={
            'slug': 'pl-func', 'version': 1, 'language': 'python', 'judge_mode': 'functional',
            'time_limit_ms': 2000, 'memory_limit_mb': 256,
            'cases': [{'stdin': '{"function":"f","args":[{"__tensor__":[1.0]}]}', 'expected_stdout': '1.0'}],
        })
        run_py.return_value = {
            'status': 'Nonzero Exit Status', 'exitStatus': 86,
            'files': {'stdout': '', 'stderr': FUNC_MISSING_TORCH_MARKER},
        }
        with self.assertRaises(SandboxUnavailable):
            grade_submission(sub)

    @override_settings(PAPERLEET_ONLINE_JUDGE_ENABLED=True)
    @patch('school.services.publish')
    def test_paperleet_functional_submission_allowed_when_enabled(self, _pub):
        problem = Problem.objects.create(
            slug='pl-enabled', title='PL', statement='x', owner=self.teacher,
            kind=Problem.Kind.PAPERLEET, judge_mode=Problem.JudgeMode.FUNCTIONAL, published=False,
        )
        ProblemCase.objects.create(
            problem=problem, stdin='{"function":"add","args":[1,2]}', expected_stdout='3', is_public=False,
        )
        problem.published = True
        problem.save()
        sub, created = create_submission(self.student, {'problem': problem.pk, 'code': 'def add(a,b): return a+b'})
        self.assertTrue(created)
        self.assertEqual(sub.snapshot['judge_mode'], 'functional')
        self.assertEqual(sub.snapshot['effective_time_limit_ms'], 5000)

    def test_outbox_redispatch_and_expired_lease_recovery(self):
        problem = Problem.objects.create(
            slug='outbox-p', title='Outbox', statement='x', owner=self.teacher, published=False,
        )
        ProblemCase.objects.create(problem=problem, stdin='1\n', expected_stdout='1\n', is_public=False)
        problem.published = True
        problem.save()

        sub = Submission.objects.create(
            owner=self.student, problem=problem, code='print(1)', source_sha256='d' * 64,
            status='queued', language='python',
        )
        outbox = TaskOutbox.objects.create(
            task_name='school.tasks.judge_submission', queue='judge',
            model_label='submission', object_id=str(sub.pk),
        )
        with patch('school.tasks.judge_submission.apply_async') as mock_apply:
            stats = dispatch_pending_outbox()
        self.assertEqual(stats, {'dispatched': 1, 'failed': 0})
        mock_apply.assert_called_once()
        outbox.refresh_from_db()
        self.assertEqual(outbox.status, TaskOutbox.Status.DISPATCHED)

        # Simulate crashed worker with expired lease
        Submission.objects.filter(pk=sub.pk).update(
            status='running', lease_owner='dead-worker:99',
            lease_expires_at=timezone.now() - timedelta(seconds=10),
        )
        recovered = recover_expired_leases(stale_minutes=15)
        self.assertGreaterEqual(recovered, 1)
        sub.refresh_from_db()
        self.assertEqual(sub.status, 'failed')
        self.assertEqual(sub.lease_owner, '')
        self.assertIsNone(sub.lease_expires_at)

    @patch('school.judging.grade_submission')
    def test_worker_sets_and_clears_lease(self, mock_grade):
        problem = Problem.objects.create(
            slug='lease-p', title='Lease', statement='x', owner=self.teacher, published=True,
        )
        sub = Submission.objects.create(
            owner=self.student, problem=problem, code='print(1)', source_sha256='e' * 64,
            status='queued', language='python',
        )
        seen_lease = {}

        def fake_grade(s, renew_lease=None):
            fresh = Submission.objects.get(pk=s.pk)
            seen_lease['owner'] = fresh.lease_owner
            seen_lease['expires'] = fresh.lease_expires_at
            if renew_lease:
                renew_lease()
            return 'AC', {'tests': []}

        mock_grade.side_effect = fake_grade
        judge_submission(str(sub.pk))
        self.assertTrue(seen_lease['owner'])
        self.assertIsNotNone(seen_lease['expires'])
        sub.refresh_from_db()
        self.assertEqual(sub.status, 'succeeded')
        self.assertEqual(sub.lease_owner, '')
        self.assertIsNone(sub.lease_expires_at)
