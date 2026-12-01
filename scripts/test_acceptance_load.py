import json
import unittest
from unittest.mock import patch

import httpx
from acceptance_load import call


class LoadPathTests(unittest.TestCase):
    def setUp(self):
        self.origin = 'http://127.0.0.1:18850'
        self.account = {'username': 'acceptance_0001', 'sessionid': 'test', 'csrf': 'a' * 32,
                        'problem_id': 7, 'assignment_id': 9}

    @patch('acceptance_load.time.sleep')
    def test_judge_waits_for_ac_and_reports_wa(self, _):
        for verdict in ('AC', 'WA'):
            def handler(req):
                if req.method == 'POST':
                    self.assertEqual(req.url.path, '/api/v1/submissions/')
                    body = json.loads(req.content)
                    self.assertEqual((body['problem'], body['assignment'], body['language']), (7, 9, 'python'))
                    return httpx.Response(201, json={'id': body['id'], 'status': 'queued'})
                return httpx.Response(200, json={'status': 'succeeded', 'verdict': verdict})
            with httpx.Client(transport=httpx.MockTransport(handler)) as client:
                row = call(client, self.origin, self.account, 'judge', 2)
                self.assertEqual((row['ok'], row['verdict'], row['requests']), (verdict == 'AC', verdict, 2))

    @patch('acceptance_load.time.sleep')
    def test_queue_probe_checks_worker_result(self, _):
        def handler(req):
            if req.method == 'POST':
                body = json.loads(req.content)
                self.assertNotEqual(body['code_revision'], body['attached_revision'])
                return httpx.Response(202, json={'id': body['id'], 'status': 'queued'})
            return httpx.Response(200, json={'status': 'succeeded', 'source': '材料核对', 'answer': '请提供最新选区。',
                                             'diagnosis': {'status': 'needs_evidence'}})
        with httpx.Client(transport=httpx.MockTransport(handler)) as client:
            row = call(client, self.origin, self.account, 'queue_probe', 2)
            self.assertTrue(row['ok'])
            self.assertEqual(row['requests'], 2)
