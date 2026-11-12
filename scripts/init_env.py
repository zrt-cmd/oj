"""Generate local secrets once; never commit or print them."""
from pathlib import Path
import secrets

root = Path(__file__).resolve().parents[1]
target = root / '.env'
if target.exists():
    print('.env already exists; retained unchanged.')
else:
    content = (root / '.env.example').read_text(encoding='utf-8')
    for key in ('DJANGO_SECRET_KEY', 'POSTGRES_PASSWORD', 'DEMO_PASSWORD', 'MVP_PASSWORD', 'JUDGE_TOKEN'):
        content = content.replace(f'{key}=change-me', f'{key}={secrets.token_urlsafe(36)}')
    target.write_text(content, encoding='utf-8')
    print('Created ignored .env with random secrets. Read DEMO_PASSWORD / MVP_PASSWORD locally when signing in.')
