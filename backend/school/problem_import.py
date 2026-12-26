"""Shared bulk problem parser, validator, deduplicator and importer (CLI + API)."""
import csv
import io
import json
import re
from pathlib import Path
from django.db import transaction
from school.judge_languages import LANGUAGES
from school.models import Problem, Tag, TestCase

MAX_IMPORT_BYTES = 5 * 1024 * 1024
MAX_IMPORT_ROWS = 300
MAX_CASES_PER_PROBLEM = 50
MAX_CASE_BYTES = 64 * 1024
SLUG_RE = re.compile(r'^[A-Za-z0-9_-]{1,180}$')

DIFFICULTY_ALIASES = {
    'easy': 'easy', '基础': 'easy', '简单': 'easy',
    'medium': 'medium', '中等': 'medium',
    'hard': 'hard', '提高': 'hard', '困难': 'hard',
}

TEMPLATE_PROBLEMS = [
    {
        'slug': 'demo-a-plus-b',
        'title': '两数之和（导入示例）',
        'difficulty': 'easy',
        'tags': ['输入输出', '数学'],
        'statement': '读取两个整数 a 和 b，输出它们的和。',
        'input_description': '一行，包含两个整数 a 和 b，以空格分隔。',
        'output_description': '一行，一个整数，表示 a + b。',
        'constraints': '-10^9 ≤ a, b ≤ 10^9',
        'starter': 'a, b = map(int, input().split())\nprint(a + b)\n',
        'source': '广州理工 OJ 导入模板示例',
        'judge_mode': 'exact',
        'time_limit_ms': 1000,
        'memory_limit_mb': 128,
        'fail_fast': False,
        'public_cases': [['1 2\n', '3\n'], ['-5 8\n', '3\n']],
        'private_cases': [['0 0\n', '0\n'], ['1000000000 1000000000\n', '2000000000\n']],
    },
    {
        'slug': 'demo-circle-area',
        'title': '圆的面积（浮点误差示例）',
        'difficulty': 'medium',
        'tags': ['数学', '浮点'],
        'statement': '给定半径 r，输出圆的面积 πr²，允许绝对或相对误差不超过 1e-6。',
        'input_description': '一行，一个正实数 r。',
        'output_description': '一行，一个实数，表示圆的面积。',
        'constraints': '0 < r ≤ 1000',
        'starter': 'import math\nr = float(input())\nprint(math.pi * r * r)\n',
        'source': '广州理工 OJ 导入模板示例',
        'judge_mode': 'float',
        'float_tolerance': 1e-6,
        'time_limit_ms': 1000,
        'memory_limit_mb': 128,
        'fail_fast': False,
        'public_cases': [['1\n', '3.1415926535\n']],
        'private_cases': [['2.5\n', '19.6349540849\n']],
    },
]


class ImportFormatError(ValueError):
    """Raised when uploaded file/content cannot be parsed."""


def build_template(fmt: str) -> tuple[bytes, str, str]:
    """Return (content_bytes, content_type, filename) for download."""
    fmt = (fmt or 'json').lower().strip()
    if fmt == 'json':
        text = json.dumps({'problems': TEMPLATE_PROBLEMS}, ensure_ascii=False, indent=2)
        return text.encode('utf-8'), 'application/json; charset=utf-8', 'oj-problems-template.json'
    if fmt == 'jsonl':
        text = '\n'.join(json.dumps(item, ensure_ascii=False) for item in TEMPLATE_PROBLEMS) + '\n'
        return text.encode('utf-8'), 'application/x-ndjson; charset=utf-8', 'oj-problems-template.jsonl'
    if fmt == 'csv':
        buf = io.StringIO()
        fields = [
            'slug', 'title', 'difficulty', 'tags', 'statement', 'input_description',
            'output_description', 'constraints', 'starter', 'source', 'judge_mode',
            'float_tolerance', 'time_limit_ms', 'memory_limit_mb', 'fail_fast',
            'public_cases', 'private_cases',
        ]
        writer = csv.DictWriter(buf, fieldnames=fields)
        writer.writeheader()
        for item in TEMPLATE_PROBLEMS:
            row = {k: item.get(k, '') for k in fields}
            row['tags'] = ','.join(item.get('tags', []))
            row['public_cases'] = json.dumps(item.get('public_cases', []), ensure_ascii=False)
            row['private_cases'] = json.dumps(item.get('private_cases', []), ensure_ascii=False)
            writer.writerow(row)
        # UTF-8 BOM so Excel displays Chinese headers/content cleanly.
        return buf.getvalue().encode('utf-8-sig'), 'text/csv; charset=utf-8', 'oj-problems-template.csv'
    raise ImportFormatError('仅支持导出 json、jsonl 或 csv 模板。')


