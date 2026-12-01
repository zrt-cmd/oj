import json
from unittest.mock import patch

from django.test import TestCase
from rest_framework.test import APIClient

from school.models import AssistantTurn, Assignment, Classroom, User
from school.tasks import answer_assistant
from school.tutoring import MARKER, parse_tutor_reply, visible_answer


class TutorSummaryTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create_user('teacher', role='teacher')
        cls.other_teacher = User.objects.create_user('other-teacher', role='teacher')
        cls.student = User.objects.create_user('student')
        cls.room = Classroom.objects.create(name='CS', teacher=cls.teacher)
        cls.room.students.add(cls.student)
        cls.work = Assignment.objects.create(title='公开样例', classroom=cls.room, published=True)

    def turn(self, **extra):
        return AssistantTurn.objects.create(owner=self.student, question='为什么最后一个不对？',
            context={'当前页面': '云码空间', '当前题目': {'编号': 1}, '手动选中的代码': 'i<n',
                     'hint_level': 2, **extra})

    def test_validated_diagnosis_uses_one_call_and_specific_evidence(self):
        task = self.turn(assignment_id=self.work.id)
        meta = {'intent': 'debug', 'status': 'diagnosed', 'concept': 'boundary', 'evidence': ['code'],
                'next_step': '列出 n=1 时最后一次迭代的下标。'}
        output = '写出最后一次迭代时的下标。' + MARKER + json.dumps(meta, ensure_ascii=False)
        for i in range(1, len(MARKER)):
            self.assertEqual(visible_answer('检查下标。'+MARKER[:i]), '检查下标。')
        with patch('school.ai.flash_reply', return_value=output) as model:
            answer_assistant(str(task.pk))
            model.assert_called_once()
        task.refresh_from_db()
        d = task.context['diagnosis']
        self.assertEqual((d['evidence'], d['concept'], d['level']), (['选中代码'], 'boundary', 2))
        self.assertTrue(d['knowledge_card'])
        self.assertNotIn(MARKER, task.answer)

    def test_unavailable_or_unsupported_source_never_counts_as_diagnosis(self):
        sources = {'question': '本次提问', 'submission': '正式评测结论'}
        meta = {'intent': 'debug', 'status': 'diagnosed', 'concept': 'boundary', 'evidence': ['submission'],
                'next_step': '附上这条代码。'}
        _, d = parse_tutor_reply('收到' + MARKER + json.dumps(meta), sources, 1)
        self.assertEqual((d['status'], d['concept']), ('needs_evidence', 'unknown'))
        meta['evidence'] = ['code']
        _, d = parse_tutor_reply('收到' + MARKER + json.dumps(meta), sources, 1)
        self.assertEqual(d['status'], 'unavailable')

    def test_cross_version_no_paid_call(self):
        turn = self.turn(材料冲突=['运行结果来自旧版本'], image='raw')
        with patch('school.ai.flash_reply') as model:
            answer_assistant(str(turn.pk))
            model.assert_not_called()
        turn.refresh_from_db()
        self.assertNotIn('image', turn.context)
        self.assertEqual(turn.context['diagnosis']['status'], 'needs_evidence')
        self.assertIn('重新运行', turn.answer)

    def test_summary_only_contains_class_owned_aggregates(self):
        diagnosis = {'status': 'diagnosed', 'concept': 'boundary', 'level': 1, 'next_step': 'PRIVATE'}
        for assignment in (self.work.id, self.work.id, None):
            t = self.turn(assignment_id=assignment, diagnosis=diagnosis)
            AssistantTurn.objects.filter(pk=t.pk).update(status='succeeded')
        other_room = Classroom.objects.create(name='另一班', teacher=self.other_teacher)
        other_room.students.add(self.student)
        other_work = Assignment.objects.create(title='他班', classroom=other_room)
        t = self.turn(assignment_id=other_work.id, diagnosis=diagnosis)
        AssistantTurn.objects.filter(pk=t.pk).update(status='succeeded')
        client = APIClient()
        path = f'/api/v1/classrooms/{self.room.id}/tutor-summary/'
        client.force_authenticate(self.teacher)
        data = client.get(path).data
        self.assertEqual((data['turns'], data['learners'], data['concepts'][0]['count']), (2, 1, 2))
        self.assertNotIn('PRIVATE', str(data))
        self.assertNotIn('i<n', str(data))
        self.assertNotIn('student', str(data))
        self.room.students.remove(self.student)
        self.assertEqual(client.get(path).data['turns'], 0)
        client.force_authenticate(self.other_teacher)
        self.assertEqual(client.get(path).status_code, 404)
        client.force_authenticate(self.student)
        self.assertEqual(client.get(path).status_code, 403)
