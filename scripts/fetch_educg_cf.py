#!/usr/bin/env python3
"""Stream-download fps-www.educg.net-codeforce-1-2833.xml.zip from zhblue/freeproblemset
and extract problems into GZIST OJ JSONL format.
"""
import io
import json
import sys
import tempfile
import zipfile
from pathlib import Path
import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_fps_chinese import parse_fps_xml

API_URL = 'https://api.github.com/repos/zhblue/freeproblemset/contents/fps-examples/fps-www.educg.net-codeforce-1-2833.xml.zip'
OUT_PATH = Path('problem_packs/fps_chinese/educg_cf.jsonl')


def main():
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    timeout = httpx.Timeout(connect=30.0, read=240.0, write=30.0, pool=30.0)
    with httpx.Client(timeout=timeout, follow_redirects=True) as client:
        with tempfile.NamedTemporaryFile(suffix='.zip') as tmp:
            print('Streaming fps-www.educg.net-codeforce-1-2833.xml.zip...', flush=True)
            with client.stream('GET', API_URL, headers={'Accept': 'application/vnd.github.raw'}) as resp:
                resp.raise_for_status()
                total = 0
                for chunk in resp.iter_bytes(512 * 1024):
                    tmp.write(chunk)
                    total += len(chunk)
            tmp.flush()
            print(f'Downloaded {total / 1e6:.2f} MB. Extracting XML...', flush=True)

            all_items = []
            seen = set()
            with zipfile.ZipFile(tmp.name) as zf:
                for member in zf.namelist():
                    if not member.lower().endswith('.xml'):
                        continue
                    blob = zf.read(member)
                    parsed = parse_fps_xml(blob, f'educg-codeforce:{member}')
                    for item in parsed:
                        if item['slug'] in seen:
                            continue
                        seen.add(item['slug'])
                        item['source'] = f'zhblue/freeproblemset (LGPL-3.0 · educg.net Codeforces 中文)'
                        if 'Codeforces中文' not in item['tags']:
                            item['tags'].append('Codeforces中文')
                        all_items.append(item)

    with OUT_PATH.open('w', encoding='utf-8') as f:
        for item in all_items:
            f.write(json.dumps(item, ensure_ascii=False) + '\n')
    with_priv = sum(1 for x in all_items if x['private_cases'])
    print(f'DONE: saved {len(all_items)} Chinese problems to {OUT_PATH} (with private tests: {with_priv}).')


if __name__ == '__main__':
    main()
