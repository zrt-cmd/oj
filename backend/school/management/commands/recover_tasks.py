from django.core.management.base import BaseCommand
from school.services import dispatch_pending_outbox, recover_expired_leases


class Command(BaseCommand):
    help = 'Dispatch pending transactional outbox jobs and mark expired-lease/stale jobs failed.'

    def add_arguments(self, parser):
        parser.add_argument('--minutes', type=int, default=15)
        parser.add_argument('--no-outbox', action='store_true', help='Skip pending outbox re-dispatch.')

    def handle(self, *args, **options):
        if not options['no_outbox']:
            stats = dispatch_pending_outbox()
            if stats['dispatched'] or stats['failed']:
                self.stdout.write(
                    f"Outbox dispatched={stats['dispatched']} failed={stats['failed']}."
                )
        total = recover_expired_leases(stale_minutes=options['minutes'])
        self.stdout.write(f'Marked {total} stale jobs failed.')
