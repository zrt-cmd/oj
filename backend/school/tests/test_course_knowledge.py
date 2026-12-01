import json
from unittest.mock import patch

from django.contrib.auth.models import Permission
from django.core.exceptions import PermissionDenied, ValidationError
from django.test import TestCase
from django.urls import reverse

from school.knowledge import publish_card, retrieve_cards
from school.models import Assignment, AssistantTurn, Classroom, CourseKnowledgeCard, User
from school.tasks import answer_assistant
from school.tutoring import MARKER, teaching_history


class CourseKnowledgeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher = User.objects.create_user('lecturer', is_staff=True, role='teacher')
        cls.other = User.objects.create_user('outsider', is_staff=True, role='teacher')
        cls.student = User.objects.create_user('learner')
        permissions = Permission.objects.filter(codename__in=['view_courseknowledgecard',
            'add_courseknowledgecard', 'change_courseknowledgecard', 'publish_courseknowledgecard'])
        cls.teacher.user_permissions.add(*permissions)
        cls.other.user_permissions.add(*permissions)
        cls.room = Classroom.objects.create(teacher=cls.teacher, name='第一班')
        cls.room.students.add(cls.student)
        cls.work = Assignment.objects.create(classroom=cls.room, title='练习', published=True)
        cls.card = CourseKnowledgeCard.objects.create(classroom=cls.room, author=cls.teacher,
            title='数组下标', keywords='下标、边界', body='从零开始标记每个位置。')

    def turn(self, parent=None, question='如何检查下标？', **ctx):
        return AssistantTurn.objects.create(owner=self.student, parent=parent, question=question,
            context={'当前题目': {'编号': 1}, '当前页面': '云码空间', 'assignment_id': self.work.id,
                     '手动选中的代码': 'a[i]', '当前代码版本': 'a' * 64, **ctx})

    def test_published_retrieval_is_versioned_and_scoped(self):
        first = self.turn()
        self.assertEqual(retrieve_cards(first), {})
        ed, created = publish_card(self.card.pk, self.teacher)
        self.assertTrue(created)
        self.assertFalse(publish_card(self.card.pk, self.teacher)[1])
        self.card.body = '先画出长度为一的数组。'
        self.card.save()
        self.assertEqual(next(iter(retrieve_cards(first).values()))['body'], ed.body)
        publish_card(self.card.pk, self.teacher)
        cards = retrieve_cards(first)
        self.assertEqual(next(iter(cards.values()))['version'], 2)
        ed.body = '事后更换旧文本'
        with self.assertRaises(ValidationError):
            ed.save()
        ed.refresh_from_db()
        self.assertEqual(ed.body, '从零开始标记每个位置。')
        self.assertEqual(retrieve_cards(self.turn(question='请解释链表')), {})
        self.assertEqual(retrieve_cards(self.turn(assignment_id=None)), {})
        self.room.students.remove(self.student)
        self.assertEqual(retrieve_cards(first), {})

    def test_admin_draft_authorship_and_publish_permission(self):
        add = reverse('admin:school_courseknowledgecard_add')
        listing = reverse('admin:school_courseknowledgecard_changelist')
        self.client.force_login(self.other)
        response = self.client.post(add, {'classroom': self.room.pk, 'title': '越界卡', 'keywords': '越界', 'body': '内容'})
        self.assertFormError(response.context['adminform'].form, 'classroom',
                             response.context['adminform'].form.errors['classroom'][0])
        self.assertEqual(CourseKnowledgeCard.objects.count(), 1)
        with self.assertRaises(PermissionDenied):
            publish_card(self.card.pk, self.other)
        self.client.force_login(self.teacher)
        self.client.post(add, {'classroom': self.room.pk, 'author': self.other.pk,
                               'title': '测试', 'keywords': '样例', 'body': '核对输入输出。'})
        self.assertEqual(CourseKnowledgeCard.objects.get(title='测试').author_id, self.teacher.pk)
        self.client.post(listing, {'action': 'review_and_publish', '_selected_action': [str(self.card.pk)]})
        self.assertEqual(self.card.editions.get().reviewer_id, self.teacher.pk)
        self.card.author = self.other
        self.card.save()
        update = reverse('admin:school_courseknowledgecard_change', args=[self.card.pk])
        self.assertEqual(self.client.post(update, {'title': '变更', 'keywords': '不能', 'body': '修改'}).status_code, 403)
        self.teacher.user_permissions.clear()
        with self.assertRaises(PermissionDenied):
            publish_card(self.card.pk, User.objects.get(pk=self.teacher.pk))

    def test_only_retrieved_edition_can_be_cited(self):
        ed, _ = publish_card(self.card.pk, self.teacher)
        turn = self.turn()
        valid_key = f'card_{self.card.pk}_v1'
        output = '用第一项核对。' + MARKER + json.dumps({'status': 'diagnosed', 'concept': 'boundary',
            'intent': 'debug', 'evidence': ['code'], 'next_step': '画出下标。', 'cards': ['forged', valid_key]})
        with patch('school.ai.flash_reply', return_value=output) as model:
            answer_assistant(str(turn.pk))
            model.assert_called_once()
            self.assertIn(valid_key, model.call_args.args[0]['教师已审核课程卡'])
        turn.refresh_from_db()
        self.assertEqual([c['title'] for c in turn.context['diagnosis']['course_cards']], [ed.title])
        self.assertIn('课程知识卡《数组下标》 v1', turn.answer)
        self.card.body = '新版本内容'
        self.card.save()
        publish_card(self.card.pk, self.teacher)
        turn.refresh_from_db()
        self.assertNotIn(self.card.body, turn.answer)

    def test_followup_progresses_only_with_compatible_context(self):
        parent = self.turn(diagnosis={'level': 1, 'status': 'diagnosed'})
        parent.status, parent.answer = 'succeeded', '原代码的行号'
        parent.save()
        child = self.turn(parent, '还是不懂，具体一点')
        self.assertEqual(teaching_history(child)[1], 2)
        self.assertEqual(teaching_history(self.turn(parent, '继续', hint_level=1))[1], 1)
        child.status = 'succeeded'
        child.context['diagnosis'] = {'level': 2, 'status': 'diagnosed'}
        child.save()
        self.assertEqual(teaching_history(self.turn(child, '再提示'))[1], 3)
        child.context['diagnosis']['level'] = 3
        child.save()
        self.assertEqual(teaching_history(self.turn(child, '继续'))[1], 3)
        past, level = teaching_history(self.turn(parent, '继续', 当前代码版本='b' * 64))
        self.assertEqual(level, 1)
        self.assertIn('不同', str(past))
        self.assertNotIn('原代码的行号', str(past))
        self.assertNotIn('a[i]', str(past))
        self.assertEqual(teaching_history(self.turn(parent, '继续', assignment_id=None)), ([], 1))
