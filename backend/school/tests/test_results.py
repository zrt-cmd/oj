import csv
from io import StringIO
from django.test import TestCase
from rest_framework.test import APIClient
from school.models import Assignment, Classroom, Enrollment, Problem, Submission, User


class AssignmentResultsTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create_user('teacher', password='a-test-password!', role='teacher')
        cls.other_teacher = User.objects.create_user('other-teacher', password='a-test-password!', role='teacher')
        cls.s1 = User.objects.create_user('s1', password='a-test-password!', first_name='Student One')
        cls.s2 = User.objects.create_user('s2', password='a-test-password!', first_name='Student Two')
        cls.s3 = User.objects.create_user('s3', password='a-test-password!', first_name='Student Three')
        cls.classroom = Classroom.objects.create(name='Class', teacher=cls.teacher)
        for student in (cls.s1, cls.s2, cls.s3):
            Enrollment.objects.create(classroom=cls.classroom, student=student)
        cls.p1 = Problem.objects.create(slug='p1', title='Problem One', statement='x',
                                        owner=cls.teacher, published=True)
        cls.p2 = Problem.objects.create(slug='p2', title='Problem Two', statement='x',
                                        owner=cls.teacher, published=True)
        cls.assignment = Assignment.objects.create(classroom=cls.classroom, title='HW', published=True)
        cls.assignment.problems.set([cls.p1, cls.p2])

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.teacher)

    def submission(self, owner, problem, status, verdict='', assignment='default'):
        return Submission.objects.create(
            owner=owner, problem=problem,
            assignment=self.assignment if assignment == 'default' else assignment,
            code='x', source_sha256='a' * 64, status=status, verdict=verdict, language='python')

    def make_fixtures(self):
        self.submission(self.s1, self.p1, 'succeeded', 'AC')
        self.submission(self.s1, self.p1, 'succeeded', 'AC')
        self.submission(self.s1, self.p2, 'succeeded', 'WA')
        self.submission(self.s1, self.p2, 'succeeded', 'AC', assignment=None)  # free practice
        self.submission(self.s2, self.p2, 'queued')
        self.submission(self.s3, self.p1, 'failed')
        self.submission(self.s3, self.p2, 'succeeded', '')

    def results(self):
        return self.client.get(f'/api/v1/assignments/{self.assignment.pk}/results/')

    def test_scores_review_flags_and_no_free_practice_credit(self):
        self.make_fixtures()
        response = self.results()
        self.assertEqual(response.status_code, 200)
        data = response.data
        self.assertEqual(data['assignment']['problem_count'], 2)
        self.assertEqual([problem['title'] for problem in data['problems']], ['Problem One', 'Problem Two'])
        rows = {row['username']: row for row in data['rows']}
        self.assertEqual(rows['s1']['score'], '50.00')
        self.assertEqual(rows['s1']['passed'], 1)
        self.assertFalse(rows['s1']['needs_review'])
        s1_cells = {cell['problem_id']: cell for cell in rows['s1']['results']}
        self.assertEqual(s1_cells[self.p1.pk]['status'], 'ac')
        self.assertEqual(s1_cells[self.p2.pk]['status'], 'wrong')
        self.assertEqual(s1_cells[self.p2.pk]['verdict'], 'WA')
        self.assertEqual(rows['s2']['score'], '0.00')
        self.assertTrue(rows['s2']['needs_review'])
        s2_cells = {cell['problem_id']: cell for cell in rows['s2']['results']}
        self.assertEqual(s2_cells[self.p2.pk]['status'], 'pending')
        self.assertEqual(rows['s3']['score'], '0.00')
        self.assertTrue(rows['s3']['needs_review'])
        s3_cells = {cell['problem_id']: cell for cell in rows['s3']['results']}
        self.assertEqual(s3_cells[self.p1.pk]['status'], 'failed')
        self.assertEqual(s3_cells[self.p2.pk]['status'], 'ungraded')
        self.assertFalse(any(cell['passed'] for cell in s3_cells.values()))

    def test_ac_from_another_assignment_does_not_count(self):
        other = Assignment.objects.create(classroom=self.classroom, title='Other HW', published=True)
        other.problems.set([self.p1])
        self.submission(self.s1, self.p1, 'succeeded', 'AC', assignment=other)
        data = self.results().data
        row = next(item for item in data['rows'] if item['username'] == 's1')
        self.assertEqual(row['score'], '0.00')
        cell = next(item for item in row['results'] if item['problem_id'] == self.p1.pk)
        self.assertEqual(cell['status'], 'none')

    def test_csv_matches_every_json_row(self):
        self.make_fixtures()
        data = self.results().data
        response = self.client.get(f'/api/v1/assignments/{self.assignment.pk}/results/?export=csv')
        rows = list(csv.reader(StringIO(response.content.decode('utf-8-sig'))))
        by_user = {row[0]: row for row in rows[1:]}
        for json_row in data['rows']:
            csv_row = by_user[json_row['username']]
            self.assertEqual(csv_row[-3], str(json_row['passed']))
            self.assertEqual(csv_row[-2], json_row['score'])
            self.assertEqual(csv_row[-1], '是' if json_row['needs_review'] else '否')

    def test_results_permissions(self):
        self.client.force_authenticate(self.other_teacher)
        self.assertEqual(self.results().status_code, 404)
        self.client.force_authenticate(self.s1)
        self.assertEqual(self.results().status_code, 403)
        self.client.force_authenticate(self.teacher)
        self.assertEqual(self.results().status_code, 200)

    def test_csv_matches_json_and_neutralizes_formulas(self):
        self.make_fixtures()
        self.s1.first_name = '=SUM(A1:A2)'
        self.s1.save(update_fields=['first_name'])
        response = self.client.get(f'/api/v1/assignments/{self.assignment.pk}/results/?export=csv')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response['Content-Type'].startswith('text/csv'))
        self.assertIn('attachment;', response['Content-Disposition'])
        text = response.content.decode('utf-8-sig')
        rows = list(csv.reader(StringIO(text)))
        self.assertEqual(rows[0][:2], ['用户名', '姓名'])
        self.assertEqual(rows[0][-3:], ['通过题数', '总分', '待核查'])
        row = next(item for item in rows if item[0] == 's1')
        self.assertEqual(row[1], "'=SUM(A1:A2)")
        self.assertEqual(row[2:4], ['通过', '未通过（WA）'])
        self.assertEqual(row[-3:], ['1', '50.00', '否'])
        self.assertFalse(any(cell.startswith(('=', '+', '-', '@')) for cell in rows[0] + row))
        json_data = self.results().data
        json_row = next(item for item in json_data['rows'] if item['username'] == 's1')
        self.assertEqual((json_row['passed'], json_row['score']),
                         (int(row[-3]), row[-2]))
