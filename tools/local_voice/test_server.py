"""Regression tests for dual-mode voice assistant: cloud OpenAI-compatible mode, disabled 503 status,
0-cost silence filter, <=15s audio cap, Origin/Host checks, and daily budget locks."""
from array import array
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch
from io import BytesIO
import urllib.error
import urllib.request

from tools.local_voice import server as voice_server


class _FakeCloudHandler(BaseHTTPRequestHandler):
    asr_calls = 0
    llm_calls = 0
    last_llm_payload = None

    def log_message(self, *args):
        pass

    def do_POST(self):
        auth = self.headers.get("Authorization", "")
        if auth != "Bearer test-cloud-key":
            self.send_response(401)
            self.end_headers()
            return
        size = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(size)
        if self.path == "/v1/audio/transcriptions":
            type(self).asr_calls += 1
            assert b"SenseVoiceSmall" in raw and b"RIFF" in raw
            body = json.dumps({"text": "C++ 里面的 vector 为什么越界？"}, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.path == "/v1/chat/completions":
            type(self).llm_calls += 1
            type(self).last_llm_payload = json.loads(raw.decode("utf-8"))
            chunks = [
                'data: {"choices":[{"delta":{"content":"请先检查循环条件是否写成了 `i <= a.size()`。"}}]}\n\n',
                'data: {"choices":[{"delta":{"content":"试着用长度为 1 的样例走一遍下标变化。"}}]}\n\n',
                "data: [DONE]\n\n",
            ]
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.end_headers()
            for chunk in chunks:
                self.wfile.write(chunk.encode("utf-8"))
                self.wfile.flush()
            return
        self.send_error(404)


def _tone_pcm(seconds: float = 0.5, amplitude: int = 4000) -> bytes:
    count = int(16000 * seconds)
    samples = array("h", (int(amplitude * math.sin(2 * math.pi * 440 * i / 16000)) for i in range(count)))
    return samples.tobytes()


class VoiceServerTests(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        _FakeCloudHandler.asr_calls = 0
        _FakeCloudHandler.llm_calls = 0
        _FakeCloudHandler.last_llm_payload = None

        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        self.cloud = ThreadingHTTPServer(("127.0.0.1", 0), _FakeCloudHandler)
        self.cloud_port = self.cloud.server_address[1]
        self.cloud_thread = threading.Thread(target=self.cloud.serve_forever, daemon=True)
        self.cloud_thread.start()

    def tearDown(self):
        self.cloud.shutdown()
        self.cloud.server_close()
        self.tmpdir.cleanup()

    def _start_voice(self, engines, asr_limit=3, llm_limit=3, rpm_limit=30):
        budget = voice_server.BudgetGuard(
            Path(self.tmpdir.name) / "quota.json",
            asr_limit=asr_limit,
            llm_limit=llm_limit,
            rpm_limit=rpm_limit,
        )
        srv = voice_server.create_server("127.0.0.1", 0, engines=engines, budget=budget)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        return f"http://127.0.0.1:{srv.server_address[1]}"

    def _post(self, base: str, path: str, data, raw: bool = False, origin: str | None = "auto"):
        body = data if raw else json.dumps(data, ensure_ascii=False).encode("utf-8")
        headers = {"Content-Type": "application/octet-stream" if raw else "application/json"}
        if origin == "auto":
            headers["Origin"] = base
        elif origin is not None:
            headers["Origin"] = origin
        req = urllib.request.Request(f"{base}{path}", data=body, method="POST", headers=headers)
        return self.opener.open(req, timeout=10)

    def test_disabled_provider_returns_explicit_503_never_fake_success(self):
        base = self._start_voice(voice_server.DisabledEngine("未配置密钥"))
        with self.opener.open(f"{base}/health", timeout=5) as res:
            health = json.loads(res.read().decode("utf-8"))
        self.assertFalse(health["ready"])
        self.assertEqual(health["mode"], "disabled")

        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self._post(base, "/answer", {"turns": [{"role": "user", "content": "你好"}]})
        self.assertEqual(ctx.exception.code, 503)

    def test_origin_guard_and_audio_cap(self):
        base = self._start_voice(voice_server.DisabledEngine("未配置"))
        with self.assertRaises(urllib.error.HTTPError) as no_origin:
            self._post(base, "/listen", _tone_pcm(), raw=True, origin=None)
        self.assertEqual(no_origin.exception.code, 403)

        too_long = bytes(voice_server.MAX_AUDIO_BYTES + 2000)
        with self.assertRaises(urllib.error.HTTPError) as too_big:
            self._post(base, "/listen", too_long, raw=True)
        self.assertEqual(too_big.exception.code, 413)

    def test_cloud_asr_silence_zero_cost_llm_streaming_and_budget_lock(self):
        env_patch = {
            "VOICE_API_BASE": f"http://127.0.0.1:{self.cloud_port}/v1",
            "VOICE_API_KEY": "test-cloud-key",
            "VOICE_ASR_MODEL": "FunAudioLLM/SenseVoiceSmall",
            "VOICE_LLM_MODEL": "Qwen/Qwen2.5-Coder-7B-Instruct",
        }
        old = {k: os.environ.get(k) for k in env_patch}
        os.environ.update(env_patch)
        try:
            engines = voice_server.CloudEngines()
        finally:
            for k, v in old.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

        self.assertTrue(engines.ready)
        self.assertTrue(engines.vision_ready)
        base = self._start_voice(engines, asr_limit=1, llm_limit=2)

        # 1. Silent audio must be filtered locally without hitting cloud API or consuming quota
        with self._post(base, "/listen", bytes(16000), raw=True) as quiet_res:
            quiet_data = json.loads(quiet_res.read().decode("utf-8"))
        self.assertEqual(quiet_data["text"], "")
        self.assertEqual(quiet_data["filtered"], "silence")
        self.assertEqual(_FakeCloudHandler.asr_calls, 0)
        self.assertEqual(quiet_data["quota"]["asr_used"], 0)

        # 2. Voiced audio hits cloud SenseVoiceSmall once and consumes 1 ASR quota
        with self._post(base, "/listen", _tone_pcm(0.5), raw=True) as asr_res:
            asr_data = json.loads(asr_res.read().decode("utf-8"))
        self.assertIn("vector", asr_data["text"])
        self.assertEqual(_FakeCloudHandler.asr_calls, 1)
        self.assertEqual(asr_data["quota"]["asr_remaining"], 0)

        # 3. Second voiced audio exceeds daily ASR limit -> HTTP 429 budget lock
        with self.assertRaises(urllib.error.HTTPError) as asr_cap:
            self._post(base, "/listen", _tone_pcm(0.5), raw=True)
        self.assertEqual(asr_cap.exception.code, 429)
        self.assertEqual(_FakeCloudHandler.asr_calls, 1)

        # 4. Cloud LLM streams NDJSON sentences and includes optional code snippet
        with self._post(
            base,
            "/answer",
            {
                "turns": [{"role": "user", "content": asr_data["text"]}],
                "code": "for (int i = 0; i <= a.size(); ++i) cout << a[i];",
            },
        ) as llm_res:
            packets = [json.loads(line.decode("utf-8")) for line in llm_res if line.strip()]
        full_reply = "".join(p.get("text", "") for p in packets)
        self.assertIn("a.size()", full_reply)
        self.assertTrue(packets[-1].get("done"))
        self.assertIn("a.size()", _FakeCloudHandler.last_llm_payload["messages"][-1]["content"])

        # 5. Cloud mode disables paid server TTS (HTTP 501)
        with self.assertRaises(urllib.error.HTTPError) as tts_res:
            self._post(base, "/speak", {"text": "测试"})
        self.assertEqual(tts_res.exception.code, 501)

        # 6. Multimodal screen-share frame routes to VLM with OpenAI image_url content blocks
        fake_jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/"
        with self._post(
            base,
            "/answer",
            {
                "turns": [{"role": "user", "content": "你看我屏幕上第 3 行为什么报错？"}],
                "image": fake_jpeg,
                "visual_source": "screen",
            },
        ) as vlm_res:
            vlm_packets = [json.loads(line.decode("utf-8")) for line in vlm_res if line.strip()]
        self.assertTrue(vlm_packets[-1].get("done"))
        self.assertEqual(_FakeCloudHandler.last_llm_payload["model"], "Qwen/Qwen2.5-VL-7B-Instruct")
        last_content = _FakeCloudHandler.last_llm_payload["messages"][-1]["content"]
        self.assertIsInstance(last_content, list)
        self.assertEqual(last_content[1]["type"], "image_url")
        self.assertEqual(last_content[1]["image_url"]["url"], fake_jpeg)

        # 7. Invalid image data URL is rejected with HTTP 400 before consuming quota
        with self.assertRaises(urllib.error.HTTPError) as bad_img:
            self._post(
                base,
                "/answer",
                {"turns": [{"role": "user", "content": "看图"}], "image": "http://evil.example/a.jpg"},
            )
        self.assertEqual(bad_img.exception.code, 400)

        # 8. Third LLM call exceeds daily LLM limit (2) -> HTTP 429
        with self.assertRaises(urllib.error.HTTPError) as llm_cap:
            self._post(base, "/answer", {"turns": [{"role": "user", "content": "再来一次"}]})
        self.assertEqual(llm_cap.exception.code, 429)
        self.assertEqual(_FakeCloudHandler.llm_calls, 2)


    def test_hybrid_uses_local_audio_and_remote_text_only(self):
        config = {
            "VOICE_PROVIDER": "hybrid",
            "VOICE_LLM_BASE_URL": f"http://127.0.0.1:{self.cloud_port}/v1",
            "VOICE_LLM_API_KEY": "test-cloud-key",
            "VOICE_LLM_MODEL": "deepseek-flash",
        }
        wav = voice_server.pcm16_to_wav(_tone_pcm())
        with (
            patch.dict(os.environ, config, clear=True),
            patch.object(voice_server, "local_speech_models_present", return_value=True),
            patch.object(voice_server.LocalSpeechEngines, "__init__", return_value=None),
            patch.object(voice_server.LocalSpeechEngines, "transcribe", return_value="数组越界") as listen,
            patch.object(voice_server.LocalSpeechEngines, "speak", return_value=wav) as speak,
            patch.object(voice_server.LocalEngines, "__init__", side_effect=AssertionError("loaded local LLM")),
        ):
            engines = voice_server.build_engines()
            self.assertEqual(engines.mode, "hybrid")
            self.assertTrue(engines.server_tts)
            self.assertFalse(engines.vision_ready)
            base = self._start_voice(engines)
            with self._post(base, "/listen", _tone_pcm(), raw=True) as res:
                self.assertEqual(json.load(res)["text"], "数组越界")
            listen.assert_called_once()
            image = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/"
            with self._post(base, "/answer", {
                "turns": [{"role": "user", "content": "为什么越界？"}],
                "image": image, "visual_source": "screen", "code": "vector<int> a(5);",
            }) as res:
                packets = [json.loads(line) for line in res if line.strip()]
            self.assertTrue(packets[-1]["done"])
            self.assertIn("当前画面不会发送", packets[0]["notice"])
            self.assertEqual(_FakeCloudHandler.asr_calls, 0)
            self.assertEqual(_FakeCloudHandler.llm_calls, 1)
            payload = _FakeCloudHandler.last_llm_payload
            self.assertEqual(payload["model"], "deepseek-flash")
            self.assertTrue(payload["stream"])
            self.assertIn("vector<int> a(5);", payload["messages"][-1]["content"])
            self.assertNotIn(image, json.dumps(payload))
            text = "".join(chunk.get("text", "") for chunk in packets)
            with self._post(base, "/speak", {"text": text}) as res:
                self.assertEqual(res.read(), wav)
            speak.assert_called_once_with(text)

    def test_hybrid_config_uses_deepseek_or_complete_existing_model(self):
        with patch.dict(os.environ, {"DEEPSEEK_API_KEY": "fake-deepseek"}, clear=True):
            self.assertEqual(voice_server.hybrid_chat_config(), (
                "https://api.deepseek.com", "fake-deepseek", "deepseek-flash",
            ))
        with patch.dict(os.environ, {
            "AI_BASE_URL": "https://custom.example/v1", "AI_API_KEY": "fake-ai",
            "AI_MODEL": "some-deepseek-model", "VOICE_API_KEY": "unrelated-speech-key",
        }, clear=True):
            self.assertEqual(voice_server.hybrid_chat_config(), (
                "https://custom.example/v1", "fake-ai", "some-deepseek-model",
            ))
            # A partial dedicated override must never send the existing key to another host.
            os.environ["VOICE_LLM_BASE_URL"] = "https://other.example/v1"
            with self.assertRaises(voice_server.ProviderUnavailableError):
                voice_server.hybrid_chat_config()

    def test_missing_hybrid_key_does_not_fall_back_to_local_llm(self):
        with (
            patch.dict(os.environ, {"VOICE_PROVIDER": "hybrid"}, clear=True),
            patch.object(voice_server.LocalEngines, "__init__", side_effect=AssertionError("fallback")),
        ):
            eng = voice_server.build_engines()
            self.assertEqual(eng.mode, "disabled")
            self.assertFalse(eng.ready)
            self.assertIn("DEEPSEEK_API_KEY", eng.reason)

    def test_official_deepseek_voice_uses_streaming_without_deep_thinking(self):
        client = voice_server.RemoteChatClient()
        body = BytesIO(
            b'data: {"choices":[{"delta":{"reasoning_content":"internal"}}]}\n'
            b'data: {"choices":[{"delta":{"content":"Check the boundary."}}]}\n'
            b'data: [DONE]\n'
        )
        body.headers = {"Content-Type": "text/event-stream"}
        with patch.object(client, "_open_url", return_value=body) as open_url:
            text = "".join(client.stream_text(
                "https://api.deepseek.com", "fake", "deepseek-flash",
                [{"role": "user", "content": "Explain bounds."}],
            ))
        self.assertEqual(text, "Check the boundary.")
        req = open_url.call_args.args[0]
        payload = json.loads(req.data)
        self.assertTrue(payload["stream"])
        self.assertEqual(payload["thinking"], {"type": "disabled"})


if __name__ == "__main__":
    unittest.main()
