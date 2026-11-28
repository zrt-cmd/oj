"""No learner code is ever evaluated in Django or Celery's Python process."""
import asyncio
import logging
import re
from contextlib import contextmanager
from dataclasses import dataclass
from time import monotonic
import httpx
from django.conf import settings
from .judge_languages import LANGUAGES

GRADE_WALL_LIMIT_SECONDS = 120
COMPILE_WALL_LIMIT_SECONDS = 60
logger = logging.getLogger(__name__)


class SandboxUnavailable(RuntimeError):
    pass


STATUS_VERDICTS = {
    'Time Limit Exceeded': 'TLE',
    'Memory Limit Exceeded': 'MLE',
    'Output Limit Exceeded': 'OLE',
    'Nonzero Exit Status': 'RE',
    'Non Zero Exit Status': 'RE',
    'Signalled': 'RE',
    'Dangerous Syscall': 'RE',
}
INFRA_STATUSES = {'Internal Error', 'File Error'}
KNOWN_STATUSES = {'Accepted', *STATUS_VERDICTS, *INFRA_STATUSES}


def _sandbox_url(path):
    if not settings.JUDGE_URL:
        raise SandboxUnavailable('未配置判题沙箱。')
    return settings.JUDGE_URL.rstrip('/') + path


def _headers():
    return {'Authorization': f'Bearer {settings.JUDGE_TOKEN}'} if settings.JUDGE_TOKEN else {}


def _command(args, copy_in, stdin, time_ms, wall_ms, memory_mb, processes, env=()):
    return {
        'args': args,
        'env': ['PATH=/usr/local/bin:/usr/bin:/bin', 'LANG=C.UTF-8', 'HOME=/w', 'TMPDIR=/tmp', *env],
        'files': [{'content': stdin}, {'name': 'stdout', 'max': 65536}, {'name': 'stderr', 'max': 16384}],
        'cpuLimit': time_ms * 1_000_000, 'clockLimit': wall_ms * 1_000_000,
        'memoryLimit': memory_mb * 1024 * 1024, 'procLimit': processes,
        'copyIn': copy_in, 'copyOut': ['stdout', 'stderr'],
    }


def _run_command(command, timeout_seconds):
    if timeout_seconds <= 0:
        raise SandboxUnavailable('整份提交超过评测时长上限。')
    url = _sandbox_url('/run')

    async def request_with_deadline():
        async with asyncio.timeout(timeout_seconds):
            async with httpx.AsyncClient(timeout=timeout_seconds, trust_env=False) as client:
                return await client.post(url, json={'cmd': [command]}, headers=_headers())

    try:
        # Ignore proxy environment variables; this is a private service connection.
        response = asyncio.run(request_with_deadline())
        response.raise_for_status()
        result = response.json()
        if not isinstance(result, list) or len(result) != 1 or not isinstance(result[0], dict) or 'status' not in result[0]:
            raise ValueError('Invalid sandbox response')
        return result[0]
    except (httpx.HTTPError, ValueError, TimeoutError) as exc:
        raise SandboxUnavailable('判题沙箱不可用，请管理员检查 judge 服务。') from exc


def run_python(code, stdin, time_ms, memory_mb, *, timeout_seconds=35):
    language = LANGUAGES['python']
    return _run_command(_command([settings.JUDGE_PYTHON, '-I', '-B', language.source],
                                 {language.source: {'content': code}}, stdin, time_ms,
                                 max(time_ms * 3, 5000), memory_mb, language.processes, language.env),
                        min(35, timeout_seconds))


def _remove_artifact(file_id):
    try:
        with httpx.Client(timeout=2, trust_env=False) as client:
            response = client.delete(_sandbox_url(f'/file/{file_id}'), headers=_headers())
            if response.status_code != 404:
                response.raise_for_status()
    except httpx.HTTPError:
        # The judge service TTL also covers worker interruption and transport failures.
        logger.warning('Could not remove compiled judge artifact; waiting for sandbox TTL')


@dataclass
class PreparedProgram:
    language: str
    code: str
    files: dict
    compile_result: dict | None = None

    def run(self, stdin, time_ms, memory_mb, *, timeout_seconds=35):
        if self.compile_result is not None:
            return self.compile_result
        if self.language == 'python':
            return run_python(self.code, stdin, time_ms, memory_mb, timeout_seconds=timeout_seconds)
        toolchain = LANGUAGES[self.language]
        args = list(toolchain.run)
        env = toolchain.env
        if self.language in ('java', 'kotlin'):
            args.insert(1, f'-Xmx{max(8, memory_mb * 3 // 4)}m')
        if self.language in ('javascript', 'typescript'):
            args.insert(1, f'--max-old-space-size={max(8, memory_mb * 3 // 4)}')
        if self.language == 'csharp':
            env = (*env, f'DOTNET_GCHeapHardLimit={memory_mb * 3 // 4 * 1024 * 1024:X}')
        return _run_command(_command(args, self.files, stdin, time_ms, max(time_ms * 3, 5000),
                                     memory_mb, toolchain.processes, env), min(35, timeout_seconds))


