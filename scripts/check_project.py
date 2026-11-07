"""Run the reproducible project checks without touching a real database."""
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
env = dict(os.environ, DJANGO_SETTINGS_MODULE='config.test_settings', OJ_TESTING='1', DJANGO_DEBUG='1', DB_ENGINE='sqlite')
npm = 'npm.cmd' if os.name == 'nt' else 'npm'
commands = [
    ([sys.executable, 'manage.py', 'check'], ROOT / 'backend', env),
    ([sys.executable, 'manage.py', 'makemigrations', '--check', '--dry-run'], ROOT / 'backend', env),
    ([sys.executable, 'manage.py', 'test', 'school.tests', '--noinput'], ROOT / 'backend', env),
    ([npm, 'run', 'check'], ROOT / 'web', dict(os.environ, VITE_API_MODE='offline')),
    ([npm, 'run', 'build'], ROOT / 'web', dict(os.environ, VITE_API_MODE='school')),
]
for command, cwd, command_env in commands:
    print(f'Checking: {" ".join(command)}', flush=True)
    subprocess.run(command, cwd=cwd, env=command_env, check=True)
print('Project checks passed. Live PostgreSQL/Redis/sandbox deployment needs a separate Compose E2E run.')
