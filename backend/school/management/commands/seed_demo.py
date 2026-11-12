import os
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from school.models import Assignment, Classroom, Enrollment, Problem, TestCase, User


class Command(BaseCommand):
    help = 'Create development-only admin / teacher / student and one real stdio exercise. Password comes from DEMO_PASSWORD.'

    @transaction.atomic
    def handle(self, *args, **options):
        if not settings.DEBUG:
            raise CommandError('Demo seed is only allowed with DJANGO_DEBUG=1.')
        password = os.getenv('DEMO_PASSWORD', '')
        if len(password) < 12 or password.startswith('change-me'):
            raise CommandError('Set a random DEMO_PASSWORD of at least 12 characters in the ignored .env file.')
        accounts = {}
        for name, role in [('admin', 'teacher'), ('teacher', 'teacher'), ('student', 'student')]:
            user, created = User.objects.get_or_create(username=name, defaults={
                'role': role, 'is_staff': name == 'admin', 'is_superuser': name == 'admin',
            })
            if created:
                user.set_password(password)
                user.save()
            accounts[name] = user
        classroom, _ = Classroom.objects.get_or_create(name='程序设计试点班', teacher=accounts['teacher'])
        Enrollment.objects.get_or_create(classroom=classroom, student=accounts['student'])
        problem, created = Problem.objects.get_or_create(slug='intro-a-plus-b', defaults={
            'title': 'A + B：读取并输出', 'owner': accounts['teacher'], 'published': True,
            'difficulty': 'easy', 'source': '项目内置示例',
            'statement': '从标准输入读取两个整数 a、b，输出它们的和。',
            'input_description': '一行，两个整数 a、b，以空格分隔。',
            'output_description': '一行，一个整数，表示 a + b。',
            'constraints': '-10^9 ≤ a, b ≤ 10^9',
            'starter': 'a, b = map(int, input().split())\n# 输出 a 与 b 的和\n',
        })
        if created:
            for position, (stdin, expected) in enumerate([('1 2\n', '3\n'), ('-3 7\n', '4\n'), ('0 0\n', '0\n')]):
                TestCase.objects.create(problem=problem, stdin=stdin, expected_stdout=expected,
                                        position=position, is_public=position < 2)
        assignment, _ = Assignment.objects.get_or_create(classroom=classroom, title='第一次实验：输入与输出', defaults={'published': True})
        assignment.problems.add(problem)
        self.stdout.write(self.style.SUCCESS('Created/retained demo accounts: admin, teacher, student. Password is read from .env; existing passwords are not changed.'))
