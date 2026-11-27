from datetime import datetime, timezone

from django.test import TestCase
from rest_framework.test import APIClient
from school.models import Assignment, Classroom, Enrollment, Problem, Run, Submission, Tag, User


class SpaceAggregateTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create_user('teacher', role='teacher')
        cls.student = User.objects.create_user('student')
        cls.other = User.objects.create_user('other')
        cls.room = Classroom.objects.create(name='Class A', teacher=cls.teacher)
        cls.second = Classroom.objects.create(name='Class B', teacher=cls.teacher)
        for classroom in (cls.room, cls.second):
            Enrollment.objects.create(classroom=classroom, student=cls.student)
        cls.problem = Problem.objects.create(slug='p01-add', title='Add', owner=cls.teacher, published=True)
        cls.work = Assignment.objects.create(title='Assignment', classroom=cls.room, published=True)
        cls.work.problems.add(cls.problem)

    def submit(self, *, owner=None, assignment=None, status='succeeded', verdict='AC'):
        return Submission.objects.create(owner=owner or self.student, assignment=assignment,
                                         problem=self.problem, status=status, verdict=verdict)

    def test_completion_counts_only_distinct_official_acs_in_this_assignment(self):
        client = APIClient()
        client.force_authenticate(self.student)
        self.submit()
        self.submit(owner=self.other, assignment=self.work)
        self.submit(assignment=self.work, verdict='WA')
        Run.objects.create(owner=self.student, problem=self.problem, status='succeeded')
        url = '/api/v1/assignments/completion/'
        self.assertEqual(client.get(url).data['results'][0]['passed'], 0)
        for _ in range(2):
            self.submit(assignment=self.work)
        row = client.get(url).data['results'][0]
        self.assertEqual((row['passed'], row['total'], row['state']), (1, 1, 'done'))
        self.assertTrue(row['problems'][0]['passed'])
        client.force_authenticate(self.other)
        self.assertEqual(client.get(url).data['count'], 0)

    def test_teacher_overview_deduplicates_roster_and_matches_grade_review(self):
        client = APIClient()
        client.force_authenticate(self.student)
        url = '/api/v1/assignments/overview/'
        self.assertEqual(client.get(url).status_code, 403)
        client.force_authenticate(self.teacher)
        self.submit(assignment=self.work, status='failed', verdict='')
        self.assertEqual(client.get(url).data, {
            'classroom_count': 2, 'student_count': 1, 'published_count': 1, 'needs_review_count': 1,
        })
        self.submit(assignment=self.work)
        self.assertEqual(client.get(url).data['needs_review_count'], 0)

    def test_calendar_uses_school_timezone_and_only_my_formal_submissions(self):
        timestamp = datetime(2026, 11, 30, 17, tzinfo=timezone.utc)
        records = [self.submit(), self.submit(), self.submit(owner=self.other)]
        Submission.objects.filter(pk__in=[s.pk for s in records]).update(created_at=timestamp)
        client = APIClient()
        client.force_authenticate(self.student)
        url = '/api/v1/practice-calendar/'
        self.assertEqual(client.get(url, {'month': '2026-11'}).data['dates'], [])
        self.assertEqual(client.get(url, {'month': '2026-12'}).json()['dates'],
                         [{'date': '2026-12-01', 'count': 2}])

    def test_online_problem_selection_excludes_drafts_and_local_problems(self):
        tag = Tag.objects.create(name='math')
        self.problem.tags.add(tag)
        for slug, published, kind in [('draft', False, 'stdio'), ('paper', True, 'paperleet')]:
            problem = Problem.objects.create(slug=slug, owner=self.teacher, published=published, kind=kind)
            problem.tags.add(tag)
        client = APIClient()
        client.force_authenticate(self.teacher)
        response = client.get('/api/v1/problems/random/', {'tag': 'math', 'page': 2})
        self.assertEqual(response.data['id'], self.problem.pk)
        self.assertEqual(client.get('/api/v1/problems/tag-counts/').data, {'math': 1})
        self.assertIsNone(client.get('/api/v1/problems/random/', {'tag': 'unknown'}).data)
