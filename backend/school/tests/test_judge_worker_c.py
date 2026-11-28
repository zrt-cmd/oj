from unittest.mock import patch

from django.test import TestCase

from school.models import Problem, Run, Submission, TestCase as JudgeCase, User
from school.tasks import judge_submission, run_code


class JudgeWorkerBoundaryTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create_user('teacher', password='test-only-password', role='teacher')
        cls.student = User.objects.create_user('student', password='test-only-password')
        cls.problem = Problem.objects.create(slug='empty-output', title='Empty', statement='x',
                                             owner=cls.teacher, published=True)
        cls.sample = JudgeCase.objects.create(problem=cls.problem, stdin='', expected_stdout='',
                                              is_public=True)

    @patch('school.judging.run_python', return_value={'status': 'Accepted', 'exitStatus': 0, 'files': {}})
    def test_missing_stdout_cannot_mark_sample_matched(self, runner):
        run = Run.objects.create(owner=self.student, problem=self.problem, sample=self.sample,
                                 is_sample=True, code='pass', stdin='')
        with patch('school.tasks.logger'):
            run_code(str(run.pk))
        run.refresh_from_db()
        self.assertEqual(run.status, 'failed')
        self.assertFalse(run.result)

    def test_stale_submission_cannot_log_discarded_verdict_as_success(self):
        submission = Submission.objects.create(owner=self.student, problem=self.problem,
                                               code='pass', source_sha256='a' * 64,
                                               snapshot={'cases': []})

        def finish_after_recovery(_):
            Submission.objects.filter(pk=submission.pk).update(status='failed')
            return 'AC', {'tests': []}

        with patch('school.judging.grade_submission', side_effect=finish_after_recovery), \
                patch('school.tasks.logger') as logger:
            judge_submission(str(submission.pk))
        submission.refresh_from_db()
        self.assertEqual(submission.status, 'failed')
        self.assertEqual(submission.verdict, '')
        self.assertFalse(any('status=succeeded' in str(call) for call in logger.info.call_args_list))

    def test_recovered_submission_does_not_log_failed_completion_twice(self):
        submission = Submission.objects.create(owner=self.student, problem=self.problem,
                                               code='pass', source_sha256='a' * 64,
                                               snapshot={'cases': []})

        def fail_after_recovery(_):
            Submission.objects.filter(pk=submission.pk).update(status='failed')
            raise RuntimeError('sandbox disconnected')

        with patch('school.judging.grade_submission', side_effect=fail_after_recovery), \
                self.assertLogs('school.tasks', level='INFO') as logs:
            judge_submission(str(submission.pk))
        submission.refresh_from_db()
        self.assertEqual(submission.status, 'failed')
        self.assertFalse(any('finished status=failed' in message for message in logs.output))

    def test_recovered_run_does_not_log_failed_completion_twice(self):
        run = Run.objects.create(owner=self.student, problem=self.problem,
                                 code='pass', stdin='')

        def fail_after_recovery(*_, **__):
            Run.objects.filter(pk=run.pk).update(status='failed')
            raise RuntimeError('sandbox disconnected')

        with patch('school.judging.run_python', side_effect=fail_after_recovery), \
                self.assertLogs('school.tasks', level='INFO') as logs:
            run_code(str(run.pk))
        run.refresh_from_db()
        self.assertEqual(run.status, 'failed')
        self.assertFalse(any('finished status=failed' in message for message in logs.output))
