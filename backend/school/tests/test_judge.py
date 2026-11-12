from types import SimpleNamespace
from unittest.mock import patch, MagicMock
from django.test import SimpleTestCase, override_settings
from school.judging import grade_submission, run_python, SandboxUnavailable


class JudgeAdapterTests(SimpleTestCase):
    def submission(self):
        return SimpleNamespace(code='print(42)', source_sha256='a' * 64, snapshot={
            'slug': 'sum', 'version': 2, 'time_limit_ms': 2000, 'memory_limit_mb': 128,
            'cases': [{'stdin': 'private input', 'expected_stdout': '42\n'}],
        })

    @patch('school.judging.run_python')
    def test_official_result_compares_on_trusted_side_and_hides_data(self, run):
        run.return_value = {'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': '42\n'}, 'time': 1000}
        verdict, report = grade_submission(self.submission())
        self.assertEqual(verdict, 'AC')
        self.assertTrue(report['official'])
        self.assertNotIn('private input', str(report))
        run.return_value['files']['stdout'] = '0'
        self.assertEqual(grade_submission(self.submission())[0], 'WA')
        run.return_value['status'] = 'Time Limit Exceeded'
        self.assertEqual(grade_submission(self.submission())[0], 'TLE')

    @patch('school.judging.httpx.Client')
    @override_settings(JUDGE_URL='http://sandbox:5050', JUDGE_TOKEN='private-token')
    def test_executor_only_sends_code_to_sandbox_with_resource_limits(self, client):
        response = MagicMock()
        response.json.return_value = [{'status': 'Accepted', 'files': {'stdout': '42'}}]
        transport = client.return_value.__enter__.return_value
        transport.post.return_value = response
        run_python('print(42)', '', 2000, 128)
        payload = transport.post.call_args.kwargs['json']['cmd'][0]
        self.assertEqual(payload['memoryLimit'], 128 * 1024 * 1024)
        self.assertEqual(payload['cpuLimit'], 2_000_000_000)
        self.assertNotIn('private-token', str(payload))
        self.assertEqual(payload['copyIn'], {'main.py': {'content': 'print(42)'}})

    @patch('school.judging.run_python', return_value={'status': 'Internal Error'})
    def test_bad_runtime_is_a_service_error_not_wrong_answer(self, run):
        with self.assertRaises(SandboxUnavailable):
            grade_submission(self.submission())

    @patch('school.judging.run_python', return_value={'status': 'Mystery Status'})
    def test_unknown_sandbox_status_is_a_service_error(self, run):
        with self.assertRaises(SandboxUnavailable):
            grade_submission(self.submission())

    @patch('school.judging.run_python')
    def test_all_student_visible_verdicts_are_mapped(self, run):
        for sandbox_status, verdict in [
                ('Memory Limit Exceeded', 'MLE'), ('Output Limit Exceeded', 'OLE'),
                ('Nonzero Exit Status', 'RE'), ('Signalled', 'RE'), ('Dangerous Syscall', 'RE')]:
            run.return_value = {'status': sandbox_status}
            self.assertEqual(grade_submission(self.submission())[0], verdict)
        run.return_value = {'status': 'Accepted', 'exitStatus': 1, 'files': {'stdout': '42\n'}}
        self.assertEqual(grade_submission(self.submission())[0], 'RE')
