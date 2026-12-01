"""Classroom-scoped aggregate queries. Never select learner prompts or media."""
from collections import Counter
from datetime import timedelta

from django.db.models import Count
from django.utils import timezone

from .models import AssistantTurn
from .tutoring import CONCEPTS


def classroom_summary(classroom):
    days = 30
    assignments = list(classroom.assignments.values_list('id', flat=True))
    turns = AssistantTurn.objects.filter(
        owner__in=classroom.students.filter(is_active=True),
        created_at__gte=timezone.now() - timedelta(days=days), status='succeeded',
        context__assignment_id__in=assignments, context__has_key='diagnosis',
    )
    totals = turns.aggregate(turns=Count('pk'), learners=Count('owner_id', distinct=True))
    counts, topics, levels = Counter(), Counter(), Counter()
    for row in turns.values('context__diagnosis__status', 'context__diagnosis__concept',
                            'context__diagnosis__level').annotate(n=Count('pk')):
        status = row['context__diagnosis__status']
        n = row['n']
        counts[status] += n
        concept = row['context__diagnosis__concept']
        if status == 'diagnosed' and concept in CONCEPTS:
            topics[concept] += n
        level = row['context__diagnosis__level']
        if level in (1, 2, 3):
            levels[level] += n
    return {**totals, 'window_days': days, 'needs_evidence': counts['needs_evidence'],
            'unavailable': counts['unavailable'], 'diagnosed': counts['diagnosed'],
            'concepts': [{'label': CONCEPTS[key][0], 'count': count, 'practice': CONCEPTS[key][1]}
                         for key, count in sorted(topics.items(), key=lambda item: (-item[1], item[0]))],
            'levels': [{'level': level, 'count': levels[level]} for level in (1, 2, 3)]}
