"""Review, version and retrieve brief knowledge cards for the current class."""
import re

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction
from django.db.models import OuterRef, Subquery

from .models import Assignment, CourseKnowledgeCard, CourseKnowledgeEdition


def can_review(user):
    return user.is_active and user.is_staff and (
        user.is_superuser or (user.role == 'teacher' and user.has_perm('school.publish_courseknowledgecard')))


@transaction.atomic
def publish_card(card_id, reviewer):
    if not can_review(reviewer):
        raise PermissionDenied
    card = CourseKnowledgeCard.objects.select_for_update().select_related('classroom').get(pk=card_id)
    if not reviewer.is_superuser and card.classroom.teacher_id != reviewer.pk:
        raise PermissionDenied
    card.full_clean()
    if not any(len(k) >= 2 for k in re.split(r'[\s,，、;；]+', card.keywords.strip())):
        raise ValidationError('至少填写一个包含两个字符的检索词。')
    latest = card.editions.order_by('-version').first()
    if latest and (latest.title, latest.keywords, latest.body) == (card.title, card.keywords, card.body):
        return latest, False
    edition = card.editions.create(classroom=card.classroom, version=latest.version + 1 if latest else 1,
        title=card.title, keywords=card.keywords, body=card.body, reviewer=reviewer)
    return edition, True


def retrieve_cards(turn):
    assignment = turn.context.get('assignment_id')
    if not assignment:
        return {}
    assignments = Assignment.objects.filter(pk=assignment)
    if turn.owner.role == 'teacher':
        assignments = assignments.filter(classroom__teacher=turn.owner)
    else:
        assignments = assignments.filter(published=True, classroom__students=turn.owner)
    latest = CourseKnowledgeEdition.objects.filter(card_id=OuterRef('card_id')).order_by('-version')
    candidates = CourseKnowledgeEdition.objects.filter(
        classroom_id__in=assignments.values('classroom_id'), pk=Subquery(latest.values('pk')[:1]))
    context = turn.context
    problem = context.get('当前题目', {})
    query = ' '.join((turn.question, problem.get('标题', ''), context.get('手动选中的代码', ''),
                      context.get('本人运行', {}).get('诊断', ''))).casefold()
    ranked = []
    for edition in candidates:
        terms = {term for term in re.split(r'[\s,，、;；]+', edition.keywords.casefold()) if len(term) >= 2}
        score = sum(len(term) for term in terms if term in query)
        if score:
            ranked.append((score, edition))
    ranked.sort(key=lambda item: (-item[0], item[1].card_id))
    return {f'card_{ed.card_id}_v{ed.version}':
            {'id': ed.card_id, 'version': ed.version, 'title': ed.title, 'body': ed.body}
            for _, ed in ranked[:2]}
