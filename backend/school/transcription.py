"""Short-lived ASR handoff; only the AI worker has the provider credential."""
import io
import json
import time
import wave
from uuid import uuid4

import httpx
import redis
from kombu.exceptions import OperationalError
from django.conf import settings
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView

from .ai import BASE_URL, provider_headers
from .media_store import exchange
from .budget import BudgetExhausted, ModelUnavailable, reserve


MAX_BYTES = 1_000_000
MAX_SECONDS = 30
AUDIO_TTL = 20
JOB_TTL = 90
RESULT_TTL = 45


def read_audio(raw):
    """Re-encode the declared PCM frames so trailing or secondary chunks cannot be billed."""
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError('请选择 1 MB 以内的 WAV 录音。')
    try:
        with wave.open(io.BytesIO(raw), 'rb') as wav:
            channels, width, rate, frames, compression, _ = wav.getparams()
            if (channels not in (1, 2) or width != 2 or compression != 'NONE'
                    or rate not in (8000, 16000, 22050, 24000, 32000, 44100, 48000)
                    or not 0 < frames <= rate * MAX_SECONDS):
                raise ValueError('请使用 30 秒以内的 16 位 PCM WAV 录音。')
            samples = wav.readframes(frames)
            if len(samples) != frames * channels * width:
                raise ValueError('WAV 录音不完整。')
    except (wave.Error, EOFError) as exc:
        raise ValueError('无法读取 WAV 录音。') from exc
    output = io.BytesIO()
    with wave.open(output, 'wb') as clean:
        clean.setparams((channels, width, rate, frames, 'NONE', 'not compressed'))
        clean.writeframes(samples)
    return output.getvalue(), (frames + rate - 1) // rate


def recognise(raw):
    audio, seconds = read_audio(raw)
    headers = provider_headers()
    # List price 0.78 CNY/hour; round both seconds and micro-yuan upward, even on failure.
    reserve((seconds * 780_000 + 3599) // 3600)
    try:
        with httpx.Client(timeout=httpx.Timeout(17, connect=4), trust_env=False) as client:
            response = client.post(BASE_URL + '/v1/tools/asr', headers=headers,
                                   files={'file': ('question.wav', audio, 'audio/wav')})
            response.raise_for_status()
            text = response.json()['text']
            if not isinstance(text, str) or not text.strip():
                raise ModelUnavailable('没有识别到有效语音，可以重新录音或输入文字。')
            return text.strip()
    except (httpx.HTTPError, TypeError, KeyError, ValueError) as exc:
        raise ModelUnavailable('DeepSeek 语音识别暂不可用，可以重新录音或输入文字。') from exc


def process_recording(identifier):
    job_key = 'asr:job:' + identifier
    with exchange() as store:
        with store.pipeline() as pipe:
            job, raw = pipe.get(job_key).getdel('asr:audio:' + identifier).execute()
        if not job or not raw:
            return
        state = json.loads(job)
        state['status'] = 'running'
        if not store.set(job_key, json.dumps(state), ex=JOB_TTL, xx=True):
            return
        try:
            state.update(status='succeeded', text=recognise(raw))
        except BudgetExhausted as exc:
            state.update(status='failed', error=str(exc), code=429)
        except (ModelUnavailable, ValueError) as exc:
            state.update(status='failed', error=str(exc), code=503)
        store.set(job_key, json.dumps(state), ex=RESULT_TTL, xx=True)


def private_response(data, status=200):
    return Response(data, status=status, headers={'Cache-Control': 'no-store, private'})


class TranscribeView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'hint'

    def post(self, request):
        from .tasks import transcribe_recording

        if settings.AI_PROVIDER != 'deepseek':
            return private_response({'detail': '语音识别尚未启用。'}, 503)
        upload = request.FILES.get('file')
        try:
            audio, _ = read_audio(upload.read(MAX_BYTES + 1) if upload else b'')
        except ValueError as exc:
            raise ValidationError({'file': str(exc)}) from exc
        identifier = str(uuid4())
        audio_key, job_key = 'asr:audio:' + identifier, 'asr:job:' + identifier
        state = {'owner': request.user.pk, 'status': 'queued', 'queue_until': time.time() + AUDIO_TTL}
        try:
            with exchange() as store:
                try:
                    with store.pipeline() as pipe:
                        pipe.setex(job_key, JOB_TTL, json.dumps(state)).setex(audio_key, AUDIO_TTL, audio).execute()
                    transcribe_recording.apply_async(args=[identifier], queue='ai', expires=AUDIO_TTL, retry=False)
                except (OperationalError, redis.RedisError, OSError):
                    store.delete(audio_key, job_key)
                    raise
        except (OperationalError, redis.RedisError, OSError):
            return private_response({'detail': '语音识别队列暂不可用，可改为文字提问。'}, 503)
        return private_response({'id': identifier, 'status': 'queued'}, 202)


class TranscriptionResult(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        try:
            with exchange() as store:
                raw = store.get('asr:job:' + str(pk))
        except (redis.RedisError, OSError):
            return private_response({'detail': '转写暂不可用，可改为文字提问。'}, 503)
        state = json.loads(raw) if raw else None
        if not state or state['owner'] != request.user.pk:
            return private_response({'detail': '转写记录不存在或已过期。'}, 404)
        if state['status'] == 'queued' and time.time() >= state['queue_until']:
            return private_response({'status': 'failed', 'detail': '语音识别等待超时，请重新录音。'}, 504)
        if state['status'] == 'failed':
            return private_response({'status': 'failed', 'detail': state['error']}, state['code'])
        result = {'id': str(pk), 'status': state['status']}
        if state['status'] == 'succeeded':
            result['text'] = state['text']
        return private_response(result)
