#!/usr/bin/env python3
"""Download open-licensed Chinese FPS (Free Problem Set, LGPL-3.0) XML/ZIP packs from
zhblue/freeproblemset on GitHub, extract native embedded base64 images, and convert
them into GZIST OJ standard import JSONL.
"""
import argparse
import base64
import hashlib
import html
import io
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
import httpx

REPO_API = 'https://api.github.com/repos/zhblue/freeproblemset/contents/fps-examples'
MAX_CASE_BYTES = 60 * 1024
SKIP_FILES = {'README.md', 'PerformanceTest.xml', 'fps-zhblue-SQL.xml', 'fps-www.educg.net-codeforce-1-2833.xml.zip'}
CN_RE = re.compile(r'[\u4e00-\u9fff]')
IMG_TAG_RE = re.compile(r'(?is)<img\b[^>]*?\bsrc\s*=\s*["\']([^"\']+)["\'][^>]*>')
DATA_URI_RE = re.compile(r'^data:image/([a-zA-Z0-9.+-]+);base64,(.+)$', re.S)


def guess_ext(data: bytes, fallback: str = 'png') -> str:
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'png'
    if data.startswith(b'\xff\xd8\xff'):
        return 'jpg'
    if data.startswith((b'GIF87a', b'GIF89a')):
        return 'gif'
    if data.startswith(b'RIFF') and data[8:12] == b'WEBP':
        return 'webp'
    if b'<svg' in data[:200].lower():
        return 'svg'
    return fallback


def save_image_bytes(data: bytes, img_dir: Path, hint_ext: str = 'png') -> str:
    ext = guess_ext(data, hint_ext)
    digest = hashlib.sha256(data).hexdigest()[:16]
    fname = f'fps-{digest}.{ext}'
    target = img_dir / fname
    if not target.exists():
        target.write_bytes(data)
    return f'/images/{fname}'


def html_to_markdown(raw: str, img_map: dict[str, str], img_dir: Path | None) -> str:
    if not raw:
        return ''

    def replace_img(match):
        src = html.unescape(match.group(1)).strip()
        if src in img_map:
            return f'\n\n![题目配图]({img_map[src]})\n\n'
        # Match by basename fallback (some FPS XMLs differ in leading path)
        base = src.split('/')[-1]
        if base in img_map:
            return f'\n\n![题目配图]({img_map[base]})\n\n'
        m_uri = DATA_URI_RE.match(src)
        if m_uri and img_dir is not None:
            try:
                raw_b = base64.b64decode(m_uri.group(2))
                url = save_image_bytes(raw_b, img_dir, m_uri.group(1).split('+')[0].lower())
                return f'\n\n![题目配图]({url})\n\n'
            except Exception:
                return ''
        return ''

    text = IMG_TAG_RE.sub(replace_img, raw)
    text = re.sub(r'(?i)<br\s*/?>', '\n', text)
    text = re.sub(r'(?i)</(p|div|li|tr|h[1-6]|pre)>', '\n', text)
    text = re.sub(r'(?i)<li[^>]*>', '- ', text)
    text = re.sub(r'<[^>]+>', '', text)
    text = html.unescape(text)
    text = re.sub(r'\n{3,}', '\n\n', text)
    return text.strip()


def slugify(prefix: str, idx: int, title: str) -> str:
    ascii_part = re.sub(r'[^A-Za-z0-9]+', '-', title.lower()).strip('-')[:40]
    base = f'fps-{prefix}-{idx}'
    return f'{base}-{ascii_part}' if ascii_part else base


