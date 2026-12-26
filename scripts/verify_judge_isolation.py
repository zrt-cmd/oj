#!/usr/bin/env python3
"""Verify go-judge sandbox isolation (network, filesystem, CPU, memory, output, fork limit)."""
import argparse
import os
import sys
import httpx


def run_probe(client, url, token, code, *, stdin='', time_ms=1000, wall_ms=4000, memory_mb=64, procs=16):
    headers = {'Authorization': f'Bearer {token}'} if token else {}
    cmd = {
        'args': ['/usr/local/bin/python3', '-I', '-B', 'main.py'],
        'env': ['PATH=/usr/local/bin:/usr/bin:/bin', 'LANG=C.UTF-8', 'HOME=/w', 'TMPDIR=/tmp'],
        'files': [{'content': stdin}, {'name': 'stdout', 'max': 65536}, {'name': 'stderr', 'max': 16384}],
        'cpuLimit': time_ms * 1_000_000,
        'clockLimit': wall_ms * 1_000_000,
        'memoryLimit': memory_mb * 1024 * 1024,
        'procLimit': procs,
        'copyIn': {'main.py': {'content': code}},
        'copyOut': ['stdout', 'stderr'],
    }
    resp = client.post(url.rstrip('/') + '/run', json={'cmd': [cmd]}, headers=headers)
    resp.raise_for_status()
    data = resp.json()
    if not isinstance(data, list) or not data:
        raise RuntimeError(f'Unexpected go-judge response: {data!r}')
    return data[0]


def main():
    parser = argparse.ArgumentParser(description='Verify go-judge Linux sandbox isolation.')
    parser.add_argument('--url', default=os.getenv('JUDGE_URL', 'http://127.0.0.1:5050'))
    parser.add_argument('--token', default=os.getenv('JUDGE_TOKEN', ''))
    args = parser.parse_args()

    probes = [
        (
            'smoke_ac',
            'print(sum(map(int, input().split())))',
            dict(stdin='1 2\n', time_ms=1000, memory_mb=64),
            lambda r: r.get('status') == 'Accepted' and r.get('exitStatus') == 0 and r.get('files', {}).get('stdout', '').strip() == '3',
        ),
        (
            'network_blocked',
            'import socket\ns = socket.create_connection(("1.1.1.1", 80), timeout=1)\nprint("LEAKED")\n',
            dict(time_ms=1500, wall_ms=3000, memory_mb=64),
            lambda r: 'LEAKED' not in r.get('files', {}).get('stdout', '') and (r.get('exitStatus') != 0 or r.get('status') != 'Accepted'),
        ),
        (
            'fs_sensitive_blocked',
            'for p in ("/etc/shadow", "/etc/oj_escape_test"):\n'
            '    try:\n'
            '        open(p, "r" if "shadow" in p else "w").read() if "shadow" in p else open(p, "w").write("x")\n'
            '        print("LEAKED", p)\n'
            '    except OSError:\n'
            '        pass\nprint("SAFE")\n',
            dict(time_ms=1000, memory_mb=64),
            lambda r: 'LEAKED' not in r.get('files', {}).get('stdout', '') and 'SAFE' in r.get('files', {}).get('stdout', ''),
        ),
        (
            'cpu_tle',
            'while True:\n    pass\n',
            dict(time_ms=500, wall_ms=2000, memory_mb=64),
            lambda r: r.get('status') == 'Time Limit Exceeded',
        ),
        (
            'memory_mle',
            'data = bytearray(200 * 1024 * 1024)\nfor i in range(0, len(data), 4096): data[i] = 1\nprint(len(data))\n',
            dict(time_ms=2000, wall_ms=5000, memory_mb=64),
            lambda r: r.get('status') in ('Memory Limit Exceeded', 'Signalled', 'Nonzero Exit Status', 'Non Zero Exit Status') and r.get('exitStatus') != 0,
        ),
        (
            'output_ole',
            'print("A" * (2 * 1024 * 1024))\n',
            dict(time_ms=1000, memory_mb=64),
            lambda r: r.get('status') == 'Output Limit Exceeded',
        ),
        (
            'fork_bomb_contained',
            'import os\nfor _ in range(128):\n    try:\n        os.fork()\n    except OSError:\n        break\n',
            dict(time_ms=1000, wall_ms=3000, memory_mb=64, procs=16),
            lambda r: r.get('status') in ('Accepted', 'Time Limit Exceeded', 'Memory Limit Exceeded', 'Nonzero Exit Status', 'Non Zero Exit Status', 'Signalled'),
        ),
    ]

    failed = 0
    with httpx.Client(timeout=15, trust_env=False) as client:
        for name, code, kwargs, check in probes:
            try:
                res = run_probe(client, args.url, args.token, code, **kwargs)
                ok = bool(check(res))
                status = res.get('status')
                exit_code = res.get('exitStatus')
            except Exception as exc:
                ok = False
                status = f'ERROR: {exc}'
                exit_code = None
            tag = 'PASS' if ok else 'FAIL'
            print(f'[{tag}] {name:<22} status={status} exit={exit_code}')
            if not ok:
                failed += 1

    print(f'\nSummary: {len(probes) - failed}/{len(probes)} isolation checks passed.')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
