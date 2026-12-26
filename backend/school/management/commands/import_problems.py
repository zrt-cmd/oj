"""Batch validator, deduplicator and importer for the 300-problem bank (JSON/JSONL/CSV/XLSX)."""
from pathlib import Path
from django.core.management.base import BaseCommand, CommandError
from school.models import User
from school.problem_import import ImportFormatError, load_rows_from_bytes, run_problem_import


class Command(BaseCommand):
    help = 'Validate, deduplicate and batch-import problems from JSON, JSONL, CSV or XLSX.'

    def add_arguments(self, parser):
        parser.add_argument('file', help='Path to .json, .jsonl, .csv or .xlsx problem pack.')
        parser.add_argument('--owner', required=True, help='Teacher or superuser username.')
        parser.add_argument('--dry-run', action='store_true', help='Validate and deduplicate without writing DB.')
        parser.add_argument('--update', action='store_true', help='Update existing problems with matching slug.')
        parser.add_argument('--publish', action='store_true', help='Publish imported problems that have private cases.')

    def handle(self, *args, **options):
        owner = User.objects.filter(username=options['owner']).first()
        if not owner or (owner.role != User.Role.TEACHER and not owner.is_superuser):
            raise CommandError('owner 必须是已存在的教师或管理员账号。')
        path = Path(options['file'])
        if not path.exists():
            raise CommandError(f'文件不存在: {path}')
        try:
            rows = load_rows_from_bytes(path.read_bytes(), filename=path.name)
            res = run_problem_import(
                rows, owner=owner, dry_run=options['dry_run'],
                update=options['update'], publish=options['publish'],
            )
        except ImportFormatError as exc:
            raise CommandError(str(exc)) from exc

        mode = 'DRY-RUN' if res['dry_run'] else 'IMPORTED'
        self.stdout.write(
            f"[{mode}] total={res['total']} valid={res['valid_count']} "
            f"duplicates={res['duplicate_count']} errors={res['error_count']} "
            f"created={res['created']} updated={res['updated']} published={res['published']}"
        )
        for item in res['items']:
            if item['action'] == 'duplicate':
                self.stdout.write(f"  DUP: {item['slug']} ({item['reason']})")
            elif item['action'] == 'error':
                self.stderr.write(f"  ERR: #{item['index']} {item['slug']} ({item['reason']})")
