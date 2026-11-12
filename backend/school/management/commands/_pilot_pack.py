"""Load the restricted pilot pack that never enters Git or student APIs."""
import json
from pathlib import Path
from django.core.management.base import CommandError
from ._mvp_problems import PROBLEMS

MIN_PRIVATE_CASES = 5


def load_pilot_pack(path):
    if not path:
        raise CommandError(
            '试点私有题包需通过受限方式交接，请用 --pack 指定 JSON 文件；'
            '参考程序、私有测试和错解不得提交到仓库。')
    pack_path = Path(path)
    if not pack_path.is_file():
        raise CommandError(f'找不到题包文件：{pack_path}')
    try:
        data = json.loads(pack_path.read_text(encoding='utf-8'))
    except (OSError, ValueError) as exc:
        raise CommandError('题包不是有效的 UTF-8 JSON。') from exc
    entries = data.get('problems') if isinstance(data, dict) else None
    if not isinstance(entries, dict):
        raise CommandError('题包缺少 problems 对象。')

    loaded = {}
    for spec in PROBLEMS:
        slug = spec['slug']
        if len(spec.get('public_cases', [])) < 2:
            raise CommandError(f'{slug} 在仓库中的公开样例少于 2 组，请检查题面数据。')
        entry = entries.get(slug)
        if not isinstance(entry, dict):
            raise CommandError(f'题包缺少题目 {slug}。')
        private_cases = entry.get('private_cases')
        if not isinstance(private_cases, list) or len(private_cases) < MIN_PRIVATE_CASES:
            raise CommandError(f'{slug} 至少需要 {MIN_PRIVATE_CASES} 组私有测试。')
        cases = []
        for item in private_cases:
            if (not isinstance(item, list) or len(item) != 2
                    or not all(isinstance(value, str) for value in item)):
                raise CommandError(f'{slug} 私有测试必须是 [stdin, expected_stdout] 字符串对。')
            cases.append((item[0], item[1]))
        reference = entry.get('reference')
        wrong = entry.get('wrong')
        if not isinstance(reference, str) or not reference.strip():
            raise CommandError(f'{slug} 缺少参考程序。')
        if not isinstance(wrong, str) or not wrong.strip():
            raise CommandError(f'{slug} 缺少代表性错误程序。')
        loaded[slug] = {'private_cases': cases, 'reference': reference, 'wrong': wrong}
    return loaded
