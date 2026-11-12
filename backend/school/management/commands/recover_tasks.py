from datetime import timedelta
from django.core.management.base import BaseCommand
from django.utils import timezone
from school.models import HintRequest, Run, Submission


class Command(BaseCommand):
    help = 'Mark stale queued/running jobs failed after worker/broker loss. Run only after checking worker health; never silently execute twice.'

    def add_arguments(self, parser):
        parser.add_argument('--minutes', type=int, default=15)

    def handle(self, *args, **options):
        cutoff = timezone.now() - timedelta(minutes=max(options['minutes'], 5))
        total = 0
        for model in (Submission, Run, HintRequest):
            total += model.objects.filter(status__in=['queued', 'running'], updated_at__lt=cutoff).update(
                status='failed', error='任务超时或工作进程中断，请重新提交。', updated_at=timezone.now())
        self.stdout.write(f'Marked {total} stale jobs failed.')
