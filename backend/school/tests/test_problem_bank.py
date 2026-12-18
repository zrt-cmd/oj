from rest_framework.test import APIClient
from django.test import TestCase
from school.models import Problem, Submission, Tag, User
from school.models import TestCase as JudgeCase


class ProblemBankTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create_user('teacher', password='a-test-password!', role='teacher')
        cls.other_teacher = User.objects.create_user('other-teacher', password='a-test-password!', role='teacher')
        cls.student = User.objects.create_user('student', password='a-test-password!')
        cls.problem = Problem.objects.create(
            slug='sum', title='Sum', statement='Add two numbers', owner=cls.teacher,
            published=True, difficulty='easy', input_description='two ints',
            output_description='one int', constraints='small')
        cls.problem.tags.add(Tag.objects.create(name='数学'))
        cls.public_case = JudgeCase.objects.create(
            problem=cls.problem, stdin='1 2\n', expected_stdout='3\n', position=0, is_public=True)
        cls.private_case = JudgeCase.objects.create(
            problem=cls.problem, stdin='4 5\n', expected_stdout='9\n', position=1, is_public=False)

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.student)

    def test_student_sees_metadata_and_only_public_samples(self):
        response = self.client.get('/api/v1/problems/')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['count'], 1)
        problem = response.data['results'][0]
        self.assertEqual(problem['difficulty'], 'easy')
        self.assertEqual(problem['tags'], ['数学'])
        self.assertEqual(problem['input_description'], 'two ints')
        self.assertEqual(problem['user_status'], 'untried')
        self.assertEqual(problem['sample_count'], 1)
        self.assertIsNone(problem['private_test_count'])
        self.assertEqual([sample['stdin'] for sample in problem['samples']], ['1 2\n'])
        self.assertNotIn('4 5\n', str(response.data))
        samples = self.client.get(f'/api/v1/problems/{self.problem.pk}/samples/')
        self.assertEqual(len(samples.data), 1)
        self.assertEqual(samples.data[0]['expected_stdout'], '3\n')

    def test_unpublished_and_paperleet_problems_are_not_in_student_bank(self):
        hidden = Problem.objects.create(slug='hidden', title='Hidden', statement='x',
                                        owner=self.teacher, published=False)
        local = Problem.objects.create(slug='local', title='Local', statement='x',
                                       owner=self.teacher, published=True, kind=Problem.Kind.PAPERLEET)
        self.assertEqual(self.client.get(f'/api/v1/problems/{hidden.pk}/').status_code, 404)
        results = self.client.get('/api/v1/problems/').data['results']
        self.assertEqual([row['slug'] for row in results], ['sum'])
        self.client.force_authenticate(self.teacher)
        teacher_results = self.client.get('/api/v1/problems/').data['results']
        self.assertIn('hidden', [row['slug'] for row in teacher_results])
        self.assertIn('local', [row['slug'] for row in teacher_results])

    def test_cloud_catalog_can_show_preview_without_enabling_assessment(self):
        preview = Problem.objects.create(slug='preview', title='待复核题', statement='题面',
                                         owner=self.teacher, published=True, kind=Problem.Kind.PREVIEW)
        JudgeCase.objects.create(problem=preview, stdin='sample', expected_stdout='unreviewed', is_public=True)
        listing = self.client.get('/api/v1/problems/?catalog=1')
        self.assertEqual(listing.status_code, 200)
        self.assertEqual(listing.data['count'], 2)
        data = self.client.get(f'/api/v1/problems/{preview.pk}/?catalog=1').data
        self.assertEqual(data['kind'], 'preview')
        self.assertFalse(data['online_judge_available'])
        self.assertEqual(data['samples'], [])
        self.assertIsNone(data['private_test_count'])
        self.assertEqual(self.client.get('/api/v1/problems/?online=1').data['count'], 1)
        self.assertEqual(self.client.get('/api/v1/progress/?catalog=1').data['preview'], 1)
        for route in ('runs', 'submissions'):
            response = self.client.post(f'/api/v1/{route}/', {'problem': preview.pk, 'code': 'print(1)'}, format='json')
            self.assertEqual(response.status_code, 400)

    def test_search_difficulty_tag_and_status_filters(self):
        Submission.objects.create(owner=self.student, problem=self.problem, code='x', source_sha256='a' * 64,
                                  status='succeeded', verdict='AC', language='python')
        solved = self.client.get('/api/v1/problems/?status=solved')
        self.assertEqual(solved.data['count'], 1)
        self.assertEqual(solved.data['results'][0]['user_status'], 'solved')
        self.assertEqual(self.client.get('/api/v1/problems/?status=untried').data['count'], 0)
        self.assertEqual(self.client.get('/api/v1/problems/?q=Sum').data['count'], 1)
        self.assertEqual(self.client.get('/api/v1/problems/?q=missing').data['count'], 0)
        self.assertEqual(self.client.get('/api/v1/problems/?difficulty=easy').data['count'], 1)
        self.assertEqual(self.client.get('/api/v1/problems/?difficulty=hard').data['count'], 0)
        self.assertEqual(self.client.get('/api/v1/problems/?tag=数学').data['count'], 1)
        self.assertEqual(self.client.get('/api/v1/problems/?tag=missing').data['count'], 0)
        self.assertEqual(self.client.get('/api/v1/problems/?difficulty=impossible').status_code, 400)
        self.assertEqual(self.client.get('/api/v1/problems/?status=unknown').status_code, 400)

    def test_teacher_can_manage_tags_and_private_tests(self):
        self.client.force_authenticate(self.teacher)
        response = self.client.patch(f'/api/v1/problems/{self.problem.pk}/',
                                     {'difficulty': 'hard', 'tags': ['图论', '数学']}, format='json')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(sorted(response.data['tags']), sorted(['图论', '数学']))
        self.assertEqual(response.data['private_test_count'], 1)
        created = self.client.post('/api/v1/test-cases/', {
            'problem': self.problem.pk, 'stdin': '0 0\n', 'expected_stdout': '0\n',
            'position': 2, 'is_public': False}, format='json')
        self.assertEqual(created.status_code, 201)
        self.assertEqual(created.data['is_public'], False)
        self.assertEqual(self.client.get(f'/api/v1/test-cases/?problem={self.problem.pk}').data['count'], 3)

    def test_publish_requires_private_test_and_keeps_one(self):
        self.client.force_authenticate(self.teacher)
        created = self.client.post('/api/v1/problems/', {
            'slug': 'new-problem', 'title': 'New', 'statement': 'statement', 'difficulty': 'easy'}, format='json')
        self.assertEqual(created.status_code, 201)
        problem_id = created.data['id']
        self.assertEqual(self.client.patch(f'/api/v1/problems/{problem_id}/', {'published': True},
                                           format='json').status_code, 400)
        case = self.client.post('/api/v1/test-cases/', {
            'problem': problem_id, 'stdin': '1\n', 'expected_stdout': '1\n'}, format='json')
        self.assertEqual(case.status_code, 201)
        self.assertEqual(self.client.patch(f'/api/v1/problems/{problem_id}/', {'published': True},
                                           format='json').status_code, 200)
        self.assertEqual(self.client.delete(f'/api/v1/test-cases/{case.data["id"]}/').status_code, 400)
        public = self.client.post('/api/v1/test-cases/', {
            'problem': problem_id, 'stdin': '2\n', 'expected_stdout': '2\n', 'is_public': True}, format='json')
        self.assertEqual(self.client.delete(f'/api/v1/test-cases/{public.data["id"]}/').status_code, 204)

    def test_problem_and_test_changes_bump_version(self):
        self.client.force_authenticate(self.teacher)
        self.problem.refresh_from_db()
        version = self.problem.version
        self.client.patch(f'/api/v1/problems/{self.problem.pk}/', {'title': 'Sum updated'}, format='json')
        self.problem.refresh_from_db()
        self.assertEqual(self.problem.version, version + 1)
        version = self.problem.version
        self.client.patch(f'/api/v1/test-cases/{self.private_case.pk}/', {'expected_stdout': '10\n'}, format='json')
        self.problem.refresh_from_db()
        self.assertEqual(self.problem.version, version + 1)
        version = self.problem.version
        self.client.post('/api/v1/test-cases/', {
            'problem': self.problem.pk, 'stdin': '9\n', 'expected_stdout': '9\n'}, format='json')
        self.problem.refresh_from_db()
        self.assertEqual(self.problem.version, version + 1)

    def test_other_teacher_cannot_edit_problem_or_its_tests(self):
        self.client.force_authenticate(self.other_teacher)
        self.assertEqual(self.client.patch(f'/api/v1/problems/{self.problem.pk}/', {'title': 'Hijack'},
                                           format='json').status_code, 404)
        self.assertEqual(self.client.get('/api/v1/test-cases/').data['count'], 0)
        response = self.client.post('/api/v1/test-cases/', {
            'problem': self.problem.pk, 'stdin': 'x', 'expected_stdout': 'y'}, format='json')
        self.assertEqual(response.status_code, 403)

    def test_version_bump_works_with_update_fields(self):
        self.problem.refresh_from_db()
        version = self.problem.version
        self.problem.title = 'Changed with update_fields'
        self.problem.save(update_fields=['title'])
        self.problem.refresh_from_db()
        self.assertEqual(self.problem.version, version + 1)

    def test_student_cannot_create_problem_or_manage_tests(self):
        self.assertEqual(self.client.post('/api/v1/problems/', {
            'slug': 'forged', 'title': 'Forged', 'statement': 'x'}, format='json').status_code, 403)
        self.assertEqual(self.client.get('/api/v1/test-cases/').data['count'], 0)
        self.assertEqual(self.client.delete(f'/api/v1/test-cases/{self.private_case.pk}/').status_code, 404)
