import asyncio
from types import SimpleNamespace
from time import sleep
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

    @patch('school.judging.httpx.AsyncClient')
    @override_settings(JUDGE_URL='http://sandbox:5050', JUDGE_TOKEN='private-token')
    def test_executor_only_sends_code_to_sandbox_with_resource_limits(self, client):
        response = MagicMock()
        response.json.return_value = [{'status': 'Accepted', 'files': {'stdout': '42'}}]
        transport = client.return_value.__aenter__.return_value
        transport.post.return_value = response
        run_python('print(42)', '', 2000, 128)
        payload = transport.post.call_args.kwargs['json']['cmd'][0]
        self.assertEqual(payload['memoryLimit'], 128 * 1024 * 1024)
        self.assertEqual(payload['cpuLimit'], 2_000_000_000)
        self.assertNotIn('private-token', str(payload))
        self.assertEqual(payload['copyIn'], {'main.py': {'content': 'print(42)'}})

    @patch('school.judging.httpx.AsyncClient')
    @override_settings(JUDGE_URL='http://sandbox:5050')
    def test_executor_uses_remaining_submission_budget_as_http_timeout(self, client):
        response = MagicMock()
        response.json.return_value = [{'status': 'Accepted', 'exitStatus': 0,
                                       'files': {'stdout': '42\n'}}]
        client.return_value.__aenter__.return_value.post.return_value = response
        run_python('print(42)', '', 2000, 128, timeout_seconds=3)
        self.assertEqual(client.call_args.kwargs['timeout'], 3)

    @patch('school.judging.httpx.AsyncClient')
    @patch('school.judging.httpx.Client')
    @override_settings(JUDGE_URL='http://sandbox:5050')
    def test_executor_enforces_total_request_deadline(self, sync_client, async_client):
        response = MagicMock()
        response.json.return_value = [{'status': 'Accepted', 'exitStatus': 0,
                                       'files': {'stdout': '42\n'}}]

        def slow_sync_post(*args, **kwargs):
            sleep(0.05)
            return response

        async def slow_async_post(*args, **kwargs):
            await asyncio.sleep(0.05)
            return response

        sync_client.return_value.__enter__.return_value.post.side_effect = slow_sync_post
        async_client.return_value.__aenter__.return_value.post.side_effect = slow_async_post
        with self.assertRaises(SandboxUnavailable) as caught:
            run_python('print(42)', '', 2000, 128, timeout_seconds=0.01)
        self.assertIsInstance(caught.exception.__cause__, TimeoutError)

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

    @patch('school.judging.run_python', return_value={'status': 'Accepted', 'exitStatus': 0, 'files': {}})
    def test_accepted_without_stdout_cannot_become_ac(self, run):
        submission = self.submission()
        submission.snapshot['cases'][0]['expected_stdout'] = ''
        with self.assertRaises(SandboxUnavailable):
            grade_submission(submission)

    @patch('school.judging.run_python', return_value={'status': 'Accepted', 'files': {'stdout': '42\n'}})
    def test_accepted_without_exit_status_is_incomplete(self, run):
        with self.assertRaises(SandboxUnavailable):
            grade_submission(self.submission())

    @patch('school.judging.run_python', return_value={'status': 'Accepted', 'exitStatus': 0,
                                                      'files': {'stdout': '42\n'}, 'time': 'bad'})
    def test_invalid_resource_metric_is_service_failure(self, run):
        with self.assertRaises(SandboxUnavailable):
            grade_submission(self.submission())

    @patch('school.judging.run_python', return_value={'status': 'Accepted', 'exitStatus': 0,
                                                      'files': {'stdout': '42\n'}})
    def test_missing_resource_metric_is_not_reported_as_zero(self, run):
        _, report = grade_submission(self.submission())
        self.assertIsNone(report['tests'][0]['time_ms'])
        self.assertIsNone(report['tests'][0]['memory_kb'])

    @patch('school.judging.GRADE_WALL_LIMIT_SECONDS', 0.001, create=True)
    @patch('school.judging.run_python')
    def test_submission_wall_limit_stops_before_all_cases(self, run):
        run.side_effect = lambda *_, **kwargs: (sleep(0.01) or {'status': 'Accepted', 'exitStatus': 0,
                                                                'files': {'stdout': '42\n'}})
        submission = self.submission()
        submission.snapshot['cases'] *= 3
        with self.assertRaises(SandboxUnavailable):
            grade_submission(submission)
        self.assertLess(run.call_count, 3)

    @patch('school.judging.monotonic', side_effect=[0, 95, 95])
    @patch('school.judging.run_python', return_value={'status': 'Accepted', 'exitStatus': 0,
                                                      'files': {'stdout': '42\n'}})
    def test_submission_passes_remaining_wall_budget_to_executor(self, run, clock):
        self.assertEqual(grade_submission(self.submission())[0], 'AC')
        self.assertEqual(run.call_args.kwargs['timeout_seconds'], 25)

    @patch('school.judging._remove_artifact')
    @patch('school.judging._run_command')
    def test_compiles_once_and_reuses_artifact_without_leaking_private_data(self, run, cleanup):
        submission = self.submission()
        submission.snapshot['language'] = 'cpp'
        submission.snapshot['cases'] *= 2
        compiled = {'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': ''},
                    'fileIds': {'program': 'cached-binary'}}
        executed = {'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': '42\n'}}
        run.side_effect = [compiled, executed, executed]
        verdict, report = grade_submission(submission)
        self.assertEqual((verdict, report['summary']['T1']), ('AC', [2, 2]))
        commands = [call.args[0] for call in run.call_args_list]
        self.assertEqual(commands[0]['files'][0]['content'], '')
        self.assertEqual(commands[0]['copyOutCached'], ['program?'])
        self.assertTrue(all(command['copyIn'] == {'program': {'fileId': 'cached-binary'}}
                            for command in commands[1:]))
        self.assertNotIn('private input', str(report))
        cleanup.assert_called_once_with('cached-binary')

    @patch('school.judging._run_command', return_value={
        'status': 'Nonzero Exit Status', 'exitStatus': 1, 'files': {'stdout': '', 'stderr': 'compiler output'},
    })
    def test_compile_failure_returns_ce_without_running_cases(self, run):
        submission = self.submission()
        submission.snapshot['language'] = 'java'
        verdict, report = grade_submission(submission)
        self.assertEqual(verdict, 'CE')
        self.assertEqual(report['tests'], [])
        self.assertNotIn('compiler output', str(report))
        run.assert_called_once()

    @patch('school.judging._run_command', return_value={
        'status': 'Accepted', 'exitStatus': 0, 'files': {'stdout': ''},
    })
    def test_missing_compiled_artifact_is_service_failure(self, run):
        submission = self.submission()
        submission.snapshot['language'] = 'c'
        with self.assertRaises(SandboxUnavailable):
            grade_submission(submission)
        run.assert_called_once()
