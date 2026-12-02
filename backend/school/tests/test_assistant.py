import base64
import hashlib
import zlib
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

    def test_editor_and_run_versions_are_checked_without_sending_full_source(self):
        run = Run.objects.create(owner=self.student, problem=self.problem, code='print(3)', status='succeeded',
                                 result={'stdout': '3'})
        sha = hashlib.sha256(run.code.encode()).hexdigest()
        data = dict(problem=self.problem.pk, run=str(run.pk), assignment=self.work.pk, hint_level=2,
                    events=[{'kind': 'run', 'time': '2026-12-01T09:10:11Z', 'version': sha}])
        match = self.ask(code_revision=sha, **data)
        evidence = AssistantTurn.objects.get(pk=match.data['id']).context
        self.assertNotIn('材料冲突', evidence)
        self.assertEqual(evidence['assignment_id'], self.work.pk)
        self.assertNotIn(run.code, str(evidence))
        self.assertEqual(evidence['本人运行']['代码版本'], sha)
        self.assertEqual(evidence['学习操作'][0]['kind'], 'run')
        stale = self.ask(code_revision='0' * 64, **data)
        with patch('school.ai.flash_reply') as model:
            answer_assistant(stale.data['id'])
            model.assert_not_called()
        self.assertEqual(self.client.get(URL + stale.data['id'] + '/').data['diagnosis']['status'], 'needs_evidence')

    def test_unavailable_assignment_still_allows_practice_on_visible_problem(self):
        classroom = Classroom.objects.create(teacher=self.problem.owner, name='其他班')
        work = Assignment.objects.create(classroom=classroom, title='其他作业', published=True)
        work.problems.add(self.problem)
        empty = Assignment.objects.create(classroom=self.work.classroom, title='没有这题的作业', published=True)
        self.work.published = False
        self.work.save()
        for assignment in (work.pk, self.work.pk, empty.pk, empty.pk + 1000):
            with self.subTest(assignment=assignment):
                result = self.ask(problem=self.problem.pk, assignment=assignment)
                self.assertEqual(result.status_code, 202)
                turn = AssistantTurn.objects.get(pk=result.data['id'])
                self.assertNotIn('assignment_id', turn.context)
                self.assertEqual(turn.context['当前题目']['编号'], self.problem.pk)
                turn.delete()

        self.problem.published = False
        self.problem.save()
        result = self.ask(problem=self.problem.pk, assignment=work.pk)
        self.assertEqual(result.status_code, 404)
        self.assertEqual(result.data['detail'], '当前题目不可用，请重新选择题目。')
        self.assertFalse(AssistantTurn.objects.exists())

    def test_submission_must_match_a_valid_assignment_context(self):
        other_work = Assignment.objects.create(classroom=self.work.classroom, title='实验二', published=True)
        other_work.problems.add(self.problem)
        attempt = Submission.objects.create(owner=self.student, assignment=self.work, problem=self.problem,
                                            status='succeeded', verdict='WA')
        result = self.ask(problem=self.problem.pk, submission=str(attempt.pk), assignment=other_work.pk)
        self.assertEqual(result.status_code, 400)
        self.assertFalse(AssistantTurn.objects.exists())

    def test_frame_only_lives_in_expiring_cache(self):
        def chunk(kind, payload):
            return len(payload).to_bytes(4, 'big') + kind + payload + zlib.crc32(kind + payload).to_bytes(4, 'big')
        header = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', (1).to_bytes(4, 'big') * 2 + bytes([8, 6, 0, 0, 0]))
        pixels = chunk(b'IDAT', zlib.compress(bytes(5))) + chunk(b'IEND', b'')
        prefix = 'data:image/png;base64,'
        clean = prefix + base64.b64encode(header + pixels).decode()
        image = prefix + base64.b64encode(header + chunk(b'tEXt', b'Comment\x00private-note')
                                          + pixels + b'private-trailer').decode()
        with patch('school.assistant.exchange') as api_store:
            created = self.ask(problem=self.problem.pk, assignment=self.work.pk + 1000,
                               image=image, image_source='screen')
            self.assertEqual(created.status_code, 202)
            context = AssistantTurn.objects.get(pk=created.data['id']).context
            api_store.return_value.__enter__.return_value.setex.assert_called_once_with(context['frame_key'], 120, clean)
            self.assertNotIn(image, str(context))
            self.assertNotIn('assignment_id', context)
        with patch('school.media_store.exchange') as worker_store, patch('school.ai.flash_reply') as model:
            worker_store.return_value.__enter__.return_value.getdel.return_value = None
            answer_assistant(created.data['id'])
            model.assert_not_called()
        turn = AssistantTurn.objects.get(pk=created.data['id'])
        self.assertEqual(turn.status, 'failed')
        self.assertIn('过期', turn.error)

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