@contextmanager
def prepare_program(language, code, *, timeout_seconds=COMPILE_WALL_LIMIT_SECONDS):
    toolchain = LANGUAGES.get(language)
    if toolchain is None:
        raise SandboxUnavailable('任务指定了未配置的评测语言。')
    source = {toolchain.source: {'content': code}}
    if not toolchain.compile:
        yield PreparedProgram(language, code, source)
        return

    command = _command(list(toolchain.compile), source, '', 35_000, 50_000, 768, 96, toolchain.env)
    # An unsuccessful compile normally produces no file. Preserve its real exit status.
    command['copyOutCached'] = [toolchain.artifact + '?']
    command['copyOutMax'] = 24 * 1024 * 1024
    result = _run_command(command, min(COMPILE_WALL_LIMIT_SECONDS, timeout_seconds))
    ids = result.get('fileIds', {})
    file_id = ids.get(toolchain.artifact) if isinstance(ids, dict) else None
    safe_id = isinstance(file_id, str) and re.fullmatch(r'[A-Za-z0-9_-]{1,128}', file_id)
    try:
        validate_sandbox_result(result, official=True)
        if result['status'] != 'Accepted' or result['exitStatus'] != 0:
            files = result.get('files', {})
            yield PreparedProgram(language, code, {}, {**result, 'status': 'Compile Error',
                                  'files': {'stdout': '', 'stderr': files.get('stderr') or files.get('stdout', '')}})
        else:
            if not safe_id:
                raise SandboxUnavailable('沙箱未返回有效的编译产物。')
            yield PreparedProgram(language, code, {toolchain.artifact: {'fileId': file_id}})
    finally:
        if safe_id:
            _remove_artifact(file_id)


def normalized_output(value):
    # Ignore trailing spaces/newlines, preserving internal line boundaries.
    return '\n'.join(line.rstrip() for line in value.replace('\r\n', '\n').rstrip().split('\n'))


def validate_sandbox_result(result, *, official=False):
    if not isinstance(result, dict) or result.get('status') not in KNOWN_STATUSES:
        raise SandboxUnavailable('沙箱返回未知或无效状态。')
    if result['status'] in INFRA_STATUSES:
        raise SandboxUnavailable('沙箱运行环境错误，请管理员检查运行时配置。')
    files = result.get('files', {})
    if not isinstance(files, dict) or any(
            key in files and not isinstance(files[key], str) for key in ('stdout', 'stderr')):
        raise SandboxUnavailable('沙箱返回了无效的输出文件。')
    if result['status'] == 'Accepted' and 'stdout' not in files:
        raise SandboxUnavailable('沙箱返回了不完整的标准输出。')
    exit_status = result.get('exitStatus')
    if (official and result['status'] == 'Accepted' and exit_status is None) or (
            exit_status is not None and (isinstance(exit_status, bool) or not isinstance(exit_status, int))):
        raise SandboxUnavailable('沙箱返回了无效的退出状态。')
    sandbox_metrics(result)
    return result


def sandbox_metrics(result):
    values = (result.get('time'), result.get('memory'))
    if any(value is not None and (isinstance(value, bool) or not isinstance(value, int) or value < 0)
           for value in values):
        raise SandboxUnavailable('沙箱返回了无效资源数据。')
    return {'time_ms': round(values[0] / 1_000_000) if values[0] is not None else None,
            'memory_kb': values[1] // 1024 if values[1] is not None else None}


def grade_submission(submission):
    snapshot = submission.snapshot
    deadline = monotonic() + GRADE_WALL_LIMIT_SECONDS
    language = snapshot.get('language', getattr(submission, 'language', 'python'))
    with prepare_program(language, submission.code, timeout_seconds=GRADE_WALL_LIMIT_SECONDS) as program:
        verdict, records = _grade_cases(program, snapshot, deadline)
    return verdict, {'problem': snapshot['slug'], 'official': True,
                     'language': language, 'source_sha256': submission.source_sha256,
                     'problem_version': snapshot['version'],
                     'limits': {'time_limit_ms': snapshot['time_limit_ms'],
                                'memory_limit_mb': snapshot['memory_limit_mb']},
                     'summary': {'T1': [sum(row['passed'] for row in records), len(snapshot['cases'])]},
                     'tests': records}


def _grade_cases(program, snapshot, deadline):
    if program.compile_result is not None:
        return 'CE', []
    records = []
    verdict = 'AC'
    for number, case in enumerate(snapshot['cases'], 1):
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise SandboxUnavailable('整份提交超过评测时长上限。')
        result = validate_sandbox_result(
            program.run(case['stdin'], snapshot['time_limit_ms'], snapshot['memory_limit_mb'],
                        timeout_seconds=remaining),
            official=True)
        if monotonic() >= deadline:
            raise SandboxUnavailable('整份提交超过评测时长上限。')
        status = result.get('status')
        exit_status = result.get('exitStatus')
        stdout = result.get('files', {}).get('stdout', '')
        if status == 'Accepted':
            if exit_status != 0:
                case_verdict = 'RE'
            elif normalized_output(stdout) == normalized_output(case['expected_stdout']):
                case_verdict = 'AC'
            else:
                case_verdict = 'WA'
        else:
            case_verdict = STATUS_VERDICTS[status]
        passed = case_verdict == 'AC'
        if verdict == 'AC' and not passed:
            verdict = case_verdict
        # Neither hidden inputs/expected outputs nor raw exception paths leave the worker.
        records.append({'id': f'case_{number}', 'layer': 'T1', 'passed': passed,
                        'why': f'服务端测试 {number}', 'message': '' if passed else case_verdict,
                        **sandbox_metrics(result)})
    return verdict, records
