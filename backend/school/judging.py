"""No learner code is ever evaluated in Django or Celery's Python process."""
import asyncio
from time import monotonic
import httpx
from django.conf import settings

GRADE_WALL_LIMIT_SECONDS = 120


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


def run_python(code, stdin, time_ms, memory_mb, *, timeout_seconds=35):
    if not settings.JUDGE_URL:
        raise SandboxUnavailable('未配置判题沙箱。')
    if timeout_seconds <= 0:
        raise SandboxUnavailable('整份提交超过评测时长上限。')
    payload = {'cmd': [{
        'args': [settings.JUDGE_PYTHON, '-I', '-B', 'main.py'],
        'env': ['PATH=/usr/local/bin:/usr/bin:/bin', 'PYTHONIOENCODING=utf-8', 'OMP_NUM_THREADS=1'],
        'files': [{'content': stdin}, {'name': 'stdout', 'max': 65536}, {'name': 'stderr', 'max': 16384}],
        'cpuLimit': time_ms * 1_000_000, 'clockLimit': max(time_ms * 3, 5000) * 1_000_000,
        'memoryLimit': memory_mb * 1024 * 1024, 'procLimit': 16,
        'copyIn': {'main.py': {'content': code}},
        'copyOut': ['stdout', 'stderr'],
    }]}
    headers = {'Authorization': f'Bearer {settings.JUDGE_TOKEN}'} if settings.JUDGE_TOKEN else {}

    async def request_with_deadline():
        async with asyncio.timeout(timeout_seconds):
            async with httpx.AsyncClient(timeout=min(35, timeout_seconds), trust_env=False) as client:
                return await client.post(settings.JUDGE_URL.rstrip('/') + '/run', json=payload, headers=headers)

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
    records = []
    verdict = 'AC'
    for number, case in enumerate(snapshot['cases'], 1):
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise SandboxUnavailable('整份提交超过评测时长上限。')
        result = validate_sandbox_result(
            run_python(submission.code, case['stdin'], snapshot['time_limit_ms'], snapshot['memory_limit_mb'],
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
    return verdict, {'problem': snapshot['slug'], 'official': True,
                     'language': snapshot.get('language', 'python'),
                     'source_sha256': submission.source_sha256,
                     'problem_version': snapshot['version'],
                     'limits': {'time_limit_ms': snapshot['time_limit_ms'],
                                'memory_limit_mb': snapshot['memory_limit_mb']},
                     'summary': {'T1': [sum(row['passed'] for row in records), len(records)]},
                     'tests': records}
