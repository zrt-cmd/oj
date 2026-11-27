"""Assignment grade aggregation shared by the JSON and CSV representations."""
import csv
from decimal import Decimal, ROUND_HALF_UP
from io import StringIO
from django.utils import timezone
from .models import Submission

STATUS_LABELS = {
    'ac': '通过',
    'pending': '待核查（评测中）',
    'failed': '待核查（服务失败）',
    'cancelled': '已取消',
    'ungraded': '历史未评（不计分）',
    'none': '未提交',
}


def _cell(items):
    """Return (status, verdict, needs_review) for one student × problem pair."""
    if any(item.status == Submission.Status.SUCCEEDED and item.verdict == 'AC' for item in items):
        return 'ac', 'AC', False
    if any(item.status in (Submission.Status.QUEUED, Submission.Status.RUNNING) for item in items):
        return 'pending', '', True
    if any(item.status == Submission.Status.FAILED for item in items):
        return 'failed', '', True
    for item in items:
        if item.status == Submission.Status.SUCCEEDED and item.verdict:
            return 'wrong', item.verdict, False
    if any(item.status == Submission.Status.SUCCEEDED for item in items):
        return 'ungraded', '', False
    if any(item.status == Submission.Status.CANCELLED for item in items):
        return 'cancelled', '', False
    return 'none', '', False


def assignment_results(assignment):
    problems = list(assignment.problems.order_by('id'))
    students = list(assignment.classroom.students.filter(is_active=True).order_by('username', 'id'))
    submissions = Submission.objects.filter(
        assignment=assignment, owner__in=students, problem__in=problems).only(
        'owner', 'problem', 'status', 'verdict')
    grouped = {}
    for submission in submissions:
        grouped.setdefault((submission.owner_id, submission.problem_id), []).append(submission)

    rows = []
    for student in students:
        cells, passed_count, needs_review = [], 0, False
        for problem in problems:
            status, verdict, review = _cell(grouped.get((student.pk, problem.pk), []))
            passed = status == 'ac'
            passed_count += int(passed)
            needs_review = needs_review or review
            cells.append({'problem_id': problem.pk, 'status': status, 'verdict': verdict,
                          'passed': passed, 'needs_review': review})
        total = len(problems)
        score = (Decimal(passed_count) / Decimal(total) * 100).quantize(
            Decimal('0.01'), rounding=ROUND_HALF_UP) if total else Decimal('0.00')
        rows.append({
            'student_id': student.pk, 'username': student.username,
            'first_name': student.first_name or '',
            'score': f'{score:.2f}', 'passed': passed_count, 'total': total,
            'needs_review': needs_review, 'results': cells,
        })

    return {
        'assignment': {'id': assignment.pk, 'title': assignment.title,
                       'classroom_id': assignment.classroom_id,
                       'classroom_name': assignment.classroom.name,
                       'problem_count': len(problems)},
        'problems': [{'id': problem.pk, 'title': problem.title} for problem in problems],
        'rows': rows,
        'generated_at': timezone.now().isoformat(),
    }


def _csv_safe(value):
    text = str(value)
    if text.startswith(('=', '+', '-', '@', '\t', '\r')):
        return "'" + text
    return text


def assignment_results_csv(data):
    output = StringIO(newline='')
    writer = csv.writer(output)
    header = ['用户名', '姓名']
    header += [f'题目 {problem["id"]}：{problem["title"]}' for problem in data['problems']]
    header += ['通过题数', '总分', '待核查']
    writer.writerow([_csv_safe(value) for value in header])
    for row in data['rows']:
        cells = []
        for cell in row['results']:
            label = STATUS_LABELS.get(cell['status'], cell['status'])
            if cell['status'] == 'wrong':
                label = f'未通过（{cell["verdict"]}）'
            cells.append(label)
        line = [row['username'], row['first_name'], *cells,
                row['passed'], row['score'], '是' if row['needs_review'] else '否']
        writer.writerow([_csv_safe(value) for value in line])
    # BOM keeps Excel from mis-decoding Chinese; every cell went through formula neutralization.
    return '﻿' + output.getvalue()