def parse_fps_xml(xml_bytes: bytes, source_file: str, img_dir: Path | None = None) -> tuple[list[dict], int]:
    cleaned = re.sub(rb'[\x00-\x08\x0b\x0c\x0e-\x1f]', b'', xml_bytes)
    try:
        root = ET.fromstring(cleaned)
    except ET.ParseError as exc:
        print(f'  XML parse error in {source_file}: {exc}', file=sys.stderr)
        return [], 0

    prefix = re.sub(r'[^a-z0-9]+', '', source_file.lower().replace('.xml', '').replace('fps-', ''))[:16] or 'pack'
    items = []
    img_count = 0

    for idx, elem in enumerate(root.findall('.//item'), 1):
        img_map = {}
        if img_dir is not None:
            for img_el in elem.findall('img'):
                src_text = (img_el.findtext('src') or '').strip()
                b64_text = (img_el.findtext('base64') or '').strip()
                if not src_text or not b64_text:
                    continue
                try:
                    raw_b = base64.b64decode(b64_text)
                except Exception:
                    continue
                if len(raw_b) < 32:
                    continue
                url = save_image_bytes(raw_b, img_dir)
                img_map[src_text] = url
                img_map[src_text.split('/')[-1]] = url
                img_count += 1

        title = html_to_markdown(elem.findtext('title') or '', {}, None).strip()
        desc = html_to_markdown(elem.findtext('description') or '', img_map, img_dir).strip()
        inp_desc = html_to_markdown(elem.findtext('input') or '', img_map, img_dir).strip()
        out_desc = html_to_markdown(elem.findtext('output') or '', img_map, img_dir).strip()
        hint = html_to_markdown(elem.findtext('hint') or '', img_map, img_dir).strip()
        src = html_to_markdown(elem.findtext('source') or '', {}, None).strip()

        if not title or not desc:
            continue
        if not (CN_RE.search(title) or CN_RE.search(desc)):
            continue

        tl_elem = elem.find('time_limit')
        tl_val = float((tl_elem.text or '1').strip()) if tl_elem is not None and tl_elem.text else 1.0
        tl_unit = (tl_elem.attrib.get('unit', 's') if tl_elem is not None else 's').lower()
        time_ms = int(tl_val if tl_unit == 'ms' else tl_val * 1000)
        time_ms = max(500, min(10000, time_ms))

        ml_elem = elem.find('memory_limit')
        ml_val = float((ml_elem.text or '128').strip()) if ml_elem is not None and ml_elem.text else 128.0
        ml_unit = (ml_elem.attrib.get('unit', 'mb') if ml_elem is not None else 'mb').lower()
        mem_mb = int(ml_val / 1024 if ml_unit == 'kb' else ml_val)
        mem_mb = max(32, min(1024, mem_mb))

        pub_ins = [e.text or '' for e in elem.findall('sample_input')]
        pub_outs = [e.text or '' for e in elem.findall('sample_output')]
        pub = []
        for s_in, s_out in zip(pub_ins, pub_outs):
            if len(s_in.encode('utf-8')) <= MAX_CASE_BYTES and len(s_out.encode('utf-8')) <= MAX_CASE_BYTES and s_out.strip():
                pub.append([s_in, s_out])
            if len(pub) >= 4:
                break

        priv_ins = [e.text or '' for e in elem.findall('test_input')]
        priv_outs = [e.text or '' for e in elem.findall('test_output')]
        priv = []
        for t_in, t_out in zip(priv_ins, priv_outs):
            if len(t_in.encode('utf-8')) <= MAX_CASE_BYTES and len(t_out.encode('utf-8')) <= MAX_CASE_BYTES and t_out.strip():
                priv.append([t_in, t_out])
            if len(priv) >= 10:
                break

        statement = desc
        if hint:
            statement += f'\n\n### 提示\n{hint}'

        tags = ['中文题库']
        if '一本通' in source_file or 'bas' in source_file:
            tags.append('编程基础')
        elif 'CSP' in source_file:
            tags.append('CSP真题')
        elif 'loj' in source_file:
            tags.append('LibreOJ')

        items.append({
            'slug': slugify(prefix, idx, title),
            'title': title[:200],
            'difficulty': 'easy' if ('一本通' in source_file or 'bas' in source_file or 'my-' in source_file) else 'medium',
            'tags': tags,
            'statement': statement,
            'input_description': inp_desc or '见题面输入说明。',
            'output_description': out_desc or '见题面输出说明。',
            'constraints': f'时限 {time_ms} ms，内存 {mem_mb} MB。',
            'starter': 'import sys\n\ndef main():\n    # TODO: 编写解法\n    pass\n\nif __name__ == "__main__":\n    main()\n',
            'source': f'zhblue/freeproblemset (LGPL-3.0 · {source_file})' + (f' · {src}' if src else ''),
            'judge_mode': 'exact',
            'time_limit_ms': time_ms,
            'memory_limit_mb': mem_mb,
            'fail_fast': False,
            'public_cases': pub,
            'private_cases': priv,
        })
    return items, img_count


def main():
    parser = argparse.ArgumentParser(description='Fetch open-licensed Chinese FPS problems with native images.')
    parser.add_argument('--out', default='problem_packs/fps_chinese/fps_chinese.jsonl')
    parser.add_argument('--img-dir', default='problem_packs/fps_chinese/images')
    args = parser.parse_args()

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img_dir = Path(args.img_dir)
    img_dir.mkdir(parents=True, exist_ok=True)

    all_items = []
    seen_slugs = set()
    total_imgs = 0

    timeout = httpx.Timeout(connect=30.0, read=180.0, write=30.0, pool=30.0)
    with httpx.Client(timeout=timeout, follow_redirects=True) as client:
        listing = client.get(REPO_API).json()
        for entry in listing:
            name = entry.get('name', '')
            if name in SKIP_FILES or not (name.endswith('.xml') or name.endswith('.zip')):
                continue
            api_url = entry.get('url') or entry.get('download_url')
            if not api_url:
                continue
            print(f'Downloading {name} ({round(entry.get("size", 0)/1e6, 2)} MB)...', flush=True)
            try:
                resp = client.get(api_url, headers={'Accept': 'application/vnd.github.raw'})
                if resp.status_code >= 400 and entry.get('download_url'):
                    resp = client.get(entry['download_url'])
                resp.raise_for_status()
            except Exception as exc:
                print(f'  Failed {name}: {exc}', file=sys.stderr)
                continue

            xml_blobs = []
            if name.endswith('.zip'):
                try:
                    with zipfile.ZipFile(io.BytesIO(resp.content)) as zf:
                        for member in zf.namelist():
                            if member.lower().endswith('.xml'):
                                xml_blobs.append((member, zf.read(member)))
                except zipfile.BadZipFile:
                    continue
            else:
                xml_blobs.append((name, resp.content))

            added = 0
            pack_imgs = 0
            for xml_name, blob in xml_blobs:
                parsed, ic = parse_fps_xml(blob, xml_name, img_dir=img_dir)
                pack_imgs += ic
                for item in parsed:
                    if item['slug'] in seen_slugs:
                        continue
                    seen_slugs.add(item['slug'])
                    all_items.append(item)
                    added += 1
            total_imgs += pack_imgs
            print(f'  -> {added} problems, {pack_imgs} native images from {name}', flush=True)

    with out_path.open('w', encoding='utf-8') as f:
        for item in all_items:
            f.write(json.dumps(item, ensure_ascii=False) + '\n')

    with_img = sum(1 for x in all_items if '![题目配图](' in x['statement'])
    print(f'\nDONE: {len(all_items)} problems ({with_img} with native images, {total_imgs} extracted image tags) -> {out_path}')


if __name__ == '__main__':
    main()
