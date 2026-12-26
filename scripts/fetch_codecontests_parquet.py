#!/usr/bin/env python3
"""Download ALL ~13,610 DeepMind CodeContests (Apache-2.0) problems locally via Parquet column-pruning.

Uses HTTP Range requests to read ONLY problem metadata & test columns (skipping the ~7 GB of
solutions/incorrect_solutions), with automatic full-shard fallback and per-shard checkpointing.
"""
import argparse
import io
import json
import re
import sys
import tempfile
import time
from pathlib import Path
import httpx
import pyarrow.parquet as pq

PARQUET_API = 'https://datasets-server.huggingface.co/parquet?dataset=deepmind/code_contests'
NEEDED_COLS = [
    'name', 'description', 'public_tests', 'private_tests', 'generated_tests',
    'source', 'difficulty', 'cf_rating', 'cf_tags',
    'time_limit', 'memory_limit_bytes', 'input_file', 'output_file',
]
MAX_CASE_BYTES = 60 * 1024
MAX_PUBLIC_CASES = 4
MAX_PRIVATE_CASES = 8

TAG_MAP = {
    'math': '数学', 'dp': '动态规划', 'greedy': '贪心', 'implementation': '模拟',
    'constructive algorithms': '构造', 'data structures': '数据结构', 'strings': '字符串',
    'graphs': '图论', 'trees': '树', 'binary search': '二分查找', 'sortings': '排序',
    'number theory': '数论', 'combinatorics': '组合数学', 'two pointers': '双指针',
    'brute force': '枚举', 'dfs and similar': 'DFS', 'shortest paths': '最短路',
    'bitmasks': '位运算', 'dsu': '并查集', 'divide and conquer': '分治',
    'geometry': '计算几何', 'games': '博弈', 'hashing': '哈希', 'probabilities': '概率',
}

SOURCE_NAMES = {
    0: 'UNKNOWN', 1: 'CODECHEF', 2: 'CODEFORCES', 3: 'HACKEREARTH', 4: 'CODEJAM', 5: 'ATCODER', 6: 'AIZU',
}


class HttpRangeFile(io.RawIOBase):
    """Seekable file-like object over HTTP Range requests so PyArrow reads only needed columns."""

    def __init__(self, client: httpx.Client, url: str):
        self.client = client
        head = client.head(url, follow_redirects=True)
        head.raise_for_status()
        self.url = str(head.url)
        self.size = int(head.headers['Content-Length'])
        self.pos = 0
        self.bytes_fetched = 0

    def readable(self):
        return True

    def seekable(self):
        return True

    def seek(self, offset, whence=io.SEEK_SET):
        if whence == io.SEEK_SET:
            self.pos = offset
        elif whence == io.SEEK_CUR:
            self.pos += offset
        elif whence == io.SEEK_END:
            self.pos = self.size + offset
        self.pos = max(0, min(self.size, self.pos))
        return self.pos

    def tell(self):
        return self.pos

    def read(self, size=-1):
        if self.pos >= self.size:
            return b''
        if size is None or size < 0:
            end = self.size - 1
        else:
            end = min(self.size - 1, self.pos + size - 1)
        if end < self.pos:
            return b''
        for attempt in range(5):
            try:
                resp = self.client.get(
                    self.url, headers={'Range': f'bytes={self.pos}-{end}'}, follow_redirects=True,
                )
                if resp.status_code in (200, 206):
                    data = resp.content
                    self.pos += len(data)
                    self.bytes_fetched += len(data)
                    return data
            except httpx.HTTPError:
                pass
            time.sleep(min(15, 2 ** attempt))
        raise RuntimeError(f'Range read failed at {self.pos}-{end} for {self.url}')

    def readinto(self, b):
        data = self.read(len(b))
        n = len(data)
        b[:n] = data
        return n


def slugify(name: str, fallback_idx: int) -> str:
    clean = re.sub(r'[^A-Za-z0-9]+', '-', name.lower()).strip('-')
    clean = clean[:80] or f'item-{fallback_idx}'
    return f'cc-{clean}'


def map_difficulty(row: dict) -> str:
    rating = row.get('cf_rating') or 0
    if rating:
        if rating <= 1200:
            return 'easy'
        if rating <= 1800:
            return 'medium'
        return 'hard'
    diff = row.get('difficulty') or 0
    if diff <= 2:
        return 'easy'
    if diff <= 5:
        return 'medium'
    return 'hard'