def _parse_text_rows(fmt: str, text: str):
    if fmt == 'json':
        try:
            data = json.loads(text)
        except json.JSONDecodeError as exc:
            raise ImportFormatError(f'JSON 解析失败（第 {exc.lineno} 行第 {exc.colno} 列）：{exc.msg}') from exc
        if isinstance(data, dict) and isinstance(data.get('problems'), list):
            return data['problems']
        if isinstance(data, list):
            return data
        raise ImportFormatError('JSON 根结构必须是题目数组 [...]，或包含 "problems": [...] 的对象。')

    if fmt == 'jsonl':
        rows = []
        for idx, line in enumerate(text.splitlines(), 1):
            stripped = line.strip()
            if not stripped:
                continue
            try:
                obj = json.loads(stripped)
            except json.JSONDecodeError as exc:
                raise ImportFormatError(f'JSONL 第 {idx} 行解析失败：{exc.msg}') from exc
            if not isinstance(obj, dict):
                raise ImportFormatError(f'JSONL 第 {idx} 行必须是 JSON 对象。')
            rows.append(obj)
        return rows

    if fmt == 'csv':
        cleaned = text.lstrip('\ufeff')
        reader = csv.DictReader(io.StringIO(cleaned))
        if not reader.fieldnames:
            raise ImportFormatError('CSV 文件缺少表头行，请先下载标准模板。')
        rows = []
        for idx, raw in enumerate(reader, 2):
            row = {(k or '').strip(): (v if v is not None else '') for k, v in raw.items() if k}
            if not any(str(v).strip() for v in row.values()):
                continue
            if isinstance(row.get('tags'), str):
                row['tags'] = [t.strip() for t in row['tags'].replace('，', ',').split(',') if t.strip()]
            for key in ('cases', 'public_cases', 'private_cases'):
                raw_val = row.get(key)
                if isinstance(raw_val, str) and raw_val.strip():
                    try:
                        row[key] = json.loads(raw_val)
                    except json.JSONDecodeError as exc:
                        raise ImportFormatError(f'CSV 第 {idx} 行的 {key} 不是合法 JSON：{exc.msg}') from exc
                else:
                    row.pop(key, None)
            rows.append(row)
        return rows

    raise ImportFormatError(f'不支持的格式：{fmt}（支持 json / jsonl / csv / xlsx）。')


def load_rows_from_bytes(raw_bytes: bytes, *, filename: str = '', fmt: str = ''):
    if len(raw_bytes) > MAX_IMPORT_BYTES:
        raise ImportFormatError(f'导入文件不能超过 {MAX_IMPORT_BYTES // (1024 * 1024)} MB。')
    detected = (fmt or Path(filename).suffix.lstrip('.')).lower().strip()
    if detected == 'xlsx':
        try:
            import openpyxl
        except ImportError as exc:
            raise ImportFormatError('当前服务端未安装 openpyxl，无法解析 .xlsx；请在 Excel 中另存为「CSV UTF-8」或使用 JSON 模板导入。') from exc
        wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
        ws = wb.active
        it = ws.iter_rows(values_only=True)
        headers = [str(h).strip() if h is not None else '' for h in next(it, ())]
        if not any(headers):
            raise ImportFormatError('Excel 表格缺少表头行。')
        rows = []
        for idx, values in enumerate(it, 2):
            if not any(v is not None and str(v).strip() for v in values):
                continue
            row = {headers[i]: values[i] for i in range(min(len(headers), len(values))) if headers[i]}
            if isinstance(row.get('tags'), str):
                row['tags'] = [t.strip() for t in row['tags'].replace('，', ',').split(',') if t.strip()]
            for key in ('cases', 'public_cases', 'private_cases'):
                if isinstance(row.get(key), str) and row[key].strip():
                    try:
                        row[key] = json.loads(row[key])
                    except json.JSONDecodeError as exc:
                        raise ImportFormatError(f'Excel 第 {idx} 行的 {key} 不是合法 JSON：{exc.msg}') from exc
                elif key in row and not row[key]:
                    row.pop(key, None)
            rows.append(row)
        return rows

    try:
        text = raw_bytes.decode('utf-8-sig')
    except UnicodeDecodeError as exc:
        raise ImportFormatError('文件编码不是 UTF-8，请使用 UTF-8 编码保存后重新导入。') from exc
    return _parse_text_rows(detected or 'json', text)


def _to_bool(val, default=False):
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        return bool(val)
    if isinstance(val, str):
        low = val.strip().lower()
        if low in ('true', '1', 'yes', 'y', '是'):
            return True
        if low in ('false', '0', 'no', 'n', '否', ''):
            return False
    return default


