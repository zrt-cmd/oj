#!/usr/bin/env python3
"""Standalone lightweight Problem Review Platform (zero-dependency HTTP + SQLite).

Runs independently on http://127.0.0.1:8787 without touching the main OJ database.
Loads local problem packs, flags duplicates/risks, lets reviewers edit/approve/reject
rapidly, and exports approved problems in the exact GZIST OJ bulk-import JSON/ZIP format.
"""
import argparse
import io
import json
import re
import sqlite3
import sys
import zipfile
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

BASE_DIR = Path(__file__).resolve().parent
REPO_DIR = BASE_DIR.parent.parent
DEFAULT_DB = BASE_DIR / 'review.db'
STATIC_INDEX = BASE_DIR / 'index.html'
IMAGES_DIR = REPO_DIR / 'problem_packs' / 'fps_chinese' / 'images'
MIME_TYPES = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
              '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml'}

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS review_problems (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    difficulty TEXT NOT NULL DEFAULT 'medium',
    tags TEXT NOT NULL DEFAULT '[]',
    statement TEXT NOT NULL,
    input_description TEXT NOT NULL DEFAULT '',
    output_description TEXT NOT NULL DEFAULT '',
    constraints TEXT NOT NULL DEFAULT '',
    starter TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '',
    source_tag TEXT NOT NULL DEFAULT '',
    judge_mode TEXT NOT NULL DEFAULT 'exact',
    float_tolerance REAL NOT NULL DEFAULT 1e-6,
    checker_code TEXT NOT NULL DEFAULT '',
    checker_language TEXT NOT NULL DEFAULT 'python',
    fail_fast INTEGER NOT NULL DEFAULT 0,
    time_limit_ms INTEGER NOT NULL DEFAULT 2000,
    memory_limit_mb INTEGER NOT NULL DEFAULT 256,
    public_cases TEXT NOT NULL DEFAULT '[]',
    private_cases TEXT NOT NULL DEFAULT '[]',
    cases_raw TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'pending',
    risk_flags TEXT NOT NULL DEFAULT '[]',
    note TEXT NOT NULL DEFAULT '',
    reviewer TEXT NOT NULL DEFAULT '',
    reviewed_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_rp_status ON review_problems(status);
CREATE INDEX IF NOT EXISTS idx_rp_diff ON review_problems(difficulty);
CREATE TABLE IF NOT EXISTS review_translations (
    problem_id INTEGER PRIMARY KEY REFERENCES review_problems(id),
    batch TEXT NOT NULL,
    original_title TEXT NOT NULL,
    original_statement TEXT NOT NULL,
    source_url TEXT NOT NULL,
    solved_count INTEGER NOT NULL,
    popularity_rank INTEGER NOT NULL,
    UNIQUE(batch, popularity_rank)
);
"""

IMG_RE = re.compile(r'(!\[.*?\]\(.*?\)|<img\b|https?://\S+\.(?:png|jpg|jpeg|gif|svg))', re.I)
CN_RE = re.compile(r'[\u4e00-\u9fff]')


def classify_source(source: str, slug: str = '') -> str:
    s = source or ''
    sl = (slug or '').lower()
    if '广州理工' in s or sl.startswith(('cn-', 'gz-')):
        return '自创 · 广州理工OJ'
    if s.startswith('33OJ · '):
        return '开源社区 · 33OJ'
    if 'CSP' in s or 'csp' in sl:
        return '赛事真题 · CSP-J/S'
    if s.startswith('CCF · '):
        return '赛事真题 · CCF'
    if s.startswith('TWPCA · '):
        return '赛事真题 · TWPCA'
    if s.startswith('清华大学学生算法协会 · '):
        return '赛事真题 · THUPC'
    if s.startswith('OIBench '):
        return '开放数据集 · OIBench'
    if s.startswith('LLaMAX BenchMAX'):
        return '开放数据集 · BenchMAX'
    if 'loj' in s.lower() or 'libreoj' in s.lower():
        return '开源社区 · LibreOJ'
    if '一本通' in s or 'fps-bas-' in s.lower() or 'fps-my-' in s.lower() or sl.startswith(('fps-bas', 'fps-my')):
        return '教材基础 · 一本通/HUSTOJ'
    if 'CODEFORCES' in s or 'codeforce' in s.lower():
        return '竞赛平台 · Codeforces'
    if 'ATCODER' in s:
        return '竞赛平台 · AtCoder'
    if 'AIZU' in s:
        return '竞赛平台 · Aizu OJ'
    if 'HACKEREARTH' in s:
        return '竞赛平台 · HackerEarth'
    if 'CODECHEF' in s:
        return '竞赛平台 · CodeChef'
    if 'freeproblemset' in s.lower():
        return '开源社区 · HUSTOJ FPS'
    return '其他来源'


def get_conn(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute('PRAGMA journal_mode=WAL;')
    conn.executescript(SCHEMA_SQL)
    cols = {r['name'] for r in conn.execute('PRAGMA table_info(review_problems)')}
    if 'source_tag' not in cols:
        conn.execute("ALTER TABLE review_problems ADD COLUMN source_tag TEXT NOT NULL DEFAULT ''")
    conn.execute('CREATE INDEX IF NOT EXISTS idx_rp_source_tag ON review_problems(source_tag)')
    return conn


def backfill_source_tags(db_path: Path) -> int:
    conn = get_conn(db_path)
    rows = conn.execute("SELECT id, slug, source, source_tag FROM review_problems").fetchall()
    updated = 0
    with conn:
        for r in rows:
            tag = classify_source(r['source'], r['slug'])
            if r['source_tag'] != tag:
                conn.execute('UPDATE review_problems SET source_tag=? WHERE id=?', (tag, r['id']))
                updated += 1
    conn.close()
    return updated


def detect_risks(item: dict, seen_desc: set[str]) -> list[str]:
    flags = []
    stmt = item.get('statement') or ''
    if IMG_RE.search(stmt):
        flags.append('含图片链接')
    if not CN_RE.search(stmt):
        flags.append('英文题面')
    if len(stmt) > 6000:
        flags.append('题面较长')
    prefix = re.sub(r'\s+', ' ', stmt[:300]).strip().lower()
    if prefix and prefix in seen_desc:
        flags.append('疑似正文重复')
    elif prefix:
        seen_desc.add(prefix)
    priv = item.get('private_cases') or [c for c in (item.get('cases') or []) if not c.get('is_public')]
    if not priv:
        flags.append('无私有测试')
    return flags


def load_pack_into_db(db_path: Path, pack_paths: list[Path], *, update_existing: bool = False) -> dict:
    conn = get_conn(db_path)
    existing_slugs = {row['slug'] for row in conn.execute('SELECT slug FROM review_problems')}
    seen_desc = {
        re.sub(r'\s+', ' ', (row['statement'] or '')[:300]).strip().lower()
        for row in conn.execute('SELECT statement FROM review_problems')
    }
    inserted = updated = skipped = 0
    now = datetime.now().isoformat(timespec='seconds')

    with conn:
        for path in pack_paths:
            if not path.exists():
                continue
            rows = []
            if path.suffix.lower() == '.jsonl':
                with path.open('r', encoding='utf-8') as f:
                    for line in f:
                        if line.strip():
                            rows.append(json.loads(line))
            elif path.suffix.lower() == '.json':
                data = json.loads(path.read_text(encoding='utf-8'))
                rows = data['problems'] if isinstance(data, dict) and 'problems' in data else data
            for item in rows:
                slug = str(item.get('slug') or '').strip()
                if not slug:
                    skipped += 1
                    continue
                if slug in existing_slugs:
                    if update_existing:
                        stmt = str(item.get('statement') or '')
                        flags = []
                        if IMG_RE.search(stmt) and '/images/' not in stmt:
                            flags.append('含图片链接')
                        if not CN_RE.search(stmt):
                            flags.append('英文题面')
                        if len(stmt) > 6000:
                            flags.append('题面较长')
                        priv = item.get('private_cases') or []
                        if not priv:
                            flags.append('无私有测试')
                        conn.execute(
                            'UPDATE review_problems SET statement=?, input_description=?, output_description=?, risk_flags=?, updated_at=? WHERE slug=?',
                            (stmt, str(item.get('input_description') or ''), str(item.get('output_description') or ''),
                             json.dumps(flags, ensure_ascii=False), now, slug),
                        )
                        updated += 1
                    else:
                        skipped += 1
                    continue
                existing_slugs.add(slug)
                risks = detect_risks(item, seen_desc)
                pub = item.get('public_cases') or []
                priv = item.get('private_cases') or []
                cases_raw = item.get('cases') or []
                if cases_raw and not pub and not priv:
                    pub = [[c['stdin'], c['expected_stdout']] for c in cases_raw if c.get('is_public')]
                    priv = [[c['stdin'], c['expected_stdout']] for c in cases_raw if not c.get('is_public')]
                conn.execute(
                    """INSERT INTO review_problems (
                        slug, title, difficulty, tags, statement, input_description, output_description,
                        constraints, starter, source, source_tag, judge_mode, float_tolerance, checker_code,
                        checker_language, fail_fast, time_limit_ms, memory_limit_mb,
                        public_cases, private_cases, cases_raw, status, risk_flags, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)""",
                    (
                        slug,
                        str(item.get('title') or ''),
                        str(item.get('difficulty') or 'medium'),
                        json.dumps(item.get('tags') or [], ensure_ascii=False),
                        str(item.get('statement') or ''),
                        str(item.get('input_description') or ''),
                        str(item.get('output_description') or ''),
                        str(item.get('constraints') or ''),
                        str(item.get('starter') or ''),
                        str(item.get('source') or ''),
                        classify_source(str(item.get('source') or ''), slug),
                        str(item.get('judge_mode') or 'exact'),
                        float(item.get('float_tolerance') or 1e-6),
                        str(item.get('checker_code') or ''),
                        str(item.get('checker_language') or 'python'),
                        1 if item.get('fail_fast') else 0,
                        int(item.get('time_limit_ms') or 2000),
                        int(item.get('memory_limit_mb') or 256),
                        json.dumps(pub, ensure_ascii=False),
                        json.dumps(priv, ensure_ascii=False),
                        json.dumps(cases_raw, ensure_ascii=False),
                        json.dumps(risks, ensure_ascii=False),
                        now,
                    ),
                )
                inserted += 1
    total = conn.execute('SELECT COUNT(*) FROM review_problems').fetchone()[0]
    conn.close()
    return {'inserted': inserted, 'updated': updated, 'skipped': skipped, 'total': total}


def row_to_dict(row: sqlite3.Row, *, full: bool = False, conn=None) -> dict:
    d = {
        'id': row['id'],
        'slug': row['slug'],
        'title': row['title'],
        'difficulty': row['difficulty'],
        'tags': json.loads(row['tags']),
        'source': row['source'],
        'source_tag': row['source_tag'] or classify_source(row['source'], row['slug']),
        'judge_mode': row['judge_mode'],
        'status': row['status'],
        'risk_flags': json.loads(row['risk_flags']),
        'note': row['note'],
        'reviewer': row['reviewer'],
        'reviewed_at': row['reviewed_at'],
    }
    if full:
        if conn is not None:
            original = conn.execute(
                'SELECT * FROM review_translations WHERE problem_id=?', (row['id'],)
            ).fetchone()
            if original:
                d['translation'] = dict(original)
        d.update({
            'statement': row['statement'],
            'input_description': row['input_description'],
            'output_description': row['output_description'],
            'constraints': row['constraints'],
            'starter': row['starter'],
            'float_tolerance': row['float_tolerance'],
            'checker_code': row['checker_code'],
            'checker_language': row['checker_language'],
            'fail_fast': bool(row['fail_fast']),
            'time_limit_ms': row['time_limit_ms'],
            'memory_limit_mb': row['memory_limit_mb'],
            'public_cases': json.loads(row['public_cases']),
            'private_cases': json.loads(row['private_cases']),
            'cases_raw': json.loads(row['cases_raw']),
        })
    return d


def row_to_oj_export(row: sqlite3.Row) -> dict:
    item = {
        'slug': row['slug'],
        'title': row['title'],
        'difficulty': row['difficulty'],
        'tags': json.loads(row['tags']),
        'statement': row['statement'],
        'input_description': row['input_description'],
        'output_description': row['output_description'],
        'constraints': row['constraints'],
        'starter': row['starter'],
        'source': row['source'],
        'source_tag': row['source_tag'] or classify_source(row['source'], row['slug']),
        'judge_mode': row['judge_mode'],
        'float_tolerance': row['float_tolerance'],
        'fail_fast': bool(row['fail_fast']),
        'time_limit_ms': row['time_limit_ms'],
        'memory_limit_mb': row['memory_limit_mb'],
    }
    if row['judge_mode'] == 'spj':
        item['checker_code'] = row['checker_code']
        item['checker_language'] = row['checker_language']
    cases_raw = json.loads(row['cases_raw'])
    if cases_raw:
        item['cases'] = cases_raw
    else:
        item['public_cases'] = json.loads(row['public_cases'])
        item['private_cases'] = json.loads(row['private_cases'])
    return item


def make_handler(db_path: Path):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

        def _send_json(self, data, status=200):
            body = json.dumps(data, ensure_ascii=False).encode('utf-8')
            self.send_response(status)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self):
            length = int(self.headers.get('Content-Length', '0') or '0')
            raw = self.rfile.read(length) if length > 0 else b'{}'
            return json.loads(raw.decode('utf-8'))

        def do_GET(self):
            parsed = urlparse(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)

            if path in ('/', '/index.html'):
                body = STATIC_INDEX.read_bytes()
                self.send_response(200)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if path.startswith('/images/'):
                fname = Path(path).name
                img_file = IMAGES_DIR / fname
                if img_file.is_file():
                    body = img_file.read_bytes()
                    ctype = MIME_TYPES.get(img_file.suffix.lower(), 'application/octet-stream')
                    self.send_response(200)
                    self.send_header('Content-Type', ctype)
                    self.send_header('Content-Length', str(len(body)))
                    self.send_header('Cache-Control', 'public, max-age=3600')
                    self.end_headers()
                    self.wfile.write(body)
                    return
                self._send_json({'error': 'Image not found'}, 404)
                return

            conn = get_conn(db_path)
            try:
                if path == '/api/stats':
                    rows = conn.execute('SELECT status, COUNT(*) c FROM review_problems GROUP BY status').fetchall()
                    by_status = {r['status']: r['c'] for r in rows}
                    total = sum(by_status.values())
                    diffs = {r['difficulty']: r['c'] for r in conn.execute(
                        'SELECT difficulty, COUNT(*) c FROM review_problems GROUP BY difficulty').fetchall()}
                    en_count = conn.execute(
                        "SELECT COUNT(*) FROM review_problems WHERE risk_flags LIKE '%英文题面%'").fetchone()[0]
                    src_rows = conn.execute(
                        'SELECT source_tag, COUNT(*) c FROM review_problems GROUP BY source_tag ORDER BY c DESC'
                    ).fetchall()
                    self._send_json({
                        'total': total,
                        'pending': by_status.get('pending', 0),
                        'approved': by_status.get('approved', 0),
                        'rejected': by_status.get('rejected', 0),
                        'needs_edit': by_status.get('needs_edit', 0),
                        'zh': total - en_count,
                        'en': en_count,
                        'difficulty': diffs,
                        'source_tags': [{'tag': r['source_tag'] or '其他来源', 'count': r['c']} for r in src_rows],
                    })
                    return

                if path == '/api/problems':
                    where, params = [], []
                    batch = qs.get('batch', [''])[0]
                    table = 'review_problems'
                    order = 'id ASC'
                    if batch:
                        table += ' JOIN review_translations ON problem_id = review_problems.id'
                        where.append('batch = ?')
                        params.append(batch)
                        order = 'popularity_rank ASC'
                    status_f = qs.get('status', [''])[0]
                    if status_f:
                        where.append('status = ?'); params.append(status_f)
                    diff_f = qs.get('difficulty', [''])[0]
                    if diff_f:
                        where.append('difficulty = ?'); params.append(diff_f)
                    src_tag_f = qs.get('source_tag', [''])[0]
                    if src_tag_f:
                        where.append('source_tag = ?'); params.append(src_tag_f)
                    q = qs.get('q', [''])[0].strip()
                    if q:
                        where.append('(title LIKE ? OR slug LIKE ? OR tags LIKE ? OR source LIKE ?)')
                        like = f'%{q}%'
                        params.extend([like, like, like, like])
                    hide_dup = qs.get('hide_dup', ['0'])[0] == '1'
                    if hide_dup:
                        where.append("risk_flags NOT LIKE '%疑似正文重复%'")
                    lang = qs.get('lang', [''])[0]
                    if lang == 'zh' or qs.get('only_cn', ['0'])[0] == '1':
                        where.append("risk_flags NOT LIKE '%英文题面%'")
                    elif lang == 'en':
                        where.append("risk_flags LIKE '%英文题面%'")
                    no_img = qs.get('no_img', ['0'])[0] == '1'
                    if no_img:
                        where.append("risk_flags NOT LIKE '%含图片链接%'")
                    only_has_img = qs.get('only_has_img', ['0'])[0] == '1'
                    if only_has_img:
                        where.append("statement LIKE '%![题目配图](/images/%'")

                    page = max(1, int(qs.get('page', ['1'])[0] or '1'))
                    page_size = min(100, max(10, int(qs.get('page_size', ['30'])[0] or '30')))
                    clause = (' WHERE ' + ' AND '.join(where)) if where else ''
                    total = conn.execute(f'SELECT COUNT(*) FROM {table}{clause}', params).fetchone()[0]
                    rows = conn.execute(
                        f'SELECT review_problems.* FROM {table}{clause} ORDER BY {order} LIMIT ? OFFSET ?',
                        [*params, page_size, (page - 1) * page_size],
                    ).fetchall()
                    self._send_json({
                        'total': total, 'page': page, 'page_size': page_size,
                        'results': [row_to_dict(r, full=False) for r in rows],
                    })
                    return

                if path.startswith('/api/problems/'):
                    pid = int(path.split('/')[-1])
                    row = conn.execute('SELECT * FROM review_problems WHERE id = ?', (pid,)).fetchone()
                    if not row:
                        self._send_json({'error': '题目不存在'}, 404)
                        return
                    self._send_json(row_to_dict(row, full=True, conn=conn))
                    return

                if path == '/api/export':
                    fmt = qs.get('fmt', ['json'])[0]
                    rows = conn.execute("SELECT * FROM review_problems WHERE status = 'approved' ORDER BY id ASC").fetchall()
                    items = [row_to_oj_export(r) for r in rows]
                    if fmt == 'zip':
                        buf = io.BytesIO()
                        with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as zf:
                            for idx in range(0, max(1, len(items)), 300):
                                chunk = items[idx:idx + 300]
                                if not chunk and items:
                                    continue
                                name = f'approved_batch_{idx // 300 + 1:03d}.json'
                                zf.writestr(name, json.dumps({'problems': chunk}, ensure_ascii=False, indent=2))
                        payload = buf.getvalue()
                        self.send_response(200)
                        self.send_header('Content-Type', 'application/zip')
                        self.send_header('Content-Disposition', 'attachment; filename="oj-approved-batches.zip"')
                        self.send_header('Content-Length', str(len(payload)))
                        self.end_headers()
                        self.wfile.write(payload)
                        return
                    payload = json.dumps({'problems': items}, ensure_ascii=False, indent=2).encode('utf-8')
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json; charset=utf-8')
                    self.send_header('Content-Disposition', 'attachment; filename="oj-approved-problems.json"')
                    self.send_header('Content-Length', str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return

                self._send_json({'error': 'Not found'}, 404)
            finally:
                conn.close()

        def do_POST(self):
            parsed = urlparse(self.path)
            path = parsed.path
            data = self._read_json()
            conn = get_conn(db_path)
            try:
                if path.startswith('/api/problems/') and path.endswith('/review'):
                    pid = int(path.split('/')[-2])
                    now = datetime.now().isoformat(timespec='seconds')
                    row = conn.execute('SELECT * FROM review_problems WHERE id = ?', (pid,)).fetchone()
                    if not row:
                        self._send_json({'error': '题目不存在'}, 404)
                        return
                    status = data.get('status', row['status'])
                    if status not in ('pending', 'approved', 'rejected', 'needs_edit'):
                        self._send_json({'error': '无效审核状态'}, 400)
                        return
                    tags = data.get('tags')
                    tags_json = json.dumps(tags, ensure_ascii=False) if isinstance(tags, list) else row['tags']
                    pub = data.get('public_cases')
                    priv = data.get('private_cases')
                    pub_json = json.dumps(pub, ensure_ascii=False) if isinstance(pub, list) else row['public_cases']
                    priv_json = json.dumps(priv, ensure_ascii=False) if isinstance(priv, list) else row['private_cases']
                    new_stmt = data.get('statement', row['statement'])
                    flags = [f for f in json.loads(row['risk_flags']) if f != '英文题面']
                    if not CN_RE.search(new_stmt or ''):
                        flags.append('英文题面')
                    with conn:
                        conn.execute(
                            """UPDATE review_problems SET
                                title=?, difficulty=?, tags=?, statement=?, input_description=?,
                                output_description=?, constraints=?, starter=?, judge_mode=?,
                                time_limit_ms=?, memory_limit_mb=?, public_cases=?, private_cases=?,
                                status=?, risk_flags=?, note=?, reviewer=?, reviewed_at=?, updated_at=?
                            WHERE id=?""",
                            (
                                data.get('title', row['title']),
                                data.get('difficulty', row['difficulty']),
                                tags_json,
                                new_stmt,
                                data.get('input_description', row['input_description']),
                                data.get('output_description', row['output_description']),
                                data.get('constraints', row['constraints']),
                                data.get('starter', row['starter']),
                                data.get('judge_mode', row['judge_mode']),
                                int(data.get('time_limit_ms', row['time_limit_ms'])),
                                int(data.get('memory_limit_mb', row['memory_limit_mb'])),
                                pub_json,
                                priv_json,
                                status,
                                json.dumps(flags, ensure_ascii=False),
                                str(data.get('note', row['note']) or ''),
                                str(data.get('reviewer', row['reviewer']) or ''),
                                now if status != 'pending' else row['reviewed_at'],
                                now,
                                pid,
                            ),
                        )
                    updated = conn.execute('SELECT * FROM review_problems WHERE id = ?', (pid,)).fetchone()
                    self._send_json(row_to_dict(updated, full=True, conn=conn))
                    return

                if path == '/api/batch-reject-risks':
                    flag = str(data.get('flag') or '').strip()
                    reviewer = str(data.get('reviewer') or '系统机筛')
                    if not flag:
                        self._send_json({'error': '缺少风险标记'}, 400)
                        return
                    now = datetime.now().isoformat(timespec='seconds')
                    with conn:
                        cur = conn.execute(
                            "UPDATE review_problems SET status='rejected', note=?, reviewer=?, reviewed_at=?, updated_at=? "
                            "WHERE status='pending' AND risk_flags LIKE ?",
                            (f'批量机筛驳回：{flag}', reviewer, now, now, f'%{flag}%'),
                        )
                    self._send_json({'affected': cur.rowcount})
                    return

                self._send_json({'error': 'Not found'}, 404)
            finally:
                conn.close()

    return Handler


def main():
    parser = argparse.ArgumentParser(description='Standalone Problem Review Studio.')
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8787)
    parser.add_argument('--db', default=str(DEFAULT_DB))
    parser.add_argument('--load', nargs='*', help='Problem pack JSON/JSONL files to load into review DB.')
    parser.add_argument('--update', action='store_true', help='Update statement/io/flags of existing slugs.')
    parser.add_argument('--load-only', action='store_true', help='Only load packs and exit.')
    args = parser.parse_args()

    db_path = Path(args.db)
    if args.load:
        stats = load_pack_into_db(db_path, [Path(p) for p in args.load], update_existing=args.update)
        print(f"Loaded packs into {db_path}: inserted={stats['inserted']} updated={stats['updated']} skipped={stats['skipped']} total={stats['total']}")
    updated_tags = backfill_source_tags(db_path)
    if updated_tags:
        print(f'Backfilled source_tag for {updated_tags} problems.')
    if args.load_only:
        return

    server = ThreadingHTTPServer((args.host, args.port), make_handler(db_path))
    print(f'Problem Review Studio listening on http://{args.host}:{args.port}/ (DB: {db_path})', flush=True)
    server.serve_forever()


if __name__ == '__main__':
    main()
