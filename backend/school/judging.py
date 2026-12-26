"""No learner code is ever evaluated in Django or Celery's Python process."""
import asyncio
import json
import logging
import math
import re
from collections import OrderedDict
from contextlib import contextmanager
from dataclasses import dataclass
from time import monotonic
import httpx
from django.conf import settings
from .judge_languages import LANGUAGES, effective_limits

GRADE_WALL_LIMIT_SECONDS = 120
COMPILE_WALL_LIMIT_SECONDS = 60
CHECKER_TIME_LIMIT_MS = 5000
CHECKER_MEMORY_LIMIT_MB = 256
FUNC_RESULT_MARKER = '__OJ_FUNC_RESULT__'
FUNC_MISSING_TORCH_MARKER = '__OJ_FUNC_MISSING_TORCH__'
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

# Minimal trusted harness executed inside go-judge for functional (PaperLeet) mode.
# Reference solutions and expected outputs NEVER enter the sandbox.
_FUNCTIONAL_HARNESS = f"""import importlib.util, json, sys

def _decode(obj):
    if isinstance(obj, dict) and '__tensor__' in obj:
        try:
            import torch
        except ImportError:
            sys.stderr.write({FUNC_MISSING_TORCH_MARKER!r})
            sys.exit(86)
        dtype_name = obj.get('dtype')
        dtype = getattr(torch, dtype_name) if dtype_name else None
        return torch.tensor(obj['__tensor__'], dtype=dtype)
    if isinstance(obj, dict):
        return {{k: _decode(v) for k, v in obj.items()}}
    if isinstance(obj, list):
        return [_decode(v) for v in obj]
    return obj

def _encode(obj):
    if hasattr(obj, 'detach') and hasattr(obj, 'cpu') and hasattr(obj, 'tolist'):
        t = obj.detach().cpu()
        return {{'__tensor__': t.tolist(), 'dtype': str(t.dtype).replace('torch.', ''), 'shape': list(t.shape)}}
    if isinstance(obj, tuple):
        return [_encode(v) for v in obj]
    if isinstance(obj, list):
        return [_encode(v) for v in obj]
    if isinstance(obj, dict):
        return {{str(k): _encode(v) for k, v in obj.items()}}
    if isinstance(obj, (int, float, bool, str)) or obj is None:
        return obj
    raise TypeError(f'Unsupported return type: {{type(obj).__name__}}')

payload = json.loads(sys.stdin.read())
spec = importlib.util.spec_from_file_location('learner_module', 'learner_module.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
fn = getattr(mod, payload['function'])
args = _decode(payload.get('args', []))
kwargs = _decode(payload.get('kwargs', {{}}))
out = fn(*args, **kwargs)
sys.stdout.write('\\n' + {FUNC_RESULT_MARKER!r} + json.dumps(_encode(out), allow_nan=False) + '\\n')
"""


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


