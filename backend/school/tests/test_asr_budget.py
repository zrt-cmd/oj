import io
import json
import wave
import time
from uuid import uuid4
import redis
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import MagicMock, patch

import httpx
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import DatabaseError, connections
from django.test import TestCase, TransactionTestCase, override_settings
from rest_framework.test import APIClient

from school.ai import BASE_URL, MODEL, SchoolLookup, flash_reply, generate_guidance
from school.budget import BudgetExhausted, FLASH_HOLD, LIMIT, ModelUnavailable, reserve
from school.models import AIBudget, User
from school.transcription import AUDIO_TTL, RESULT_TTL, process_recording, read_audio, recognise
from school.media_store import exchange as private_exchange


def wav_bytes(frames=1600):
    output = io.BytesIO()
    with wave.open(output, 'wb') as recording:
        recording.setparams((1, 2, 16000, frames, 'NONE', 'not compressed'))
        recording.writeframes(b'\x00\x00' * frames)
    return output.getvalue()


@override_settings(AI_PROVIDER='deepseek', AI_BASE_URL=BASE_URL, AI_MODEL=MODEL, AI_API_KEY='fake')
class SpeechBudgetTests(TestCase):
    def setUp(self):
        AIBudget.objects.update_or_create(id=1, defaults={'reserved_or_spent': 0})
        self.client = APIClient()
        self.user = User.objects.create_user('speaker')

    def spent(self):
        return AIBudget.objects.get(pk=1).reserved_or_spent

    def test_format_before_queue_and_permissions(self):
        url = '/api/v1/assistant/transcribe/'
        self.assertEqual(self.client.post(url).status_code, 403)
        self.client.force_authenticate(self.user)
        with patch('school.transcription.exchange') as exchange:
            self.assertEqual(self.client.post(url, {'file': SimpleUploadedFile('f.wav', b'junk')}).status_code, 400)
            self.assertEqual(self.client.post(url).status_code, 400)
            with self.assertRaises(ValueError):
                read_audio(wav_bytes(16000 * 31))
            exchange.assert_not_called()

    def test_owner_polling_is_nonblocking_and_raw_audio_is_consumed_once(self):
        self.client.force_authenticate(self.user)
        store = MagicMock()
        pipe = store.pipeline.return_value.__enter__.return_value
        with patch('school.transcription.exchange') as exchange, patch('school.tasks.transcribe_recording.apply_async') as task:
            exchange.return_value.__enter__.return_value = store
            response = self.client.post('/api/v1/assistant/transcribe/', {'file': SimpleUploadedFile('a.wav', wav_bytes())})
            self.assertEqual(response.status_code, 202)
            self.assertEqual(response.data['status'], 'queued')
            ident = response.data['id']
            task.assert_called_once_with(args=[ident], queue='ai', expires=AUDIO_TTL, retry=False)
            store.blpop.assert_not_called()
            state = json.loads(pipe.setex.call_args.args[2])
            self.assertEqual(state['owner'], self.user.pk)
            store.get.return_value = json.dumps(state)
            path = f'/api/v1/assistant/transcribe/{ident}/'
            self.assertEqual(self.client.get(path).data['status'], 'queued')
            self.client.force_authenticate(User.objects.create_user('another'))
            self.assertEqual(self.client.get(path).status_code, 404)
            self.client.force_authenticate(self.user)
            claim = pipe.get.return_value.getdel.return_value.execute
            claim.side_effect = [(json.dumps(state), wav_bytes()), (json.dumps(state), None)]
            with patch('school.transcription.recognise', return_value='循环问题') as upstream:
                process_recording(ident)
                process_recording(ident)
                upstream.assert_called_once_with(wav_bytes())
            self.assertEqual(store.set.call_args.kwargs, {'ex': RESULT_TTL, 'xx': True})
            store.get.return_value = store.set.call_args.args[1]
            result = self.client.get(path)
            self.assertEqual(result.data, {'id': ident, 'status': 'succeeded', 'text': '循环问题'})
            self.assertIn('no-store', result['Cache-Control'])
            self.assertEqual(self.client.get(path).data, result.data)
            self.client.force_authenticate(User.objects.create_user('another2'))
            self.assertEqual(self.client.get(path).status_code, 404)
            self.client.force_authenticate(self.user)
            store.get.return_value = json.dumps({**state, 'queue_until': time.time() - 1})
            self.assertEqual(self.client.get(path).status_code, 504)
            store.get.return_value = None
            self.assertEqual(self.client.get(path).status_code, 404)

    def test_unavailable_storage_and_publish_failure(self):
        self.client.force_authenticate(self.user)
        post = '/api/v1/assistant/transcribe/'
        with override_settings(ASSISTANT_MEDIA_REDIS_URL=''), patch('redis.Redis.from_url') as factory:
            self.assertEqual(self.client.post(post, {'file': SimpleUploadedFile('x', wav_bytes())}).status_code, 503)
            self.assertEqual(self.client.get(post+str(uuid4())+'/').status_code, 503)
            factory.assert_not_called()
        with patch('school.transcription.exchange') as cache, patch('school.tasks.transcribe_recording.apply_async',
                                                                   side_effect=OSError('broker')):
            store = cache.return_value.__enter__.return_value
            self.assertEqual(self.client.post(post, {'file': SimpleUploadedFile('x', wav_bytes())}).status_code, 503)
            store.delete.assert_called_once()

    @override_settings(ASSISTANT_MEDIA_REDIS_URL='redis://fixture:6379/0')
    def test_upload_rejects_durable_or_unverifiable_redis(self):
        with patch('redis.Redis.from_url') as connect:
            store = connect.return_value.__enter__.return_value
            for bad in ({'save': '', 'appendonly': 'yes'}, {'save': '60 1', 'appendonly': 'no'}, {}):
                store.config_get.return_value = bad
                with self.assertRaises(redis.RedisError), private_exchange():
                    self.fail('should not yield storage')
            store.config_get.return_value = {'save': '', 'appendonly': 'no'}
            with private_exchange() as verified:
                self.assertIs(verified, store)

    def test_shared_cap_blocks_audio_and_all_chat_paths_before_network(self):
        AIBudget.objects.update(reserved_or_spent=LIMIT)
        with patch('httpx.Client') as http:
            for call in (lambda: recognise(wav_bytes()), lambda: flash_reply({'question': 'test'}),
                         lambda: flash_reply({}, image='data:image/png;base64,test', progress=lambda _: None)):
                with self.assertRaises(BudgetExhausted):
                    call()
            hint = MagicMock()
            hint.submission.snapshot = {'statement': 'sample'}
            hint.submission.code, hint.submission.language, hint.submission.verdict = '1', 'python', 'WA'
            hint.level, hint.question = 1, 'why'
            with self.assertRaises(BudgetExhausted):
                generate_guidance(hint)
            http.assert_not_called()

    def test_asr_uses_official_endpoint_and_charges_even_on_unknown_outcome(self):
        raw = wav_bytes() + b'unused-trailing-metadata'
        with patch('httpx.Client') as http:
            post = http.return_value.__enter__.return_value.post
            post.return_value.json.return_value = {'text': '请解释循环'}
            self.assertEqual(recognise(raw), '请解释循环')
            self.assertEqual(post.call_args.args[0], BASE_URL + '/v1/tools/asr')
            self.assertEqual(post.call_args.kwargs['files']['file'][1], wav_bytes())
            post.side_effect = httpx.ReadTimeout('unconfirmed')
            with self.assertRaises(ModelUnavailable):
                recognise(raw)
        self.assertEqual(self.spent(), 2 * 217)

    def test_flash_usage_and_uncertain_failures(self):
        with patch('httpx.Client') as http:
            stream = http.return_value.__enter__.return_value.stream
            response = stream.return_value.__enter__.return_value
            response.status_code = 200
            response.json.return_value = {'usage': {'prompt_tokens': 50, 'completion_tokens': 20},
                                          'choices': [{'message': {'content': '答复'}}]}
            self.assertEqual(flash_reply({}), '答复')
            self.assertEqual(self.spent(), 50*2 + 20*8)
            response.iter_lines.return_value = [
                'data: '+json.dumps({'choices': [{'delta': {'tool_calls': [{'index': 0, 'function':
                    {'name': 'school_lookup', 'arguments': '{"topic":"classes"}'}}]}, 'finish_reason': 'tool_calls'}]}),
                'data: '+json.dumps({'usage': {'prompt_tokens': 50, 'completion_tokens': 20}, 'choices': []}),
                'data: [DONE]']
            with self.assertRaises(SchoolLookup):
                flash_reply({}, progress=lambda _: None, allow_lookup=True)
            self.assertEqual(self.spent(), 2*(50*2 + 20*8))
            stream.side_effect = httpx.ReadTimeout('unknown')
            with self.assertRaises(ModelUnavailable):
                flash_reply({})
        self.assertEqual(self.spent(), FLASH_HOLD + 2*(50*2 + 20*8))

    def test_usage_at_stop_chunk_and_incomplete_new_tokens(self):
        with patch('httpx.Client') as http:
            response = http.return_value.__enter__.return_value.stream.return_value.__enter__.return_value
            response.status_code = 200
            data = {'choices': [{'delta': {'content': 'hello'}, 'finish_reason': 'stop'}],
                    'usage': {'prompt_tokens': 10, 'completion_tokens': 3}}
            response.iter_lines.return_value = ['data: '+json.dumps(data), 'data: [DONE]']
            self.assertEqual(flash_reply({}, progress=lambda _: None), 'hello')
            self.assertEqual(self.spent(), 44)
            data['choices'][0]['finish_reason'] = None
            more = {'choices': [{'delta': {'content': '!'}, 'finish_reason': 'stop'}], 'usage': None}
            response.iter_lines.return_value = ['data: '+json.dumps(data), 'data: '+json.dumps(more), 'data: [DONE]']
            self.assertEqual(flash_reply({}, progress=lambda _: None), 'hello!')
            self.assertEqual(self.spent(), 44 + FLASH_HOLD)


class ConcurrentSpendTests(TransactionTestCase):
    def test_only_one_concurrent_caller_can_take_remaining_credit(self):
        AIBudget.objects.update_or_create(pk=1, defaults={'reserved_or_spent': LIMIT-217})
        ready = Barrier(4)

        def attempt(_):
            ready.wait()
            try:
                reserve(217)
                return True
            except (BudgetExhausted, DatabaseError):
                return False
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sum(pool.map(attempt, range(4))), 1)
        self.assertEqual(AIBudget.objects.get(pk=1).reserved_or_spent, LIMIT)
