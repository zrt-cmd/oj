import json
import os
import tempfile
from unittest.mock import patch
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase
from school.management.commands._mvp_problems import PROBLEMS
from school.models import Assignment, Classroom, Problem, User
from school.models import TestCase as JudgeCase


class SeedMvpTests(TestCase):
    def pack_file(self):
        """Synthetic test pack; the real pilot pack stays outside Git."""
        data = {'version': 1, 'problems': {
            spec['slug']: {
                'private_cases': [[f'{number}\n', f'{number}\n'] for number in range(1, 6)],
                'reference': 'print(0)\n',
                'wrong': 'print(1)\n',
            } for spec in PROBLEMS}}
        handle = tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf-8')
        json.dump(data, handle, ensure_ascii=False)
        handle.close()
        self.addCleanup(lambda: os.path.exists(handle.name) and os.unlink(handle.name))
        return handle.name

    def test_public_problem_module_has_no_restricted_material(self):
        for spec in PROBLEMS:
            self.assertNotIn('private_cases', spec)
            self.assertNotIn('reference', spec)
            self.assertNotIn('wrong', spec)
            self.assertEqual(len(spec['public_cases']), 2)

    def test_seed_creates_ten_verified_shape_problems_and_pilot_accounts(self):
        pack = self.pack_file()
        with patch.dict(os.environ, {'MVP_PASSWORD': 'Pilot-pass-123'}, clear=False):
            call_command('seed_mvp', pack=pack, verbosity=0)
        self.assertEqual(User.objects.filter(role='teacher').count(), 2)
        self.assertEqual(User.objects.filter(role='student').count(), 30)
        self.assertEqual(Classroom.objects.count(), 2)
        self.assertEqual(Problem.objects.count(), 10)
        self.assertEqual(Assignment.objects.count(), 4)
        for problem in Problem.objects.all():
            self.assertTrue(problem.published)
            self.assertEqual(problem.cases.filter(is_public=True).count(), 2)
            self.assertEqual(problem.cases.filter(is_public=False).count(), 5)
            self.assertTrue(problem.input_description)
            self.assertTrue(problem.output_description)
            self.assertTrue(problem.constraints)
            self.assertTrue(problem.source)
            self.assertGreaterEqual(problem.tags.count(), 1)
        for assignment in Assignment.objects.all():
            self.assertGreaterEqual(assignment.problems.count(), 2)
            self.assertTrue(assignment.published)
        self.assertEqual(JudgeCase.objects.count(), 70)

        with patch.dict(os.environ, {'MVP_PASSWORD': 'Pilot-pass-123'}, clear=False):
            call_command('seed_mvp', pack=pack, verbosity=0)
        self.assertEqual(Problem.objects.count(), 10)
        self.assertEqual(Assignment.objects.count(), 4)
        self.assertEqual(JudgeCase.objects.count(), 70)

    def test_seed_refuses_missing_password_and_pack(self):
        with patch.dict(os.environ, {'MVP_PASSWORD': ''}, clear=False):
            with self.assertRaises(CommandError):
                call_command('seed_mvp', pack=self.pack_file(), verbosity=0)
        with patch.dict(os.environ, {'MVP_PASSWORD': 'Pilot-pass-123'}, clear=False):
            with self.assertRaises(CommandError):
                call_command('seed_mvp', verbosity=0)
        self.assertEqual(Problem.objects.count(), 0)