def _normalize_cases(row):
    cases = []
    if isinstance(row.get('cases'), list):
        for idx, item in enumerate(row['cases']):
            if not isinstance(item, dict):
                raise ValueError(f'cases[{idx}] 必须是对象')
            cases.append({
                'stdin': str(item.get('stdin', '')),
                'expected_stdout': str(item.get('expected_stdout', '')),
                'is_public': _to_bool(item.get('is_public'), False),
                'position': int(item.get('position', idx)),
                'subtask': str(item.get('subtask', '') or '')[:40],
                'score': max(0, int(item.get('score', 0) or 0)),
            })
    else:
        pos = 0
        for key, is_pub in (('public_cases', True), ('private_cases', False)):
            raw_list = row.get(key) or []
            if not isinstance(raw_list, list):
                raise ValueError(f'{key} 必须是数组')
            for idx, pair in enumerate(raw_list):
                if isinstance(pair, dict):
                    stdin = str(pair.get('stdin', ''))
                    exp = str(pair.get('expected_stdout', ''))
                    subtask = str(pair.get('subtask', '') or '')[:40]
                    score = max(0, int(pair.get('score', 0) or 0))
                elif isinstance(pair, (list, tuple)) and len(pair) >= 2:
                    stdin, exp = str(pair[0]), str(pair[1])
                    subtask, score = '', 0
                else:
                    raise ValueError(f'{key}[{idx}] 必须是 [stdin, expected_stdout] 或对象')
                cases.append({
                    'stdin': stdin, 'expected_stdout': exp,
                    'is_public': is_pub, 'position': pos, 'subtask': subtask, 'score': score,
                })
                pos += 1
    if len(cases) > MAX_CASES_PER_PROBLEM:
        raise ValueError(f'测试点数量为 {len(cases)}，超过上限 {MAX_CASES_PER_PROBLEM}')
    for idx, c in enumerate(cases, 1):
        if len(c['stdin'].encode('utf-8')) > MAX_CASE_BYTES or len(c['expected_stdout'].encode('utf-8')) > MAX_CASE_BYTES:
            raise ValueError(f'第 {idx} 组测试点输入或输出超过 64 KB')
    return cases


