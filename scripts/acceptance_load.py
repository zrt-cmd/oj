"""Replay a paced HTTP workload with isolated student sessions. See docs/TUTOR_ACCEPTANCE.md."""
import argparse
import json
import math
import queue
import sys
import time
import uuid
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

import httpx


ROUTES = ('problems', 'assignments', 'progress', 'lookup')
API = '/api/v1/'


def local_origin(value):
    url = urlparse(value)
    if (url.scheme not in ('http', 'https') or url.hostname not in ('127.0.0.1', 'localhost', '::1')
            or not url.port or url.username or url.password or url.path not in ('', '/') or url.query or url.fragment):
        raise ValueError('Use the explicit loopback origin of the isolated acceptance service or its local tunnel.')
    return value.rstrip('/')


def log(file, data):
    data = {'utc': datetime.now(timezone.utc).isoformat(), **data}
    file.write(json.dumps(data, ensure_ascii=False) + '\n')
    file.flush()


def call(client, base, account, route, timeout):
    start = time.monotonic()
    headers = {'Cookie': f"sessionid={account['sessionid']}; csrftoken={account['csrf']}",
               'X-CSRFToken': account['csrf'], 'Origin': base}
    payload = {'id': str(uuid.uuid4()), 'page': '云码空间'}
    first_ms = None
    requests = 0
    result_status = None
    verdict = None
    try:
        def request(method, path, body=None):
            nonlocal requests, result_status
            requests += 1
            response = client.request(method, base + API + path, headers=headers, json=body)
            result_status = response.status_code
            response.raise_for_status()
            return response.json()

        if route == 'identity':
            body = request('GET', 'session/')
            if (body.get('user') or {}).get('username') != account['username']:
                raise ValueError('wrong_session')
        elif route == 'judge':
            job = request('POST', 'submissions/', {'id': payload['id'], 'problem': account['problem_id'],
                          'assignment': account['assignment_id'], 'language': 'python',
                          'code': 'a, b = map(int, input().split())\nprint(a + b)\n'})
            while job.get('status') in ('queued', 'running') and time.monotonic() - start < timeout:
                time.sleep(0.5)
                job = request('GET', f"submissions/{job['id']}/")
            verdict = job.get('verdict')
            if job.get('status') != 'succeeded' or verdict != 'AC':
                raise ValueError('judge_failed_or_timed_out')
        elif route in ('lookup', 'paid', 'queue_probe'):
            payload['question'] = '我的进度' if route == 'lookup' else '如何检查以下循环的边界？'
            if route in ('paid', 'queue_probe'):
                payload.update(selection='for i in range(3):\n    print(i)', language='python')
            if route == 'queue_probe':
                payload.update(code_revision='a' * 64, attached_revision='b' * 64)
            body = request('POST', 'assistant/messages/', payload)
            while True:
                elapsed = time.monotonic() - start
                if first_ms is None and len((body.get('answer') or '').strip()) >= 12:
                    first_ms = round(elapsed * 1000)
                if body.get('status') == 'succeeded':
                    if not body.get('answer') or (route == 'lookup' and body.get('source') != '平台查询'):
                        raise ValueError('unexpected_answer')
                    if route == 'queue_probe' and (body.get('source') != '材料核对' or
                            (body.get('diagnosis') or {}).get('status') != 'needs_evidence'):
                        raise ValueError('unexpected_answer')
                    if first_ms is None:
                        first_ms = round(elapsed * 1000)
                    break
                if route == 'lookup' or body.get('status') not in ('queued', 'running'):
                    raise ValueError('assistant_failed')
                if elapsed >= timeout:
                    raise ValueError('assistant_deadline')
                time.sleep(0.35)
                body = request('GET', f"assistant/messages/{payload['id']}/")
        else:
            body = request('GET', route + '/')
            if route == 'progress' and 'total' not in body:
                raise ValueError('unexpected_progress')
            if route in ('problems', 'assignments') and not isinstance(body.get('results'), list):
                raise ValueError('unexpected_list')
        error = None
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        error = str(exc) if type(exc) is ValueError and str(exc) in {
            'wrong_session', 'unexpected_answer', 'assistant_failed', 'assistant_deadline',
            'unexpected_progress', 'unexpected_list', 'judge_failed_or_timed_out'} else type(exc).__name__
    return {'route': route, 'ok': error is None, 'elapsed_ms': round((time.monotonic() - start) * 1000),
            'first_text_ms': first_ms, 'requests': requests, 'http_status': result_status, 'verdict': verdict, 'error': error}