def extract_pairs(block, cap: int) -> list[list[str]]:
    if not isinstance(block, dict):
        return []
    inputs = block.get('input') or []
    outputs = block.get('output') or []
    pairs = []
    for inp, out in zip(inputs, outputs):
        if not isinstance(inp, str) or not isinstance(out, str):
            continue
        if len(inp.encode('utf-8')) > MAX_CASE_BYTES or len(out.encode('utf-8')) > MAX_CASE_BYTES:
            continue
        if not out.strip():
            continue
        pairs.append([inp, out])
        if len(pairs) >= cap:
            break
    return pairs


def convert_for_oj(row: dict, idx: int) -> dict | None:
    if row.get('input_file') or row.get('output_file'):
        return None
    name = (row.get('name') or '').strip()
    desc = (row.get('description') or '').strip()
    if not name or not desc or len(desc) > 20000:
        return None
    low = desc.lower()
    if 'interactive problem' in low or 'special judge' in low or 'any valid' in low:
        return None

    pub = extract_pairs(row.get('public_tests'), MAX_PUBLIC_CASES)
    priv = extract_pairs(row.get('private_tests'), MAX_PRIVATE_CASES)
    if not priv:
        priv = extract_pairs(row.get('generated_tests'), MAX_PRIVATE_CASES)
    if not pub or not priv:
        return None

    tl = row.get('time_limit') or {}
    time_ms = int((tl.get('seconds') or 2) * 1000 + (tl.get('nanos') or 0) // 1_000_000)
    time_ms = max(500, min(10000, time_ms))
    mem_bytes = row.get('memory_limit_bytes') or (256 * 1024 * 1024)
    mem_mb = max(64, min(1024, int(mem_bytes // (1024 * 1024))))

    tags = []
    for t in (row.get('cf_tags') or []):
        mapped = TAG_MAP.get(str(t).lower(), str(t))
        if mapped and mapped not in tags:
            tags.append(mapped[:30])
        if len(tags) >= 6:
            break
    if not tags:
        tags = ['算法竞赛']

    src_label = SOURCE_NAMES.get(row.get('source') or 0, 'OPEN')
    return {
        'slug': slugify(name, idx),
        'title': name[:200],
        'difficulty': map_difficulty(row),
        'tags': tags,
        'statement': desc,
        'input_description': '见题面 Input 说明（标准输入 stdin）。',
        'output_description': '见题面 Output 说明（标准输出 stdout）。',
        'constraints': f'时限 {time_ms} ms，内存 {mem_mb} MB（详见题面约束）。',
        'starter': 'import sys\n\ndef main():\n    data = sys.stdin.read().split()\n    # TODO: implement solution\n    pass\n\nif __name__ == "__main__":\n    main()\n',
        'source': f'DeepMind CodeContests (Apache-2.0 · {src_label}) · {name}'[:300],
        'judge_mode': 'exact',
        'time_limit_ms': time_ms,
        'memory_limit_mb': mem_mb,
        'fail_fast': False,
        'public_cases': pub,
        'private_cases': priv,
    }


def read_shard_table(client: httpx.Client, url: str):
    """Try HTTP Range column-pruned read first; fall back to temp file download if needed."""
    try:
        rf = HttpRangeFile(client, url)
        pf = pq.ParquetFile(rf)
        cols = [c for c in NEEDED_COLS if c in pf.schema_arrow.names]
        table = pf.read(columns=cols)
        return table, rf.bytes_fetched
    except Exception as exc:
        print(f'  Range read failed ({exc}), falling back to full shard download...', flush=True)
        with tempfile.NamedTemporaryFile(suffix='.parquet') as tmp:
            with client.stream('GET', url, follow_redirects=True) as resp:
                resp.raise_for_status()
                total = 0
                for chunk in resp.iter_bytes(1024 * 1024):
                    tmp.write(chunk)
                    total += len(chunk)
            tmp.flush()
            pf = pq.ParquetFile(tmp.name)
            cols = [c for c in NEEDED_COLS if c in pf.schema_arrow.names]
            return pf.read(columns=cols), total


def main():
    parser = argparse.ArgumentParser(description='Download all ~13,610 CodeContests problems locally.')
    parser.add_argument('--out-dir', default='problem_packs/codecontests_full')
    parser.add_argument('--chunk-size', type=int, default=300)
    args = parser.parse_args()

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    chunks_dir = out_dir / 'chunks'
    chunks_dir.mkdir(parents=True, exist_ok=True)
    all_path = out_dir / 'all_problems.jsonl'
    oj_path = out_dir / 'oj_ready.jsonl'
    ckpt_path = out_dir / 'checkpoint.json'

    ckpt = json.loads(ckpt_path.read_text(encoding='utf-8')) if ckpt_path.exists() else {
        'done_urls': [], 'total_all': 0, 'total_oj': 0,
        'difficulty': {'easy': 0, 'medium': 0, 'hard': 0},
        'sources': {}, 'chunk_idx': 0,
    }
    done_urls = set(ckpt['done_urls'])

    # Rebuild seen slugs/titles from existing oj_ready.jsonl if resuming
    seen_slugs = set()
    seen_titles = set()
    if oj_path.exists() and done_urls:
        with oj_path.open('r', encoding='utf-8') as f:
            for line in f:
                if line.strip():
                    item = json.loads(line)
                    seen_slugs.add(item['slug'])
                    seen_titles.add(item['title'].casefold())

    with httpx.Client(timeout=60) as client:
        shards = client.get(PARQUET_API).json()['parquet_files']
        print(f'Found {len(shards)} parquet shards. Already done: {len(done_urls)}.', flush=True)

        chunk_buf = []

        def flush_chunk():
            if not chunk_buf:
                return
            ckpt['chunk_idx'] += 1
            p = chunks_dir / f'batch_{ckpt["chunk_idx"]:03d}.json'
            p.write_text(json.dumps({'problems': chunk_buf}, ensure_ascii=False), encoding='utf-8')
            chunk_buf.clear()

        with all_path.open('a', encoding='utf-8') as f_all, oj_path.open('a', encoding='utf-8') as f_oj:
            for idx, shard in enumerate(shards, 1):
                url = shard['url']
                if url in done_urls:
                    continue
                t0 = time.monotonic()
                table, fetched = read_shard_table(client, url)
                rows = table.to_pylist()
                shard_oj = 0
                for row in rows:
                    ckpt['total_all'] += 1
                    src_name = SOURCE_NAMES.get(row.get('source') or 0, 'UNKNOWN')
                    ckpt['sources'][src_name] = ckpt['sources'].get(src_name, 0) + 1
                    # Compact raw record (keeps all metadata + capped tests, omits giant solutions)
                    raw_rec = {
                        'split': shard['split'],
                        'name': row.get('name') or '',
                        'source': src_name,
                        'difficulty': row.get('difficulty'),
                        'cf_rating': row.get('cf_rating'),
                        'cf_tags': row.get('cf_tags') or [],
                        'description': row.get('description') or '',
                        'public_tests': extract_pairs(row.get('public_tests'), 6),
                        'private_tests': extract_pairs(row.get('private_tests'), 10) or extract_pairs(row.get('generated_tests'), 10),
                        'time_limit': row.get('time_limit'),
                        'memory_limit_bytes': row.get('memory_limit_bytes'),
                        'input_file': row.get('input_file') or '',
                        'output_file': row.get('output_file') or '',
                    }
                    f_all.write(json.dumps(raw_rec, ensure_ascii=False) + '\n')

                    oj_item = convert_for_oj(row, ckpt['total_all'])
                    if oj_item:
                        norm_title = oj_item['title'].casefold()
                        if oj_item['slug'] not in seen_slugs and norm_title not in seen_titles:
                            seen_slugs.add(oj_item['slug'])
                            seen_titles.add(norm_title)
                            f_oj.write(json.dumps(oj_item, ensure_ascii=False) + '\n')
                            chunk_buf.append(oj_item)
                            ckpt['total_oj'] += 1
                            ckpt['difficulty'][oj_item['difficulty']] += 1
                            shard_oj += 1
                            if len(chunk_buf) >= args.chunk_size:
                                flush_chunk()

                f_all.flush()
                f_oj.flush()
                done_urls.add(url)
                ckpt['done_urls'] = list(done_urls)
                ckpt_path.write_text(json.dumps(ckpt, ensure_ascii=False, indent=2), encoding='utf-8')
                dt = time.monotonic() - t0
                print(
                    f'[{idx}/{len(shards)}] {shard["split"]} +{len(rows)} all (total={ckpt["total_all"]}) '
                    f'+{shard_oj} oj (total={ckpt["total_oj"]}) | fetched={fetched/1e6:.1f}MB in {dt:.1f}s',
                    flush=True,
                )

        flush_chunk()
        ckpt_path.write_text(json.dumps(ckpt, ensure_ascii=False, indent=2), encoding='utf-8')

    summary = {
        'total_all_problems': ckpt['total_all'],
        'total_oj_ready': ckpt['total_oj'],
        'oj_difficulty': ckpt['difficulty'],
        'sources': ckpt['sources'],
        'all_jsonl': str(all_path),
        'oj_jsonl': str(oj_path),
        'chunks_dir': str(chunks_dir),
        'chunk_files': ckpt['chunk_idx'],
    }
    (out_dir / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print('\nALL DONE:', json.dumps(summary, ensure_ascii=False))


if __name__ == '__main__':
    main()