def run_python(code, stdin, time_ms, memory_mb, *, timeout_seconds=35, extra_files=None):
    language = LANGUAGES['python']
    copy_in = {language.source: {'content': code}}
    if extra_files:
        copy_in.update(extra_files)
    return _run_command(_command([settings.JUDGE_PYTHON, '-I', '-B', language.source],
                                 copy_in, stdin, time_ms,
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

    def run(self, stdin, time_ms, memory_mb, *, timeout_seconds=35, extra_files=None):
        if self.compile_result is not None:
            return self.compile_result
        if self.language == 'python':
            if extra_files:
                return run_python(self.code, stdin, time_ms, memory_mb,
                                  timeout_seconds=timeout_seconds, extra_files=extra_files)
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
        copy_in = {**self.files, **(extra_files or {})}
        return _run_command(_command(args, copy_in, stdin, time_ms, max(time_ms * 3, 5000),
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


def float_output_matches(actual: str, expected: str, tol: float = 1e-6) -> bool:
    """Compare outputs line-by-line and token-by-token with abs/rel float tolerance."""
    actual_lines = normalized_output(actual).split('\n')
    expected_lines = normalized_output(expected).split('\n')
    if len(actual_lines) != len(expected_lines):
        return False
    for act_line, exp_line in zip(actual_lines, expected_lines):
        act_tokens = act_line.split()
        exp_tokens = exp_line.split()
        if len(act_tokens) != len(exp_tokens):
            return False
        for act_tok, exp_tok in zip(act_tokens, exp_tokens):
            try:
                a = float(act_tok)
                b = float(exp_tok)
            except ValueError:
                if act_tok != exp_tok:
                    return False
                continue
            if not (math.isfinite(a) and math.isfinite(b)):
                return False
            if not math.isclose(a, b, rel_tol=tol, abs_tol=tol):
                return False
    return True


def _values_close(actual, expected, rtol: float, atol: float) -> bool:
    if isinstance(expected, dict) and '__tensor__' in expected:
        if not (isinstance(actual, dict) and '__tensor__' in actual):
            return False
        if 'dtype' in expected and actual.get('dtype') != expected['dtype']:
            return False
        if 'shape' in expected and actual.get('shape') != expected['shape']:
            return False
        return _values_close(actual['__tensor__'], expected['__tensor__'], rtol, atol)
    if isinstance(expected, bool) or isinstance(actual, bool):
        return type(actual) is type(expected) and actual == expected
    if isinstance(expected, (int, float)) and isinstance(actual, (int, float)):
        if not (math.isfinite(actual) and math.isfinite(expected)):
            return False
        return math.isclose(float(actual), float(expected), rel_tol=rtol, abs_tol=atol)
    if isinstance(expected, list) and isinstance(actual, list):
        return len(actual) == len(expected) and all(
            _values_close(a, b, rtol, atol) for a, b in zip(actual, expected)
        )
    if isinstance(expected, dict) and isinstance(actual, dict):
        return set(actual.keys()) == set(expected.keys()) and all(
            _values_close(actual[k], expected[k], rtol, atol) for k in expected
        )
    return actual == expected


def compare_functional_output(raw_stdout: str, expected_stdout: str, default_tol: float = 1e-6) -> bool:
    """Trusted worker-side verification of JSON return values from functional harness."""
    idx = raw_stdout.rfind(FUNC_RESULT_MARKER)
    if idx == -1:
        return False
    raw_json = raw_stdout[idx + len(FUNC_RESULT_MARKER):].strip().splitlines()[0]
    try:
        actual = json.loads(raw_json)
        expected_spec = json.loads(expected_stdout)
    except (ValueError, IndexError):
        return False
    if isinstance(expected_spec, dict) and 'expected' in expected_spec:
        expected = expected_spec['expected']
        rtol = float(expected_spec.get('rtol', default_tol))
        atol = float(expected_spec.get('atol', default_tol))
    else:
        expected = expected_spec
        rtol = default_tol
        atol = default_tol
    return _values_close(actual, expected, rtol, atol)


def run_spj_checker(checker_program: PreparedProgram, case_stdin: str, actual_stdout: str,
                    expected_stdout: str, *, timeout_seconds: float) -> str:
    """Run teacher-supplied checker in isolated sandbox. Exit 0=AC, 1=WA, other=infra error."""
    extra_files = {
        'input.txt': {'content': case_stdin},
        'output.txt': {'content': actual_stdout},
        'expected.txt': {'content': expected_stdout},
    }
    res = validate_sandbox_result(
        checker_program.run('', CHECKER_TIME_LIMIT_MS, CHECKER_MEMORY_LIMIT_MB,
                            timeout_seconds=min(10, timeout_seconds), extra_files=extra_files),
        official=True,
    )
    if res['status'] == 'Accepted' and res['exitStatus'] == 0:
        return 'AC'
    if res['status'] in ('Accepted', 'Nonzero Exit Status', 'Non Zero Exit Status') and res.get('exitStatus') == 1:
        return 'WA'
    raise SandboxUnavailable('Special Judge 校验器运行异常，请教师检查校验程序。')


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


def _snapshot_limits(snapshot, language):
    base_time = snapshot['time_limit_ms']
    base_mem = snapshot['memory_limit_mb']
    eff_time = snapshot.get('effective_time_limit_ms')
    eff_mem = snapshot.get('effective_memory_limit_mb')
    if eff_time is None or eff_mem is None:
        return base_time, base_mem
    return eff_time, eff_mem


@contextmanager
def _maybe_prepare_checker(snapshot, deadline):
    if snapshot.get('judge_mode') != 'spj':
        yield None
        return
    checker_code = snapshot.get('checker_code') or ''
    checker_lang = snapshot.get('checker_language') or 'python'
    if not checker_code.strip():
        raise SandboxUnavailable('题目启用了 Special Judge 但未配置校验器代码。')
    remaining = deadline - monotonic()
    with prepare_program(checker_lang, checker_code, timeout_seconds=min(COMPILE_WALL_LIMIT_SECONDS, remaining)) as prog:
        if prog.compile_result is not None:
            raise SandboxUnavailable('Special Judge 校验器编译失败，请教师检查校验程序。')
        yield prog


def grade_submission(submission, *, renew_lease=None):
    snapshot = submission.snapshot
    deadline = monotonic() + GRADE_WALL_LIMIT_SECONDS
    language = snapshot.get('language', getattr(submission, 'language', 'python'))
    judge_mode = snapshot.get('judge_mode', 'exact')
    eff_time, eff_mem = _snapshot_limits(snapshot, language)

    if judge_mode == 'functional':
        if language != 'python':
            raise SandboxUnavailable('函数式评测当前仅支持 Python。')
        verdict, records, scoring = _grade_functional_cases(
            submission.code, snapshot, eff_time, eff_mem, deadline, renew_lease=renew_lease,
        )
    else:
        with prepare_program(language, submission.code, timeout_seconds=GRADE_WALL_LIMIT_SECONDS) as program:
            with _maybe_prepare_checker(snapshot, deadline) as checker:
                verdict, records, scoring = _grade_cases(
                    program, snapshot, deadline, eff_time=eff_time, eff_mem=eff_mem,
                    checker=checker, renew_lease=renew_lease,
                )

    limits = {'time_limit_ms': snapshot['time_limit_ms'], 'memory_limit_mb': snapshot['memory_limit_mb']}
    if eff_time != snapshot['time_limit_ms'] or eff_mem != snapshot['memory_limit_mb']:
        limits['effective_time_limit_ms'] = eff_time
        limits['effective_memory_limit_mb'] = eff_mem

    report = {
        'problem': snapshot['slug'], 'official': True,
        'language': language, 'judge_mode': judge_mode,
        'source_sha256': submission.source_sha256,
        'problem_version': snapshot['version'],
        'limits': limits,
        'summary': {'T1': [sum(1 for row in records if row['passed']), len(snapshot['cases'])]},
        'tests': records,
    }
    if scoring is not None:
        report.update(scoring)
    return verdict, report


def _has_subtasks(cases):
    return any(bool(c.get('subtask')) or int(c.get('score') or 0) > 0 for c in cases)


def _compute_scoring(cases, records):
    if not _has_subtasks(cases):
        return None
    groups = OrderedDict()
    for idx, case in enumerate(cases, 1):
        name = case.get('subtask') or f'S{idx}'
        groups.setdefault(name, []).append((idx, case))
    record_by_idx = {int(r['id'].split('_')[1]): r for r in records if r['id'].startswith('case_')}
    subtasks_report = {}
    total_score = 0
    max_total = 0
    for name, items in groups.items():
        group_max = sum(int(c.get('score') or 0) for _, c in items)
        max_total += group_max
        passed_count = 0
        group_verdict = 'AC'
        all_passed = True
        for idx, _ in items:
            rec = record_by_idx.get(idx)
            if rec is None or not rec['passed']:
                all_passed = False
                if group_verdict == 'AC':
                    group_verdict = (rec['message'] if rec and rec['message'] else 'SKIPPED')
            else:
                passed_count += 1
        earned = group_max if all_passed else 0
        total_score += earned
        subtasks_report[name] = {
            'passed': passed_count, 'total': len(items),
            'score': earned, 'max_score': group_max, 'verdict': group_verdict,
        }
    return {'score': total_score, 'max_score': max_total, 'subtasks': subtasks_report}


def _evaluate_output(judge_mode, case, stdout, snapshot, checker, deadline):
    if judge_mode == 'exact':
        return 'AC' if normalized_output(stdout) == normalized_output(case['expected_stdout']) else 'WA'
    if judge_mode == 'float':
        tol = float(snapshot.get('float_tolerance', 1e-6))
        return 'AC' if float_output_matches(stdout, case['expected_stdout'], tol) else 'WA'
    if judge_mode == 'spj':
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise SandboxUnavailable('整份提交超过评测时长上限。')
        return run_spj_checker(checker, case['stdin'], stdout, case['expected_stdout'], timeout_seconds=remaining)
    raise SandboxUnavailable(f'未知评测模式: {judge_mode}')


def _grade_cases(program, snapshot, deadline, *, eff_time=None, eff_mem=None, checker=None, renew_lease=None):
    if program.compile_result is not None:
        return 'CE', [], _compute_scoring(snapshot['cases'], [])
    cases = snapshot['cases']
    judge_mode = snapshot.get('judge_mode', 'exact')
    fail_fast = bool(snapshot.get('fail_fast', False))
    use_subtasks = _has_subtasks(cases)
    run_time = eff_time if eff_time is not None else snapshot['time_limit_ms']
    run_mem = eff_mem if eff_mem is not None else snapshot['memory_limit_mb']

    records = []
    verdict = 'AC'
    failed_subtasks = set()

    for number, case in enumerate(cases, 1):
        subtask_name = case.get('subtask') or (f'S{number}' if use_subtasks else '')
        if fail_fast:
            if not use_subtasks and verdict != 'AC':
                break
            if use_subtasks and subtask_name in failed_subtasks:
                continue

        if renew_lease is not None:
            renew_lease()
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise SandboxUnavailable('整份提交超过评测时长上限。')
        result = validate_sandbox_result(
            program.run(case['stdin'], run_time, run_mem, timeout_seconds=remaining),
            official=True)
        if monotonic() >= deadline:
            raise SandboxUnavailable('整份提交超过评测时长上限。')
        status = result.get('status')
        exit_status = result.get('exitStatus')
        stdout = result.get('files', {}).get('stdout', '')
        if status == 'Accepted':
            if exit_status != 0:
                case_verdict = 'RE'
            else:
                case_verdict = _evaluate_output(judge_mode, case, stdout, snapshot, checker, deadline)
        else:
            case_verdict = STATUS_VERDICTS[status]
        passed = case_verdict == 'AC'
        if verdict == 'AC' and not passed:
            verdict = case_verdict
        if not passed and use_subtasks:
            failed_subtasks.add(subtask_name)
        # Neither hidden inputs/expected outputs nor raw exception paths leave the worker.
        record = {'id': f'case_{number}', 'layer': subtask_name or 'T1', 'passed': passed,
                  'why': f'服务端测试 {number}', 'message': '' if passed else case_verdict,
                  **sandbox_metrics(result)}
        records.append(record)
    return verdict, records, _compute_scoring(cases, records)


def _grade_functional_cases(code, snapshot, eff_time, eff_mem, deadline, *, renew_lease=None):
    """Trusted PaperLeet / Python functional grader: learner code runs isolated, worker checks output."""
    cases = snapshot['cases']
    fail_fast = bool(snapshot.get('fail_fast', False))
    use_subtasks = _has_subtasks(cases)
    tol = float(snapshot.get('float_tolerance', 1e-6))
    records = []
    verdict = 'AC'
    failed_subtasks = set()

    for number, case in enumerate(cases, 1):
        subtask_name = case.get('subtask') or (f'S{number}' if use_subtasks else '')
        if fail_fast:
            if not use_subtasks and verdict != 'AC':
                break
            if use_subtasks and subtask_name in failed_subtasks:
                continue

        if renew_lease is not None:
            renew_lease()
        remaining = deadline - monotonic()
        if remaining <= 0:
            raise SandboxUnavailable('整份提交超过评测时长上限。')
        result = validate_sandbox_result(
            run_python(
                _FUNCTIONAL_HARNESS, case['stdin'], eff_time, eff_mem,
                timeout_seconds=remaining,
                extra_files={'learner_module.py': {'content': code}},
            ),
            official=True,
        )
        if monotonic() >= deadline:
            raise SandboxUnavailable('整份提交超过评测时长上限。')
        status = result.get('status')
        exit_status = result.get('exitStatus')
        stdout = result.get('files', {}).get('stdout', '')
        stderr = result.get('files', {}).get('stderr', '')
        if FUNC_MISSING_TORCH_MARKER in stderr:
            raise SandboxUnavailable('判题沙箱未安装 PyTorch 运行时，无法执行该 PaperLeet 函数题。')
        if status == 'Accepted':
            if exit_status != 0:
                case_verdict = 'RE'
            elif compare_functional_output(stdout, case['expected_stdout'], default_tol=tol):
                case_verdict = 'AC'
            else:
                case_verdict = 'WA'
        else:
            case_verdict = STATUS_VERDICTS[status]
        passed = case_verdict == 'AC'
        if verdict == 'AC' and not passed:
            verdict = case_verdict
        if not passed and use_subtasks:
            failed_subtasks.add(subtask_name)
        records.append({
            'id': f'case_{number}', 'layer': subtask_name or 'T1', 'passed': passed,
            'why': f'服务端函数测试 {number}', 'message': '' if passed else case_verdict,
            **sandbox_metrics(result),
        })
    return verdict, records, _compute_scoring(cases, records)
