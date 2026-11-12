from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from school.judging import SandboxUnavailable, normalized_output, run_python
from ._mvp_problems import PROBLEMS
from ._pilot_pack import load_pilot_pack


class Command(BaseCommand):
    help = ('Run every reference program against all cases and each representative wrong program '
            'against the cases until it is rejected, through the isolated judge adapter. '
            'Private tests/reference code come from --pack and are never committed.')

    def add_arguments(self, parser):
        parser.add_argument('--pack', required=False,
                            help='Path to the restricted pilot pack JSON (private tests/reference/wrong).')
        parser.add_argument('--problem', action='append', default=[],
                            help='Only verify the given slug (repeatable).')

    def handle(self, *args, **options):
        if not settings.JUDGE_URL:
            raise CommandError('JUDGE_URL 未配置；请在可访问 go-judge 的 worker 环境运行。')
        pack = load_pilot_pack(options['pack'])
        selected = set(options['problem'])
        failures = []
        checked = 0
        wrong_checked = 0
        for spec in PROBLEMS:
            if selected and spec['slug'] not in selected:
                continue
            restricted = pack[spec['slug']]
            cases = spec['public_cases'] + restricted['private_cases']
            for number, (stdin, expected) in enumerate(cases, 1):
                try:
                    result = run_python(restricted['reference'], stdin, spec['time_limit_ms'],
                                        spec['memory_limit_mb'])
                except SandboxUnavailable as exc:
                    raise CommandError(f'{spec["slug"]}: 沙箱不可用：{exc}')
                output = result.get('files', {}).get('stdout', '')
                if result.get('status') != 'Accepted' or normalized_output(output) != normalized_output(expected):
                    failures.append(f'{spec["slug"]} 参考程序未通过第 {number} 组测试')
                checked += 1
            wrong_rejected = False
            wrong_checked += 1
            for stdin, expected in cases:
                try:
                    result = run_python(restricted['wrong'], stdin, spec['time_limit_ms'], spec['memory_limit_mb'])
                except SandboxUnavailable as exc:
                    raise CommandError(f'{spec["slug"]}: 沙箱不可用：{exc}')
                output = result.get('files', {}).get('stdout', '')
                if result.get('status') != 'Accepted' or normalized_output(output) != normalized_output(expected):
                    wrong_rejected = True
                    break
            if not wrong_rejected:
                failures.append(f'{spec["slug"]} 代表性错误程序通过了全部测试')

        if failures:
            for failure in failures:
                self.stderr.write(failure)
            raise CommandError(f'验证失败：{len(failures)} 项。')
        self.stdout.write(self.style.SUCCESS(
            f'Verified {checked} reference runs and {wrong_checked} wrong programs through the sandbox.'))
