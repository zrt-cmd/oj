"""Prepare synthetic HTTP sessions in a deliberately named, isolated staging PostgreSQL database."""
import argparse
import json
import os
import sys
from pathlib import Path

from acceptance_load import local_origin


def make_accounts(count):
    from django.contrib.auth import BACKEND_SESSION_KEY, HASH_SESSION_KEY, SESSION_KEY
    from django.contrib.sessions.backends.db import SessionStore
    from django.utils.crypto import get_random_string
    from school.models import Assignment, Classroom, Enrollment, Problem, TestCase, User

    owner, _ = User.objects.get_or_create(username='acceptance_teacher', defaults={'role': 'teacher'})
    course, _ = Classroom.objects.get_or_create(teacher=owner, name='验收合成班级')
    problem, _ = Problem.objects.get_or_create(slug='acceptance-add', defaults={
        'title': '求和练习', 'statement': '读入两个整数，输出它们的和。', 'owner': owner, 'published': True})
    for pos, (stdin, stdout) in enumerate((('2 5\n', '7\n'), ('-6 2\n', '-4\n'))):
        TestCase.objects.update_or_create(problem=problem, position=pos, defaults={
            'stdin': stdin, 'expected_stdout': stdout, 'is_public': pos == 0})
    assignment, _ = Assignment.objects.get_or_create(
        classroom=course, title='验收合成作业', defaults={'published': True})
    assignment.problems.add(problem)
    accounts = []
    for index in range(count):
        user, _ = User.objects.get_or_create(username=f'acceptance_{index:05}')
        Enrollment.objects.get_or_create(student=user, classroom=course)
        session = SessionStore()
        session.update({SESSION_KEY: str(user.pk), BACKEND_SESSION_KEY: 'django.contrib.auth.backends.ModelBackend',
                        HASH_SESSION_KEY: user.get_session_auth_hash()})
        session.create()
        accounts.append({'username': user.username, 'sessionid': session.session_key, 'csrf': get_random_string(32),
                         'problem_id': problem.id, 'assignment_id': assignment.id})
    return accounts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', required=True)
    parser.add_argument('--database', required=True, help='explicit name beginning tutor_acceptance_')
    parser.add_argument('--sessions', type=int, default=300)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    origin = local_origin(args.base_url)
    if not args.database.startswith('tutor_acceptance_') or args.sessions < 1 or args.out.exists():
        parser.error('A dedicated tutor_acceptance_* database, positive session count and new output path are required.')
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
    import django
    django.setup()
    from django.conf import settings
    db = settings.DATABASES['default']
    if db['ENGINE'] != 'django.db.backends.postgresql' or db['NAME'] != args.database:
        parser.error('The configured PostgreSQL database does not match the dedicated acceptance database.')
    from django.db import connection
    with connection.cursor() as cursor:
        cursor.execute('SELECT current_database()')
        if cursor.fetchone()[0] != args.database:
            parser.error('Connected database name differs from acceptance target.')
    with args.out.open('x', encoding='utf-8') as f:
        args.out.chmod(0o600)
        json.dump({'purpose': 'isolated-tutor-acceptance', 'origin': origin, 'accounts': make_accounts(args.sessions)}, f)
    print(f'Prepared {args.sessions} synthetic sessions.')


if __name__ == '__main__':
    main()
