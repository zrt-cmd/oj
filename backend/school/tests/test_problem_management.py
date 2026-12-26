import io
import json
import tempfile
from pathlib import Path
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient
from school.models import Problem, Submission, TestCase as ProblemCase, User


class ProblemManagementTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create_superuser('super_pm', password='a-test-password!', role='teacher')
        cls.teacher1 = User.objects.create_user('t1_pm', password='a-test-password!', role='teacher')
        cls.teacher2 = User.objects.create_user('t2_pm', password='a-test-password!', role='teacher')
        cls.student = User.objects.create_user('s1_pm', password='a-test-password!', role='student')

    def test_session_exposes_is_superuser(self):
        client = APIClient()
        client.force_authenticate(user=self.admin)
        self.assertTrue(client.get('/api/v1/session/').data['user']['is_superuser'])
        client.force_authenticate(user=self.teacher1)
        self.assertFalse(client.get('/api/v1/session/').data['user']['is_superuser'])

    def test_filters_stats_ordering_and_safe_delete(self):
        p1 = Problem.objects.create(slug='pm-draft', title='Draft', statement='s', owner=self.teacher1, published=False)
        p2 = Problem.objects.create(slug='pm-pub', title='Pub', statement='s', owner=self.teacher1, published=False)
        ProblemCase.objects.create(problem=p2, stdin='1\n', expected_stdout='1\n', is_public=False)
        p2.published = True
        p2.save()
        Submission.objects.create(
            owner=self.student, problem=p2, code='print(1)', source_sha256='1' * 64,
            status='succeeded', verdict='AC',
        )
        Submission.objects.create(
            owner=self.student, problem=p2, code='print(0)', source_sha256='2' * 64,
            status='succeeded', verdict='WA',
        )

        client = APIClient()
        client.force_authenticate(user=self.teacher1)
        drafts = client.get('/api/v1/problems/?mine=1&published=false').data['results']
        self.assertEqual([r['slug'] for r in drafts], ['pm-draft'])

        pubs = client.get('/api/v1/problems/?published=true&ordering=-pass_rate').data['results']
        self.assertEqual(pubs[0]['slug'], 'pm-pub')
        self.assertEqual(pubs[0]['submission_count'], 2)
        self.assertEqual(pubs[0]['accepted_count'], 1)
        self.assertEqual(pubs[0]['pass_rate'], 50.0)
        self.assertEqual(pubs[0]['owner_username'], 't1_pm')

        # Other teacher cannot delete p1
        client.force_authenticate(user=self.teacher2)
        self.assertEqual(client.delete(f'/api/v1/problems/{p1.pk}/').status_code, 404)

        # Referenced problem cannot be deleted
        client.force_authenticate(user=self.teacher1)
        self.assertEqual(client.delete(f'/api/v1/problems/{p2.pk}/').status_code, 400)

        # Unreferenced draft can be deleted by owner
        self.assertEqual(client.delete(f'/api/v1/problems/{p1.pk}/').status_code, 204)
        self.assertFalse(Problem.objects.filter(pk=p1.pk).exists())

    def test_bulk_import_problems_dedup_dry_run_and_publish(self):
        pack = [
            {
                'slug': 'bulk-01', 'title': '批量题一', 'statement': '求两数和',
                'difficulty': '基础', 'tags': ['数学', '入门'],
                'public_cases': [['1 2\n', '3\n']],
                'private_cases': [['10 20\n', '30\n']],
            },
            {
                'slug': 'bulk-01', 'title': '重复编号', 'statement': 'dup',
                'difficulty': 'easy',
            },
            {
                'slug': 'bulk-02', 'title': '仅样例草稿', 'statement': '无私有测试',
                'difficulty': '中等', 'public_cases': [['1\n', '1\n']],
            },
        ]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'pack.json'
            path.write_text(json.dumps(pack, ensure_ascii=False), encoding='utf-8')

            out = io.StringIO()
            call_command('import_problems', str(path), owner='t1_pm', dry_run=True, stdout=out)
            self.assertIn('[DRY-RUN] total=3 valid=2 duplicates=1 errors=0', out.getvalue())
            self.assertFalse(Problem.objects.filter(slug='bulk-01').exists())

            out2 = io.StringIO()
            call_command('import_problems', str(path), owner='t1_pm', publish=True, stdout=out2)
            self.assertIn('created=2 updated=0 published=1', out2.getvalue())
            p1 = Problem.objects.get(slug='bulk-01')
            p2 = Problem.objects.get(slug='bulk-02')
            self.assertTrue(p1.published)
            self.assertFalse(p2.published)
            self.assertEqual(p1.cases.count(), 2)

    def test_import_api_permissions_templates_precheck_and_ownership(self):
        client = APIClient()
        # Student blocked from template and import
        client.force_authenticate(user=self.student)
        self.assertEqual(client.get('/api/v1/problems/import-template/?fmt=json').status_code, 403)
        self.assertEqual(client.post('/api/v1/problems/import/', {'format': 'json', 'content': '[]'}, format='json').status_code, 403)

        # Teacher downloads JSON and CSV templates
        client.force_authenticate(user=self.teacher1)
        tpl_json = client.get('/api/v1/problems/import-template/?fmt=json')
        self.assertEqual(tpl_json.status_code, 200)
        parsed = json.loads(tpl_json.content.decode('utf-8'))
        self.assertGreaterEqual(len(parsed['problems']), 2)

        tpl_csv = client.get('/api/v1/problems/import-template/?fmt=csv')
        self.assertEqual(tpl_csv.status_code, 200)
        self.assertIn('slug,title', tpl_csv.content.decode('utf-8-sig'))

        # Dry-run via uploaded CSV file does not write DB
        csv_file = SimpleUploadedFile('problems.csv', tpl_csv.content, content_type='text/csv')
        pre = client.post('/api/v1/problems/import/', {'file': csv_file, 'dry_run': '1', 'publish': '1'}, format='multipart')
        self.assertEqual(pre.status_code, 200)
        self.assertTrue(pre.data['dry_run'])
        self.assertEqual(pre.data['valid_count'], 2)
        self.assertFalse(Problem.objects.filter(slug='demo-a-plus-b').exists())

        # Actual import via pasted JSON
        imp = client.post('/api/v1/problems/import/', {
            'format': 'json', 'content': tpl_json.content.decode('utf-8'),
            'dry_run': False, 'publish': True,
        }, format='json')
        self.assertEqual(imp.status_code, 201)
        self.assertEqual(imp.data['created'], 2)
        self.assertEqual(imp.data['published'], 2)

        # Other teacher cannot overwrite teacher1's slug even with update=True
        client.force_authenticate(user=self.teacher2)
        blocked = client.post('/api/v1/problems/import/', {
            'format': 'json', 'content': tpl_json.content.decode('utf-8'),
            'dry_run': False, 'update': True,
        }, format='json')
        self.assertEqual(blocked.status_code, 201)
        self.assertEqual(blocked.data['updated'], 0)
        self.assertEqual(blocked.data['error_count'], 2)
        self.assertIn('其他教师', blocked.data['items'][0]['reason'])

        # Superuser CAN overwrite any slug
        client.force_authenticate(user=self.admin)
        ok = client.post('/api/v1/problems/import/', {
            'format': 'json', 'content': tpl_json.content.decode('utf-8'),
            'dry_run': False, 'update': True,
        }, format='json')
        self.assertEqual(ok.status_code, 201)
        self.assertEqual(ok.data['updated'], 2)
