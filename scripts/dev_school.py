"""Cross-platform foreground supervisor for Django + Vite. Workers run in Compose."""
import os
from pathlib import Path
import subprocess
import sys
import time
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]


def main():
    load_dotenv(ROOT / '.env')
    env = dict(os.environ, VITE_API_MODE='school', VITE_API_PROXY='http://127.0.0.1:8000')
    npm = 'npm.cmd' if os.name == 'nt' else 'npm'
    jobs = []
    try:
        jobs.append(subprocess.Popen([sys.executable, 'manage.py', 'runserver', '127.0.0.1:8000', '--noreload'], cwd=ROOT / 'backend', env=env))
        jobs.append(subprocess.Popen([npm, 'run', 'dev', '--', '--port', '5173', '--strictPort'], cwd=ROOT / 'web', env=env))
        print('School web: http://127.0.0.1:5173/school/ | Admin: http://127.0.0.1:8000/admin/', flush=True)
        while all(job.poll() is None for job in jobs):
            time.sleep(.5)
        return 1
    except KeyboardInterrupt:
        return 0
    finally:
        for job in jobs:
            if job.poll() is None:
                if os.name == 'nt':
                    subprocess.run(['taskkill', '/PID', str(job.pid), '/T', '/F'], capture_output=True)
                else:
                    job.terminate()
        for job in jobs:
            try:
                job.wait(timeout=5)
            except subprocess.TimeoutExpired:
                job.kill()


if __name__ == '__main__':
    raise SystemExit(main())
