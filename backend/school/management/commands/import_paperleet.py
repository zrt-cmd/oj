import json
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from school.models import Problem, User


class Command(BaseCommand):
    help = 'Import public PaperLeet statements/starters as local-learning metadata; no reference solutions or tests enter student API.'

    def add_arguments(self, parser):
        parser.add_argument('--owner', required=True)

    @transaction.atomic
    def handle(self, *args, **options):
        owner = User.objects.filter(username=options['owner'], role='teacher').first()
        if not owner:
            raise CommandError('Owner must be an existing teacher account.')
        path = settings.REPO_DIR / 'web/public/data/catalog.json'
        if not path.exists():
            raise CommandError('Run scripts/export_catalog.py first.')
        data = json.loads(path.read_text(encoding='utf-8'))
        count = 0
        for row in data['problems']:
            slug = 'paperleet-' + row['id'].replace('/', '-')
            Problem.objects.update_or_create(slug=slug, defaults={
                'title': row['title'], 'statement': row['readme'], 'starter': row['starter'],
                'kind': 'paperleet', 'upstream_id': row['id'], 'published': True, 'owner': owner,
            })
            count += 1
        self.stdout.write(self.style.SUCCESS(f'Imported {count} local-learning modules. Online grading is intentionally not enabled for this type.'))
