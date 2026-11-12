from unittest.mock import patch
from django.test import TestCase
from school.judging import SandboxUnavailable
from school.models import Problem, Submission, User
from school.tasks import judge_submission


class JudgeTaskTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create_user('teacher', password='a-test-password!', role='teacher')
        cls.student = User.objects.create_user('student', password='a-test-password!')
        cls.problem = Problem.objects.create(slug='sum', title='Sum', statement='x',
                                             owner=cls.teacher, published=True)

    def make_submission(self):
        return Submission.objects.create(owner=self.student, problem=self.problem, code='print(1)',
                                         source_sha256='a' * 64, status='queued', language='python')

    @patch('school.judging.grade_submission')
    def test_task_persists_all_success_verdicts(self, grade):
        for verdict in ('AC', 'WA', 'TLE', 'MLE', 'RE', 'OLE'):
            submission = self.make_submission()
            grade.return_value = (verdict, {'tests': []})
            judge_submission(str(submission.pk))
            submission.refresh_from_db()
            self.assertEqual((submission.status, submission.verdict), ('succeeded', verdict))

    @patch('school.judging.grade_submission', side_effect=SandboxUnavailable('down'))
    def test_task_failure_is_not_a_wrong_answer(self, grade):
        submission = self.make_submission()
        with patch('school.tasks.logger'):
            judge_submission(str(submission.pk))
        submission.refresh_from_db()
        self.assertEqual(submission.status, 'failed')
        self.assertEqual(submission.verdict, '')
        self.assertIn('服务', submission.error)
