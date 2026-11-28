from uuid import uuid4
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.core.cache import cache
from rest_framework.test import APIClient

from school.ai import ModelUnavailable, SchoolLookup, flash_reply
from school.models import AssistantTurn, Assignment, Classroom, Problem, Run, Submission, TestCase as JudgeCase, User
from school.tasks import answer_assistant


URL = '/api/v1/assistant/messages/'


@override_settings(AI_PROVIDER='deepseek')
class AssistantTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.student = User.objects.create_user('learner')
        cls.other = User.objects.create_user('other')
        teacher = User.objects.create_user('teacher', role='teacher')
        room = Classroom.objects.create(name='A班', teacher=teacher)
        room.students.add(cls.student)
        cls.work = Assignment.objects.create(title='实验一', classroom=room, published=True)
        cls.problem = Problem.objects.create(owner=teacher, title='练习', slug='ex', published=True)
        cls.work.problems.add(cls.problem)
        JudgeCase.objects.create(problem=cls.problem, stdin='SENSITIVE_INPUT', expected_stdout='SECRET')

    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.client.force_authenticate(self.student)

    def ask(self, question='给一点提示', **params):
        return self.client.post(URL, {'question': question, 'page': '云码空间', 'id': str(uuid4()), **params}, format='json')

    def test_jobs_and_grades_are_scoped(self):
        self.assertIn('实验一', self.ask('我的未完成作业').data['answer'])
        Submission.objects.create(owner=self.student, assignment=self.work, problem=self.problem,
                                  status='succeeded', verdict='AC')
        self.assertNotIn('实验一', self.ask('我的未完成作业').data['answer'])
        self.assertIn('通过 1 题', self.ask('我的进度').data['answer'])
        self.client.force_authenticate(self.other)
        self.assertNotIn('实验一', self.ask('我的作业').data['answer'])
        self.assertFalse(AssistantTurn.objects.exists())

    def test_task_once_and_followup(self):
        identifier = str(uuid4())
        with patch('school.tasks.answer_assistant.apply_async') as queue, self.captureOnCommitCallbacks(execute=True):
            a = self.ask(id=identifier, problem=self.problem.pk, selection='i<n', language='cpp')
            self.assertEqual(a.status_code, 202)
            self.assertEqual(self.ask(id=identifier, problem=self.problem.pk, selection='i<n', language='cpp').status_code, 200)
            self.assertEqual(self.ask('另一问题', id=identifier).status_code, 400)
        queue.assert_called_once()
        with patch('school.ai.flash_reply', return_value='检查循环条件') as model:
            answer_assistant(identifier)
            answer_assistant(identifier)
            model.assert_called_once()
            self.assertNotIn('SECRET', str(model.call_args))
            self.assertIn('i<n', str(model.call_args))
            nxt = self.ask('具体一点', parent=identifier, problem=self.problem.pk)
            answer_assistant(nxt.data['id'])
            self.assertIn('检查循环条件', str(model.call_args))
        self.client.force_authenticate(self.other)
        self.assertEqual(self.client.get(URL+identifier+'/').status_code, 404)
        self.assertEqual(self.ask(parent=identifier).status_code, 404)

    def test_evidence_and_anonymous_access(self):
        run = Run.objects.create(owner=self.other, problem=self.problem)
        self.assertEqual(self.ask(run=str(run.pk)).status_code, 404)
        self.assertEqual(self.ask(image='https://example.org/file').status_code, 400)
        self.client.force_authenticate(None)
        self.assertEqual(self.ask().status_code, 403)

    def test_model_failure_is_visible(self):
        created = self.ask()
        with patch('school.ai.flash_reply', side_effect=ModelUnavailable('服务不可用')):
            answer_assistant(created.data['id'])
        result = self.client.get(URL+created.data['id']+'/').data
        self.assertEqual((result['status'], result['error']), ('failed', '服务不可用'))

    def test_model_selected_tool_obeys_current_membership(self):
        created = self.ask('请从平台获取我参加的教学小组')
        with patch('school.ai.flash_reply', side_effect=SchoolLookup('classes')):
            answer_assistant(created.data['id'])
        url = URL+created.data['id']+'/'
        self.assertIn('A班', self.client.get(url).data['answer'])
        self.student.classrooms.clear()
        self.assertNotIn('A班', self.client.get(url).data['answer'])

    def test_submission_excludes_snapshot_and_code(self):
        sub = Submission.objects.create(owner=self.student, problem=self.problem, verdict='WA', status='succeeded',
                                        code='user-private-code', snapshot={'cases': ['SECRET']})
        created = self.ask(submission=str(sub.pk))
        with patch('school.ai.flash_reply', return_value='建议检查公开样例') as model:
            answer_assistant(created.data['id'])
            self.assertIn('WA', str(model.call_args))
            self.assertNotIn('SECRET', str(model.call_args))
            self.assertNotIn('user-private-code', str(model.call_args))
        self.client.force_authenticate(self.other)
        self.assertEqual(self.ask(submission=str(sub.pk)).status_code, 404)

    @override_settings(AI_PROVIDER='disabled')
    def test_disabled_guide_and_model_allowlist(self):
        self.assertEqual(self.ask('在哪里切换语言').status_code, 200)
        self.assertEqual(self.ask().status_code, 503)
        with self.settings(AI_PROVIDER='deepseek', AI_API_KEY='test', AI_MODEL='other',
                           AI_BASE_URL='https://api.deepseek.com'):
            with self.assertRaises(ModelUnavailable):
                flash_reply({'问题': '你好'})
