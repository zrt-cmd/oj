from django.test import TestCase
from rest_framework.test import APIClient
from school.models import Problem, Run, Submission, User


class ProgressTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create_user('teacher', password='a-test-password!', role='teacher')
        cls.student = User.objects.create_user('student', password='a-test-password!')
        cls.solved = Problem.objects.create(slug='solved', title='Solved', statement='x',
                                            owner=cls.teacher, published=True)
        cls.wrong = Problem.objects.create(slug='wrong', title='Wrong', statement='x',
                                           owner=cls.teacher, published=True)
        cls.failed = Problem.objects.create(slug='failed', title='Failed', statement='x',
                                            owner=cls.teacher, published=True)
        cls.unpublished = Problem.objects.create(slug='draft', title='Draft', statement='x',
                                                 owner=cls.teacher, published=False)
        cls.local = Problem.objects.create(slug='local', title='Local', statement='x',
                                           owner=cls.teacher, published=True,
                                           kind=Problem.Kind.PAPERLEET)

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.student)

    def submission(self, problem, status, verdict='', assignment=None):
        return Submission.objects.create(
            owner=self.student, problem=problem, assignment=assignment, code='x',
            source_sha256='a' * 64, status=status, verdict=verdict, language='python')

    def test_progress_counts_only_formal_published_stdio_results(self):
        self.submission(self.solved, 'succeeded', 'AC')
        self.submission(self.solved, 'succeeded', 'AC')  # duplicate AC counts once
        self.submission(self.wrong, 'succeeded', 'WA')
        self.submission(self.failed, 'failed')
        self.submission(self.unpublished, 'succeeded', 'AC')
        self.submission(self.local, 'succeeded', 'AC')
        Run.objects.create(owner=self.student, problem=self.solved, code='x', stdin='',
                           status='succeeded', result={'stdout': 'x'})
        progress = self.client.get('/api/v1/progress/').data
        self.assertEqual(progress, {'total': 3, 'solved': 1, 'attempted': 3, 'unsolved': 0})

    def test_service_failure_and_pending_are_not_solved(self):
        self.submission(self.solved, 'failed')
        self.submission(self.wrong, 'queued')
        progress = self.client.get('/api/v1/progress/').data
        self.assertEqual(progress['solved'], 0)
        self.assertEqual(progress['attempted'], 2)
        self.assertEqual(progress['unsolved'], 1)

    def test_other_students_submissions_do_not_count(self):
        other = User.objects.create_user('other', password='a-test-password!')
        Submission.objects.create(owner=other, problem=self.solved, code='x', source_sha256='a' * 64,
                                  status='succeeded', verdict='AC', language='python')
        progress = self.client.get('/api/v1/progress/').data
        self.assertEqual((progress['solved'], progress['attempted']), (0, 0))
