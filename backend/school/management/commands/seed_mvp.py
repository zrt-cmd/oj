import os
from datetime import timedelta
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone
from school.models import Assignment, Classroom, Enrollment, Problem, Tag, TestCase, User
from ._mvp_problems import PROBLEMS
from ._pilot_pack import load_pilot_pack


class Command(BaseCommand):
    help = ('Create the 10-problem pilot pack, two teachers, 30 students and two classes. '
            'Password comes from MVP_PASSWORD; private tests/reference code come from --pack '
            'and are never committed.')

    def add_arguments(self, parser):
        parser.add_argument('--pack', required=False,
                            help='Path to the restricted pilot pack JSON (private tests/reference/wrong).')
        parser.add_argument('--reset-cases', action='store_true',
                            help='Replace all cases for the seeded problems. Submission snapshots are untouched.')

    @transaction.atomic
    def handle(self, *args, **options):
        password = os.getenv('MVP_PASSWORD', '')
        if len(password) < 12 or password.startswith('change-me'):
            raise CommandError('请在忽略提交的 .env 中设置至少 12 位的 MVP_PASSWORD。')
        pack = load_pilot_pack(options['pack'])

        teachers = []
        for name in ('teacher1', 'teacher2'):
            user, created = User.objects.get_or_create(
                username=name, defaults={'role': User.Role.TEACHER, 'first_name': name})
            if created:
                user.set_password(password)
                user.save(update_fields=['password'])
            elif user.role != User.Role.TEACHER:
                raise CommandError(f'{name} 已存在但不是教师账号，请先由管理员处理。')
            teachers.append(user)

        students = []
        for number in range(1, 31):
            name = f'student{number:02d}'
            user, created = User.objects.get_or_create(
                username=name, defaults={'role': User.Role.STUDENT, 'first_name': f'学生{number:02d}'})
            if created:
                user.set_password(password)
                user.save(update_fields=['password'])
            elif user.role != User.Role.STUDENT:
                raise CommandError(f'{name} 已存在但不是学生账号，请先由管理员处理。')
            students.append(user)

        class_groups = [
            ('程序设计试点 1 班', teachers[0], students[:15]),
            ('程序设计试点 2 班', teachers[1], students[15:]),
        ]
        classrooms = []
        for name, teacher, members in class_groups:
            classroom, _ = Classroom.objects.get_or_create(name=name, teacher=teacher)
            for student in members:
                Enrollment.objects.get_or_create(classroom=classroom, student=student)
            classrooms.append(classroom)

        problems = []
        for index, spec in enumerate(PROBLEMS):
            owner = teachers[0] if index < 5 else teachers[1]
            problem, _ = Problem.objects.update_or_create(
                slug=spec['slug'], defaults={
                    'title': spec['title'], 'statement': spec['statement'],
                    'input_description': spec['input_description'],
                    'output_description': spec['output_description'],
                    'constraints': spec['constraints'], 'starter': spec['starter'],
                    'difficulty': spec['difficulty'], 'source': '广州理工 OJ 原创练习题',
                    'owner': owner,
                    'time_limit_ms': spec['time_limit_ms'], 'memory_limit_mb': spec['memory_limit_mb'],
                    'published': True,
                })
            tags = []
            for name in spec['tags']:
                tag, _ = Tag.objects.get_or_create(name__iexact=name, defaults={'name': name})
                tags.append(tag)
            problem.tags.set(tags)
            if options['reset_cases'] or not problem.cases.exists():
                problem.cases.all().delete()
                position = 0
                for stdin, expected in spec['public_cases']:
                    TestCase.objects.create(problem=problem, stdin=stdin, expected_stdout=expected,
                                            position=position, is_public=True)
                    position += 1
                for stdin, expected in pack[spec['slug']]['private_cases']:
                    TestCase.objects.create(problem=problem, stdin=stdin, expected_stdout=expected,
                                            position=position, is_public=False)
                    position += 1
            problems.append(problem)

        assignments = []
        for classroom in classrooms:
            for title, indexes, days in [
                ('基础输入输出与循环', [0, 1, 2, 3, 4], 14),
                ('字符串、数论与动态规划', [5, 6, 7, 8, 9], 28),
            ]:
                assignment, created = Assignment.objects.get_or_create(
                    classroom=classroom, title=title,
                    defaults={'published': True,
                              'due_at': timezone.now() + timedelta(days=days)})
                if created:
                    assignments.append(assignment)
                assignment.problems.set([problems[index] for index in indexes])

        self.stdout.write(self.style.SUCCESS(
            f'Created/retained {len(teachers)} teachers, {len(students)} students, '
            f'{len(classrooms)} classes, {len(problems)} problems and '
            f'{len(assignments)} new assignments. Existing passwords were not changed.'))