def run_problem_import(rows, *, owner, dry_run=True, update=False, publish=False):
    """Validate, deduplicate, and optionally persist problem rows with per-row diagnostics."""
    if not isinstance(rows, list):
        raise ImportFormatError('题目数据必须是数组。')
    if len(rows) > MAX_IMPORT_ROWS:
        raise ImportFormatError(f'单次最多导入 {MAX_IMPORT_ROWS} 道题，当前包含 {len(rows)} 道，请分批导入。')

    existing_map = {p.slug: p for p in Problem.objects.only('id', 'slug', 'owner_id')}
    seen_slugs = set()
    seen_titles = set()
    valid_payloads = []
    items = []
    duplicate_count = 0
    error_count = 0

    for idx, row in enumerate(rows, 1):
        if not isinstance(row, dict):
            error_count += 1
            items.append({'index': idx, 'slug': '', 'title': '', 'action': 'error', 'reason': '该条记录不是合法对象'})
            continue

        slug = str(row.get('slug') or '').strip()
        title = str(row.get('title') or '').strip()
        statement = str(row.get('statement') or '').strip()

        if not slug or not title or not statement:
            error_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': '缺少必填字段 slug、title 或 statement'})
            continue
        if not SLUG_RE.fullmatch(slug):
            error_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': 'slug 仅允许字母、数字、连字符和下划线'})
            continue

        diff_raw = str(row.get('difficulty') or 'medium').strip().lower()
        difficulty = DIFFICULTY_ALIASES.get(diff_raw)
        if not difficulty:
            error_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': f'无效难度「{diff_raw}」（允许 easy/medium/hard 或 基础/中等/提高）'})
            continue

        judge_mode = str(row.get('judge_mode') or Problem.JudgeMode.EXACT).strip()
        if judge_mode not in Problem.JudgeMode.values:
            error_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': f'无效评测模式「{judge_mode}」'})
            continue

        checker_code = str(row.get('checker_code') or '')
        checker_lang = str(row.get('checker_language') or 'python').strip() or 'python'
        if checker_lang not in LANGUAGES:
            error_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': f'不支持的校验器语言「{checker_lang}」'})
            continue
        if judge_mode == Problem.JudgeMode.SPJ and not checker_code.strip():
            error_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': 'Special Judge 模式必须提供 checker_code'})
            continue

        try:
            time_limit_ms = int(row.get('time_limit_ms') or 2000)
            memory_limit_mb = int(row.get('memory_limit_mb') or 256)
            float_tolerance = float(row.get('float_tolerance') or 1e-6)
        except (TypeError, ValueError):
            error_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': '时限、内存或浮点容差必须为数字'})
            continue

        if not 100 <= time_limit_ms <= 10000:
            error_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': 'time_limit_ms 应在 100–10000 之间'})
            continue
        if not 16 <= memory_limit_mb <= 1024:
            error_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': 'memory_limit_mb 应在 16–1024 之间'})
            continue
        if not (0 < float_tolerance <= 1):
            error_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': 'float_tolerance 应在 (0, 1] 范围内'})
            continue

        try:
            cases = _normalize_cases(row)
        except (TypeError, ValueError) as exc:
            error_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': f'测试点格式错误：{exc}'})
            continue

        norm_title = title.casefold()
        if slug in seen_slugs or norm_title in seen_titles:
            duplicate_count += 1
            items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'duplicate', 'reason': '与本批次前面的题目 slug 或标题重复'})
            continue

        existing = existing_map.get(slug)
        if existing is not None:
            if not update:
                duplicate_count += 1
                items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'duplicate', 'reason': '题库中已存在同 slug 题目（未勾选覆盖已有）'})
                continue
            if not owner.is_superuser and existing.owner_id != owner.pk:
                error_count += 1
                items.append({'index': idx, 'slug': slug, 'title': title, 'action': 'error', 'reason': '该 slug 属于其他教师，无权覆盖'})
                continue

        seen_slugs.add(slug)
        seen_titles.add(norm_title)

        pub_count = sum(1 for c in cases if c['is_public'])
        priv_count = len(cases) - pub_count
        will_publish = bool(publish and priv_count > 0)
        note = ''
        if publish and priv_count == 0:
            note = '无私有测试点，将自动保存为草稿'

        action = 'update' if existing is not None else 'create'
        items.append({
            'index': idx, 'slug': slug, 'title': title, 'difficulty': difficulty,
            'judge_mode': judge_mode, 'public_count': pub_count, 'private_count': priv_count,
            'will_publish': will_publish, 'action': action, 'reason': note,
        })
        valid_payloads.append((slug, title, statement, difficulty, judge_mode, float_tolerance,
                               checker_code, checker_lang, time_limit_ms, memory_limit_mb,
                               row, cases, will_publish, existing))

    created = updated = published = 0
    if not dry_run and valid_payloads:
        with transaction.atomic():
            for (slug, title, statement, difficulty, judge_mode, float_tolerance,
                 checker_code, checker_lang, time_limit_ms, memory_limit_mb,
                 row, cases, will_publish, existing) in valid_payloads:
                defaults = {
                    'title': title,
                    'statement': statement,
                    'input_description': str(row.get('input_description') or ''),
                    'output_description': str(row.get('output_description') or ''),
                    'constraints': str(row.get('constraints') or ''),
                    'starter': str(row.get('starter') or ''),
                    'difficulty': difficulty,
                    'judge_mode': judge_mode,
                    'float_tolerance': float_tolerance,
                    'checker_code': checker_code if judge_mode == Problem.JudgeMode.SPJ else '',
                    'checker_language': checker_lang,
                    'fail_fast': _to_bool(row.get('fail_fast'), False),
                    'source': str(row.get('source') or '')[:300],
                    'time_limit_ms': time_limit_ms,
                    'memory_limit_mb': memory_limit_mb,
                }
                if existing is None:
                    defaults['published'] = False
                    defaults['owner'] = owner
                    problem = Problem.objects.create(slug=slug, **defaults)
                    created += 1
                else:
                    for k, v in defaults.items():
                        setattr(existing, k, v)
                    existing.save()
                    problem = existing
                    updated += 1

                raw_tags = row.get('tags') or []
                if isinstance(raw_tags, str):
                    raw_tags = [t.strip() for t in raw_tags.replace('，', ',').split(',') if t.strip()]
                tags = []
                for name in raw_tags[:10]:
                    clean = str(name).strip()[:30]
                    if clean:
                        tag, _ = Tag.objects.get_or_create(name__iexact=clean, defaults={'name': clean})
                        tags.append(tag)
                if tags:
                    problem.tags.set(tags)
                if cases:
                    problem.cases.all().delete()
                    TestCase.objects.bulk_create([TestCase(problem=problem, **c) for c in cases])
                if will_publish and not problem.published:
                    problem.published = True
                    problem.save()
                    published += 1

    return {
        'dry_run': dry_run,
        'total': len(rows),
        'valid_count': len(valid_payloads),
        'duplicate_count': duplicate_count,
        'error_count': error_count,
        'created': created,
        'updated': updated,
        'published': published,
        'items': items,
    }
