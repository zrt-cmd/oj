#!/usr/bin/env python3
"""Fetch open-licensed stdio problems from DeepMind CodeContests (Apache-2.0) on Hugging Face
and save locally as streaming JSONL + 300-problem JSON batches (ready for OJ bulk import).
"""
import argparse
import asyncio
import json
import re
import sys
from pathlib import Path
import httpx

API_URL = 'https://datasets-server.huggingface.co/rows'
SIZE_URL = 'https://datasets-server.huggingface.co/size'
MAX_CASE_BYTES = 60 * 1024
MAX_PRIVATE_CASES = 8
MAX_PUBLIC_CASES = 4
BATCH_LEN = 100

TAG_MAP = {
    'math': '数学', 'dp': '动态规划', 'greedy': '贪心', 'implementation': '模拟',
    'constructive algorithms': '构造', 'data structures': '数据结构', 'strings': '字符串',
    'graphs': '图论', 'trees': '树', 'binary search': '二分查找', 'sortings': '排序',
    'number theory': '数论', 'combinatorics': '组合数学', 'two pointers': '双指针',
    'brute force': '枚举', 'dfs and similar': 'DFS', 'shortest paths': '最短路',
    'bitmasks': '位运算', 'dsu': '并查集', 'divide and conquer': '分治',
    'geometry': '计算几何', 'games': '博弈', 'hashing': '哈希', 'probabilities': '概率',
}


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


def extract_pairs(block: dict | None, cap: int) -> list[list[str]]:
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


def convert_row(row: dict, idx: int) -> dict | None:
    if row.get('input_file') or row.get('output_file'):
        return None
    name = (row.get('name') or '').strip()
    desc = (row.get('description') or '').strip()
    if not name or not desc or len(desc) > 20000:
        return None
    low_desc = desc.lower()
    if 'interactive problem' in low_desc or 'special judge' in low_desc or 'any valid' in low_desc:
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

    raw_tags = row.get('cf_tags') or []
    tags = []
    for t in raw_tags:
        mapped = TAG_MAP.get(str(t).lower(), str(t))
        if mapped and mapped not in tags:
            tags.append(mapped[:30])
        if len(tags) >= 6:
            break
    if not tags:
        tags = ['算法竞赛']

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
        'source': f'DeepMind CodeContests (Apache-2.0) · {name}'[:300],
        'judge_mode': 'exact',
        'time_limit_ms': time_ms,
        'memory_limit_mb': mem_mb,
        'fail_fast': False,
        'public_cases': pub,
        'private_cases': priv,
    }


async def fetch_page(client: httpx.AsyncClient, sem: asyncio.Semaphore, split: str, offset: int, length: int):
    params = {
        'dataset': 'deepmind/code_contests',
        'config': 'default',
        'split': split,
        'offset': offset,
        'length': length,
    }
    for attempt in range(6):
        async with sem:
            try:
                resp = await client.get(API_URL, params=params)
                if resp.status_code == 429 or resp.status_code >= 500:
                    wait = min(30, 2 ** attempt)
                    await asyncio.sleep(wait)
                    continue
                resp.raise_for_status()
                return resp.json().get('rows') or []
            except (httpx.HTTPError, ValueError):
                await asyncio.sleep(min(30, 2 ** attempt))
    return []


async def run_fetch(splits: list[str], limit: int, out_dir: Path, concurrency: int, chunk_size: int):
    out_dir.mkdir(parents=True, exist_ok=True)
    chunks_dir = out_dir / 'chunks'
    chunks_dir.mkdir(parents=True, exist_ok=True)
    jsonl_path = out_dir / 'codecontests_all.jsonl'

    async with httpx.AsyncClient(timeout=30) as client:
        size_resp = await client.get(SIZE_URL, params={'dataset': 'deepmind/code_contests'})
        size_resp.raise_for_status()
        split_sizes = {s['split']: s['num_rows'] for s in size_resp.json()['size']['splits']}

        tasks_spec = []
        for split in splits:
            total_rows = split_sizes.get(split, 0)
            for offset in range(0, total_rows, BATCH_LEN):
                tasks_spec.append((split, offset, min(BATCH_LEN, total_rows - offset)))

        sem = asyncio.Semaphore(concurrency)
        seen_slugs = set()
        seen_titles = set()
        counts = {'easy': 0, 'medium': 0, 'hard': 0}
        saved = 0
        chunk_buf = []
        chunk_idx = 0

        def flush_chunk():
            nonlocal chunk_idx, chunk_buf
            if not chunk_buf:
                return
            chunk_idx += 1
            p = chunks_dir / f'batch_{chunk_idx:03d}.json'
            p.write_text(json.dumps({'problems': chunk_buf}, ensure_ascii=False, indent=2), encoding='utf-8')
            chunk_buf = []

        with jsonl_path.open('w', encoding='utf-8') as fout:
            # Process in waves so progress streams steadily and we can stop early if limit reached.
            wave_size = concurrency * 3
            for i in range(0, len(tasks_spec), wave_size):
                if limit > 0 and saved >= limit:
                    break
                wave = tasks_spec[i:i + wave_size]
                results = await asyncio.gather(*(fetch_page(client, sem, sp, off, ln) for sp, off, ln in wave))
                for rows in results:
                    for item in rows:
                        if limit > 0 and saved >= limit:
                            break
                        converted = convert_row(item.get('row') or {}, saved + 1)
                        if not converted:
                            continue
                        norm_title = converted['title'].casefold()
                        if converted['slug'] in seen_slugs or norm_title in seen_titles:
                            continue
                        seen_slugs.add(converted['slug'])
                        seen_titles.add(norm_title)
                        fout.write(json.dumps(converted, ensure_ascii=False) + '\n')
                        chunk_buf.append(converted)
                        saved += 1
                        counts[converted['difficulty']] += 1
                        if len(chunk_buf) >= chunk_size:
                            flush_chunk()
                fout.flush()
                done_pages = min(len(tasks_spec), i + wave_size)
                print(f'Progress: {done_pages}/{len(tasks_spec)} pages | saved={saved} '
                      f'(easy={counts["easy"]}, medium={counts["medium"]}, hard={counts["hard"]})', flush=True)

        flush_chunk()

    summary = {
        'total_saved': saved,
        'difficulty': counts,
        'jsonl': str(jsonl_path),
        'chunks_dir': str(chunks_dir),
        'chunk_files': chunk_idx,
    }
    (out_dir / 'summary.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'\nDONE: saved {saved} problems into {out_dir} ({chunk_idx} chunks).')


def main():
    parser = argparse.ArgumentParser(description='Fetch all open-licensed CodeContests problems locally.')
    parser.add_argument('--splits', nargs='+', default=['valid', 'test', 'train'])
    parser.add_argument('--limit', type=int, default=0, help='0 = fetch all available clean stdio problems.')
    parser.add_argument('--out-dir', default='problem_packs/codecontests_all')
    parser.add_argument('--concurrency', type=int, default=4)
    parser.add_argument('--chunk-size', type=int, default=300)
    args = parser.parse_args()
    asyncio.run(run_fetch(args.splits, args.limit, Path(args.out_dir), args.concurrency, args.chunk_size))


if __name__ == '__main__':
    main()
