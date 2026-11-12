"""No learner code is ever evaluated in Django or Celery's Python process."""
import httpx
from django.conf import settings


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


def run_python(code, stdin, time_ms, memory_mb):
    if not settings.JUDGE_URL:
        raise SandboxUnavailable('未配置判题沙箱。')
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
    try:
        # Ignore proxy environment variables; this is a private service connection.
        with httpx.Client(timeout=35, trust_env=False) as client:
            response = client.post(settings.JUDGE_URL.rstrip('/') + '/run', json=payload, headers=headers)
            response.raise_for_status()
        result = response.json()
        if not isinstance(result, list) or len(result) != 1 or not isinstance(result[0], dict) or 'status' not in result[0]:
            raise ValueError('Invalid sandbox response')
        return result[0]
    except (httpx.HTTPError, ValueError) as exc:
        raise SandboxUnavailable('判题沙箱不可用，请管理员检查 judge 服务。') from exc


def normalized_output(value):
    # Ignore trailing spaces/newlines, preserving internal line boundaries.
    return '\n'.join(line.rstrip() for line in value.replace('\r\n', '\n').rstrip().split('\n'))


def _sandbox_metrics(result):
    return {'time_ms': round((result.get('time') or 0) / 1_000_000),
            'memory_kb': (result.get('memory') or 0) // 1024}


def grade_submission(submission):
    snapshot = submission.snapshot
    records = []
    verdict = 'AC'
    for number, case in enumerate(snapshot['cases'], 1):
        result = run_python(submission.code, case['stdin'], snapshot['time_limit_ms'], snapshot['memory_limit_mb'])
        status = result.get('status')
        if status in INFRA_STATUSES:
            raise SandboxUnavailable('沙箱运行环境错误，请管理员检查运行时配置。')
        if status not in KNOWN_STATUSES:
            raise SandboxUnavailable('沙箱返回未知状态，无法判定结果。')
        exit_status = result.get('exitStatus', 0)
        stdout = result.get('files', {}).get('stdout', '')
        if status == 'Accepted':
            if exit_status not in (0, None):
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
                        **_sandbox_metrics(result)})
    return verdict, {'problem': snapshot['slug'], 'official': True,
                     'language': snapshot.get('language', 'python'),
                     'source_sha256': submission.source_sha256,
                     'problem_version': snapshot['version'],
                     'limits': {'time_limit_ms': snapshot['time_limit_ms'],
                                'memory_limit_mb': snapshot['memory_limit_mb']},
                     'summary': {'T1': [sum(row['passed'] for row in records), len(records)]},
                     'tests': records}
