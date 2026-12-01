"""Start a disposable actual Django service for a zero-cost acceptance workload."""
import os
import secrets
import socketserver
import sys
import tempfile
import threading
from pathlib import Path
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

from acceptance_load import arguments, run, validate


class ThreadedServer(socketserver.ThreadingMixIn, WSGIServer):
    daemon_threads = True
    request_queue_size = 128


class SilentHandler(WSGIRequestHandler):
    def log_message(self, *args):
        pass


def fixture(directory, count):
    # Set these before loading Django or the repository .env. No access to a live DB/broker/provider.
    database = directory / 'acceptance.sqlite3'
    module = directory / 'tutor_smoke_settings.py'
    module.write_text(
        'from config.test_settings import *\n'
        f"DATABASES = {{'default': {{'ENGINE':'django.db.backends.sqlite3','NAME':{str(database)!r}}}}}\n"
        "ALLOWED_HOSTS = ['127.0.0.1']\n"
        "CACHES = {'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'}}\n"
        "AI_PROVIDER = 'disabled'\nAI_API_KEY = ''\nCELERY_BROKER_URL = 'memory://'\n", encoding='utf-8')
    os.environ.update(DJANGO_SETTINGS_MODULE=module.stem, DJANGO_SECRET_KEY=secrets.token_urlsafe(40),
                      AI_PROVIDER='disabled', AI_API_KEY='', REDIS_URL='redis://127.0.0.1:1/0')
    sys.path[:0] = [str(directory), str(Path(__file__).resolve().parents[1] / 'backend')]
    import django
    django.setup()
    from django.conf import settings
    from django.core.management import call_command
    from acceptance_sessions import make_accounts

    if Path(settings.DATABASES['default']['NAME']) != database or database.exists():
        raise RuntimeError('A fresh temporary database is required.')
    call_command('migrate', verbosity=0, interactive=False)
    return make_accounts(count)


def main():
    parser = arguments()
    args = parser.parse_args()
    args.environment = 'temporary-django-sqlite-no-provider'
    validate(args)
    if args.paid_every or args.judge_every or args.queue_probe_every:
        parser.error('The disposable fixture has no external model or judge workers.')
    with tempfile.TemporaryDirectory(prefix='zhihuan-tutor-') as path:
        accounts = fixture(Path(path), args.sessions)
        from django.core.handlers.wsgi import WSGIHandler
        from django.db import connections
        with make_server('127.0.0.1', 0, WSGIHandler(), server_class=ThreadedServer, handler_class=SilentHandler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                return run(args, accounts, f'http://127.0.0.1:{server.server_port}')
            finally:
                server.shutdown()
                thread.join()
                connections.close_all()


if __name__ == '__main__':
    sys.exit(main())
