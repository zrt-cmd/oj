#!/usr/bin/env python3
"""Async load test for OJ API submission pipeline or direct go-judge sandbox throughput."""
import argparse
import asyncio
import os
import statistics
import sys
import time
import uuid
import httpx


def percentile(values, pct):
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return ordered[idx]


async def bench_sandbox(url, token, total_requests, concurrency):
    headers = {'Authorization': f'Bearer {token}'} if token else {}
    payload = {
        'cmd': [{
            'args': ['/usr/local/bin/python3', '-I', '-B', 'main.py'],
            'env': ['PATH=/usr/local/bin:/usr/bin:/bin', 'LANG=C.UTF-8', 'HOME=/w', 'TMPDIR=/tmp'],
            'files': [{'content': '12 30\n'}, {'name': 'stdout', 'max': 65536}, {'name': 'stderr', 'max': 16384}],
            'cpuLimit': 1_000_000_000, 'clockLimit': 5_000_000_000,
            'memoryLimit': 64 * 1024 * 1024, 'procLimit': 16,
            'copyIn': {'main.py': {'content': 'print(sum(map(int, input().split())))'}},
            'copyOut': ['stdout', 'stderr'],
        }]
    }
    sem = asyncio.Semaphore(concurrency)
    latencies = []
    ok_count = 0
    err_count = 0

    async with httpx.AsyncClient(timeout=30, trust_env=False) as client:
        async def one():
            nonlocal ok_count, err_count
            async with sem:
                t0 = time.monotonic()
                try:
                    resp = await client.post(url.rstrip('/') + '/run', json=payload, headers=headers)
                    resp.raise_for_status()
                    data = resp.json()[0]
                    if data.get('status') == 'Accepted' and data.get('files', {}).get('stdout', '').strip() == '42':
                        ok_count += 1
                    else:
                        err_count += 1
                except Exception:
                    err_count += 1
                latencies.append((time.monotonic() - t0) * 1000)

        t_start = time.monotonic()
        await asyncio.gather(*(one() for _ in range(total_requests)))
        elapsed = time.monotonic() - t_start

    return elapsed, ok_count, err_count, latencies


async def bench_api(base_url, username, password, problem_id, total_requests, concurrency, language, code):
    sem = asyncio.Semaphore(concurrency)
    latencies = []
    ok_count = 0
    err_count = 0

    async with httpx.AsyncClient(base_url=base_url.rstrip('/'), timeout=30, trust_env=False) as client:
        sess = await client.get('/api/v1/session/')
        sess.raise_for_status()
        csrf = sess.json()['csrfToken']
        login = await client.post(
            '/api/v1/login/',
            json={'username': username, 'password': password},
            headers={'X-CSRFToken': csrf, 'Referer': base_url},
        )
        login.raise_for_status()
        csrf = login.json()['csrfToken']

        async def one():
            nonlocal ok_count, err_count
            async with sem:
                t0 = time.monotonic()
                try:
                    sub_id = str(uuid.uuid4())
                    resp = await client.post(
                        '/api/v1/submissions/',
                        json={'id': sub_id, 'problem': problem_id, 'language': language, 'code': code},
                        headers={'X-CSRFToken': csrf, 'Referer': base_url},
                    )
                    if resp.status_code not in (200, 201, 202):
                        err_count += 1
                        latencies.append((time.monotonic() - t0) * 1000)
                        return
                    for _ in range(120):
                        poll = await client.get(f'/api/v1/submissions/{sub_id}/')
                        poll.raise_for_status()
                        body = poll.json()
                        if body['status'] in ('succeeded', 'failed', 'cancelled'):
                            if body['status'] == 'succeeded' and body.get('verdict') == 'AC':
                                ok_count += 1
                            else:
                                err_count += 1
                            break
                        await asyncio.sleep(0.25)
                    else:
                        err_count += 1
                except Exception:
                    err_count += 1
                latencies.append((time.monotonic() - t0) * 1000)

        t_start = time.monotonic()
        await asyncio.gather(*(one() for _ in range(total_requests)))
        elapsed = time.monotonic() - t_start

    return elapsed, ok_count, err_count, latencies


def main():
    parser = argparse.ArgumentParser(description='Load test OJ judging pipeline or go-judge directly.')
    parser.add_argument('--mode', choices=['api', 'sandbox'], default='sandbox')
    parser.add_argument('--requests', type=int, default=50)
    parser.add_argument('--concurrency', type=int, default=10)
    parser.add_argument('--judge-url', default=os.getenv('JUDGE_URL', 'http://127.0.0.1:5050'))
    parser.add_argument('--judge-token', default=os.getenv('JUDGE_TOKEN', ''))
    parser.add_argument('--base-url', default='http://127.0.0.1:8080')
    parser.add_argument('--username', default='student')
    parser.add_argument('--password', default=os.getenv('DEMO_PASSWORD', ''))
    parser.add_argument('--problem', type=int, default=1)
    parser.add_argument('--language', default='python')
    parser.add_argument('--code', default='print(sum(map(int, input().split())))')
    args = parser.parse_args()

    if args.mode == 'sandbox':
        elapsed, ok_count, err_count, latencies = asyncio.run(
            bench_sandbox(args.judge_url, args.judge_token, args.requests, args.concurrency)
        )
    else:
        if not args.password:
            sys.exit('API mode requires --password or DEMO_PASSWORD env.')
        elapsed, ok_count, err_count, latencies = asyncio.run(
            bench_api(args.base_url, args.username, args.password, args.problem,
                      args.requests, args.concurrency, args.language, args.code)
        )

    rps = args.requests / elapsed if elapsed > 0 else 0.0
    print(f'Mode:        {args.mode}')
    print(f'Requests:    {args.requests} (concurrency={args.concurrency})')
    print(f'Elapsed:     {elapsed:.2f}s | Throughput: {rps:.2f} req/s')
    print(f'AC/OK:       {ok_count} | Errors/Non-AC: {err_count}')
    if latencies:
        print(f'Latency ms:  avg={statistics.mean(latencies):.1f} '
              f'p50={percentile(latencies, 50):.1f} '
              f'p95={percentile(latencies, 95):.1f} '
              f'p99={percentile(latencies, 99):.1f} '
              f'max={max(latencies):.1f}')
    sys.exit(1 if err_count else 0)


if __name__ == '__main__':
    main()
