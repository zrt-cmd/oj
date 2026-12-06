import json

from django.contrib.auth.models import Permission
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase

from school.models import Problem, Tag, User


class ProblemImportTests(TestCase):
    import_url = '/admin/school/problem/import/'
    list_url = '/admin/school/problem/'

    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create_superuser('import-admin')
        cls.teacher = User.objects.create_user('import-teacher', role='teacher', is_staff=True)
        cls.teacher.user_permissions.set(Permission.objects.filter(
            content_type__app_label='school',
            codename__in=['view_problem', 'add_problem', 'add_testcase'],
        ))
        cls.student = User.objects.create_user('import-student', role='student')

    def setUp(self):
        self.client.force_login(self.admin)

    def upload(self, *problems):
        payload = json.dumps({'problems': problems}, ensure_ascii=False).encode('utf-8')
        return self.client.post(self.import_url, {
            'problem_file': SimpleUploadedFile('questions.json', payload, content_type='application/json'),
        }, follow=True)

    @staticmethod
    def problem(slug, **fields):
        return {'slug': slug, 'title': '判断奇偶', 'statement': '输入整数，输出奇偶结果。', **fields}

    def test_admin_list_links_to_import_and_downloadable_template(self):
        self.assertContains(self.client.get(self.list_url), self.import_url)
        page = self.client.get(self.import_url)
        self.assertContains(page, '导入题目')
        template = self.client.get(self.import_url, {'template': '1'})
        self.assertEqual(template.status_code, 200)
        self.assertIn('attachment', template.headers['Content-Disposition'])
        problems = template.json()['problems']
        self.assertRedirects(self.upload(*problems), self.list_url)
        self.assertEqual(Problem.objects.count(), len(problems))

    def test_bulk_import_preserves_inputs_and_only_exposes_public_samples(self):
        response = self.upload(
            self.problem('draft-question', test_cases=[{'stdin': '', 'expected_stdout': 'READY\n'}]),
            self.problem('published-question', published=True, tags=['数学'], test_cases=[
                {'stdin': ' 7\n', 'expected_stdout': 'ODD\n', 'is_public': True},
                {'stdin': '-3\n', 'expected_stdout': ' ODD\n'},
            ]),
        )
        self.assertRedirects(response, self.list_url)
        self.assertContains(response, '已导入 2 道题')
        draft = Problem.objects.get(slug='draft-question')
        self.assertFalse(draft.published)
        self.assertEqual(draft.cases.get().stdin, '')
        published = Problem.objects.get(slug='published-question')
        self.assertTrue(published.published)
        self.assertEqual(published.owner, self.admin)
        self.assertEqual(list(published.tags.values_list('name', flat=True)), ['数学'])
        self.assertEqual(published.cases.get(is_public=False).expected_stdout, ' ODD\n')
        self.client.force_login(self.student)
        self.assertEqual(self.client.get(f'/api/v1/problems/{draft.pk}/').status_code, 404)
        detail = self.client.get(f'/api/v1/problems/{published.pk}/').json()
        self.assertEqual([(case['stdin'], case['expected_stdout']) for case in detail['samples']],
                         [(' 7\n', 'ODD\n')])

    def test_invalid_question_rolls_back_the_whole_file(self):
        response = self.upload(
            self.problem('valid-first', tags=['不应入库']),
            self.problem('invalid-second', published=True, test_cases=[
                {'stdin': '7', 'expected_stdout': 'ODD', 'is_public': True},
            ]),
        )
        self.assertContains(response, '第 2 题')
        self.assertContains(response, '私有测试')
        self.assertFalse(Problem.objects.exists())
        self.assertFalse(Tag.objects.exists())

    def test_malformed_public_flag_is_rejected_instead_of_exposing_a_case(self):
        response = self.upload(self.problem('bad-flag', test_cases=[
            {'stdin': '7', 'expected_stdout': 'ODD', 'is_public': 'yes'},
        ]))
        self.assertContains(response, '第 1 题第 1 组用例')
        self.assertContains(response, 'is_public')
        self.assertFalse(Problem.objects.exists())

    def test_repeated_json_keys_cannot_override_a_visibility_flag(self):
        payload = b'{"problems":[{"slug":"bad-flag","title":"x","statement":"x","test_cases":' \
                  b'[{"stdin":"7","expected_stdout":"ODD","is_public":false,"is_public":true}]}]}'
        response = self.client.post(self.import_url, {
            'problem_file': SimpleUploadedFile('questions.json', payload),
        })
        self.assertContains(response, '字段 is_public 重复')
        self.assertFalse(Problem.objects.exists())

    def test_non_standard_json_numbers_are_rejected(self):
        response = self.upload(self.problem('bad-number', title=float('nan')))
        self.assertContains(response, 'NaN')
        self.assertFalse(Problem.objects.exists())

    def test_invalid_character_in_json_field_name_renders_an_error(self):
        payload = json.dumps({'problems': [self.problem('bad-field', **{'\ud800': 'value'})]}).encode()
        response = self.client.post(self.import_url, {
            'problem_file': SimpleUploadedFile('questions.json', payload),
        })
        self.assertContains(response, 'JSON 字段名包含无效字符')
        self.assertFalse(Problem.objects.exists())

    def test_preexisting_ambiguous_tag_gives_an_error_and_rolls_back(self):
        Tag.objects.create(name='Math')
        Tag.objects.create(name='math')
        response = self.upload(self.problem('valid-first'), self.problem('ambiguous-tag', tags=['Math']))
        self.assertContains(response, '同名标签')
        self.assertFalse(Problem.objects.exists())
        self.assertEqual(Tag.objects.count(), 2)

    def test_duplicate_slugs_cannot_create_or_replace_questions(self):
        existing = Problem.objects.create(**self.problem('existing', title='原有题目'), owner=self.admin)
        duplicate_in_file = self.upload(self.problem('duplicate'), self.problem('duplicate'))
        self.assertContains(duplicate_in_file, '重复')
        duplicate_in_database = self.upload(self.problem('valid-first'), self.problem('existing'))
        self.assertContains(duplicate_in_database, '第 2 题')
        self.assertEqual(Problem.objects.count(), 1)
        existing.refresh_from_db()
        self.assertEqual(existing.title, '原有题目')

    def test_non_admin_cannot_access_or_post_to_import(self):
        self.client.force_login(self.teacher)
        self.assertNotContains(self.client.get(self.list_url), self.import_url)
        self.assertEqual(self.client.get(self.import_url).status_code, 403)
        self.assertEqual(self.upload(self.problem('unauthorized')).status_code, 403)
        self.assertFalse(Problem.objects.exists())