def summarize(hist):
    n = hist.total()
    out = {}
    for pct in (50, 95, 99, 100):
        rank = math.ceil(n * pct / 100)
        seen = 0
        out[f'p{pct}'] = None
        for duration, count in sorted(hist.items()):
            seen += count
            if seen >= rank:
                out[f'p{pct}'] = duration
                break
    return out


def run(args, accounts, origin):
    n = args.sessions
    if len(accounts) < n or len({a['username'] for a in accounts[:n]}) != n:
        raise ValueError('Each requested session needs its own synthetic account.')
    accounts = accounts[:n]
    if any(not a['username'].startswith('acceptance_') or not a['sessionid'] or not a['csrf'] for a in accounts):
        raise ValueError('Only named synthetic acceptance sessions may be used.')
    done = queue.Queue()
    busy = set()
    active_users = set()
    counts, failures, latencies, first_text = Counter(), Counter(), {}, {}
    paid, missed, http_requests, late_text, peak_in_flight = 0, 0, 0, 0, 0
    with args.out.open('x', encoding='utf-8') as report, httpx.Client(
            trust_env=False, timeout=httpx.Timeout(args.timeout), follow_redirects=False,
            limits=httpx.Limits(max_connections=args.workers, max_keepalive_connections=args.workers)) as client, ThreadPoolExecutor(max_workers=args.workers) as workers:
        log(report, {'event': 'start', 'sessions': n, 'duration_s': args.duration, 'target_actions_s': args.rps,
                     'concurrency_cap': args.workers, 'paid_every': args.paid_every, 'max_paid': args.max_paid_requests,
                     'first_text_target_ms': args.first_text_target_ms, 'environment': args.environment,
                     'judge_every': args.judge_every, 'queue_probe_every': args.queue_probe_every})
        # Require all identities to exist concurrently before running the workload; cookies are per request.
        def verify(i):
            return i, call(client, origin, accounts[i], 'identity', args.timeout)
        for i, record in workers.map(verify, range(n)):
            if not record['ok']:
                log(report, {'event': 'identity_failed', 'session': i, **record})
                raise ValueError(f'Session identity check failed at synthetic session {i}.')
        log(report, {'event': 'identities_verified', 'sessions': n})
        deadline_actions = math.ceil(args.duration * args.rps)
        start = time.monotonic()

        def collect():
            nonlocal http_requests, late_text
            while not done.empty():
                i, future = done.get()
                busy.remove(i)
                record = future.result()
                route = record['route']
                counts[route] += 1
                active_users.add(i)
                http_requests += record['requests']
                if not record['ok']:
                    failures[route] += 1
                latencies.setdefault(route, Counter())[record['elapsed_ms']] += 1
                if record['first_text_ms'] is not None:
                    first_text.setdefault(route, Counter())[record['first_text_ms']] += 1
                if route == 'paid' and (record['first_text_ms'] is None or record['first_text_ms'] > args.first_text_target_ms):
                    late_text += 1
                log(report, {'event': 'action', 'session': i, **record})

        for seq in range(deadline_actions):
            target = start + seq / args.rps
            time.sleep(max(0, target - time.monotonic()))
            collect()
            i = seq % n
            if time.monotonic() - target > 1 / args.rps or i in busy or len(busy) >= args.workers:
                missed += 1
                log(report, {'event': 'missed_slot', 'sequence': seq, 'session': i})
                continue
            route = ROUTES[(i + seq // n) % len(ROUTES)]
            if args.paid_every and (seq + 1) % args.paid_every == 0 and paid < args.max_paid_requests:
                route = 'paid'
                paid += 1
            elif args.judge_every and (seq + 1) % args.judge_every == 0:
                route = 'judge'
            elif args.queue_probe_every and (seq + 1) % args.queue_probe_every == 0:
                route = 'queue_probe'
            busy.add(i)
            peak_in_flight = max(peak_in_flight, len(busy))
            future = workers.submit(call, client, origin, accounts[i], route, args.timeout)
            future.add_done_callback(lambda f, account_index=i: done.put((account_index, f)))
        time.sleep(max(0, start + args.duration - time.monotonic()))
        while busy:
            collect()
            if busy:
                time.sleep(0.02)
        elapsed = time.monotonic() - start
        summary = {'event': 'summary', 'elapsed_s': round(elapsed, 3), 'verified_sessions': n,
                   'active_sessions': len(active_users), 'actions': dict(counts), 'failed': dict(failures),
                   'peak_dispatched_actions_in_flight': peak_in_flight,
                   'missed_slots': missed, 'http_requests': http_requests, 'realized_actions_s': round(counts.total() / elapsed, 3),
                   'environment': args.environment, 'first_text_target_ms': args.first_text_target_ms,
                   'paid_sent': paid, 'paid_missing_or_over_target': late_text,
                   'latency_ms': {k: summarize(v) for k, v in latencies.items()},
                   'first_text_ms': {k: summarize(v) for k, v in first_text.items()}}
        log(report, summary)
        print(json.dumps(summary, ensure_ascii=False))
        return 1 if failures or missed or late_text or len(active_users) < n else 0


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sessions', type=int, default=300)
    parser.add_argument('--duration', type=float, default=60, help='seconds; 259200 for 72 hours')
    parser.add_argument('--rps', type=float, default=10, help='scheduled business actions per second')
    parser.add_argument('--workers', type=int, default=16)
    parser.add_argument('--timeout', type=float, default=30)
    parser.add_argument('--paid-every', type=int, default=0)
    parser.add_argument('--max-paid-requests', type=int, default=0)
    parser.add_argument('--judge-every', type=int, default=0)
    parser.add_argument('--queue-probe-every', type=int, default=0)
    parser.add_argument('--first-text-target-ms', type=int, default=3000)
    parser.add_argument('--out', type=Path, required=True, help='new JSONL file for sanitized evidence')
    return parser


def validate(args):
    if min(args.sessions, args.duration, args.rps, args.workers, args.timeout, args.first_text_target_ms) <= 0:
        raise ValueError('Sessions, duration, rate, concurrency and timeout must be positive.')
    if min(args.paid_every, args.max_paid_requests) < 0 or bool(args.paid_every) != bool(args.max_paid_requests):
        raise ValueError('Paid calls require both --paid-every N and --max-paid-requests N.')
    if min(args.judge_every, args.queue_probe_every) < 0:
        raise ValueError('--judge-every and --queue-probe-every must be nonnegative.')


if __name__ == '__main__':
    parser = arguments()
    parser.add_argument('--sessions-file', type=Path, required=True)
    parser.add_argument('--base-url', required=True)
    parser.add_argument('--environment', choices=['isolated-staging-real', 'isolated-staging-simulated'], required=True)
    args = parser.parse_args()
    validate(args)
    fixture = json.loads(args.sessions_file.read_text(encoding='utf-8'))
    origin = local_origin(args.base_url)
    if fixture['purpose'] != 'isolated-tutor-acceptance' or local_origin(fixture['origin']) != origin:
        parser.error('Fixture must belong to this isolated acceptance origin.')
    sys.exit(run(args, fixture['accounts'], origin))
