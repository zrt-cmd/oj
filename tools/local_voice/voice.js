const $ = id => document.getElementById(id);

let serverInfo = { ready: false, mode: "disabled", vision_ready: false, server_tts: false };
let inCall = false, muted = false, callSession = 0, callTimer = null, callStartedAt = 0;
let micCtx = null, micStream = null, micNode = null;
let outCtx = null, currentAudioSrc = null, currentAnalyser = null;
let videoStream = null, videoSource = ""; // "" | "camera" | "screen"
let activeTurn = null;
let callState = "idle"; // "idle" | "listening" | "thinking" | "speaking"
let micLevel = 0, smoothLevel = 0;
const history = [];

export function normalizeForSpeech(raw) {
  return String(raw || "")
    .replace(/```[\s\S]*?```/g, "，请看字幕里的代码，")
    .replace(/`([^`]+)`/g, " $1 ")
    .replace(/O\(\s*n\s*log\s*n\s*\)/gi, "大 O n log n")
    .replace(/O\(\s*([n1m2k^+\-* ]+)\s*\)/g, "大 O $1")
    .replace(/(\b[a-zA-Z_]\w*)\[([^\]]+)\]/g, "$1 下标 $2")
    .replace(/<=/g, " 小于等于 ")
    .replace(/>=/g, " 大于等于 ")
    .replace(/!=/g, " 不等于 ")
    .replace(/==/g, " 等于 ")
    .replace(/->/g, " 指向 ")
    .replace(/\+\+/g, " 自增 ")
    .replace(/--/g, " 自减 ")
    .replace(/[*#_~>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function setState(next, hint, warn = false) {
  callState = next;
  document.body.dataset.state = next;
  const el = $("status");
  el.textContent = hint;
  el.dataset.warn = warn ? "1" : "0";
}

function setCaption(speaker, text) {
  $("caption-speaker").textContent = speaker;
  $("caption-text").textContent = text;
}

function updateClock() {
  if (!inCall) {
    $("call-timer").textContent = "未通话";
    return;
  }
  const sec = Math.floor((Date.now() - callStartedAt) / 1000);
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  $("call-timer").textContent = `${mm}:${ss}`;
}

function updateBadges(info) {
  if (!info) return;
  const modeEl = $("mode-badge");
  const visionEl = $("vision-badge");
  const quotaEl = $("quota-badge");

  if (!info.ready) {
    modeEl.textContent = "未配置服务";
    modeEl.dataset.tone = "warn";
  } else if (info.mode === "hybrid") {
    const llm = (info.llm_model || "对话模型").split("/").pop();
    modeEl.textContent = `本机语音 · 云端对话 ${llm}`;
    modeEl.dataset.tone = "cloud";
  } else if (info.mode === "cloud") {
    const asr = (info.asr_model || "SenseVoice").split("/").pop();
    const llm = (info.llm_model || "LLM").split("/").pop();
    modeEl.textContent = `云端实时通话 · ${asr} + ${llm}`;
    modeEl.dataset.tone = "cloud";
  } else {
    modeEl.textContent = "本机离线实时通话 · CPU";
    modeEl.dataset.tone = "local";
  }

  if (info.vision_ready) {
    visionEl.textContent = `视觉理解已就绪 (${(info.vlm_model || "VLM").split("/").pop()})`;
    visionEl.dataset.tone = "cloud";
  } else {
    visionEl.textContent = info.mode === "hybrid"
      ? "混合模式：仅发送文字给对话模型"
      : "视觉画面：需配置云端 VLM（如 GLM-4V-Flash）";
    visionEl.dataset.tone = "muted";
  }

  if (info.quota) {
    quotaEl.textContent = `今日额度 语音 ${info.quota.asr_remaining}/${info.quota.asr_limit} · 对话 ${info.quota.llm_remaining}/${info.quota.llm_limit}`;
  }
}

async function refreshHealth() {
  try {
    const res = await fetch("/health", { cache: "no-store" });
    if (!res.ok) return;
    serverInfo = await res.json();
    updateBadges(serverInfo);
    if (!serverInfo.ready && serverInfo.reason) {
      setState("idle", serverInfo.reason, true);
    }
  } catch {
    setState("idle", "无法连接语音服务端，请检查服务是否已启动。", true);
  }
}

async function ensureOutputAudio() {
  if (!outCtx || outCtx.state === "closed") {
    outCtx = new AudioContext();
  }
  if (outCtx.state === "suspended") {
    await outCtx.resume();
  }
}

function stopPlayback() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  if (currentAudioSrc) {
    try { currentAudioSrc.stop(); } catch {}
    try { currentAudioSrc.disconnect(); } catch {}
    currentAudioSrc = null;
  }
  currentAnalyser = null;
}

function interruptTurn() {
  activeTurn?.abort();
  activeTurn = null;
  stopPlayback();
}

function pickChineseVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  return (
    voices.find(v => /zh[-_]?CN/i.test(v.lang) && /Xiaoxiao|Yunxi|Natural|Microsoft|Google/i.test(v.name)) ||
    voices.find(v => /zh[-_]?CN/i.test(v.lang)) ||
    voices.find(v => /^zh/i.test(v.lang)) ||
    null
  );
}

async function api(path, body, signal, raw = false) {
  const response = await fetch(path, {
    method: "POST",
    signal,
    headers: { "Content-Type": raw ? "application/octet-stream" : "application/json" },
    body: raw ? body : JSON.stringify(body),
  });
  if (!response.ok) {
    let detail = "";
    try {
      const errJson = await response.json();
      if (errJson?.quota) updateBadges({ ...serverInfo, quota: errJson.quota });
      detail = errJson?.error || "";
    } catch {}
    throw new Error(detail || `服务请求失败（HTTP ${response.status}）`);
  }
  return response;
}

// Pipelined speech player: prefetches next sentence WAV in local mode while current sentence plays!
class SpeechPipeline {
  constructor(signal) {
    this.signal = signal;
    this.queue = [];
    this.running = false;
    this.donePromise = Promise.resolve();
  }

  enqueue(sentence) {
    const clean = normalizeForSpeech(sentence);
    if (!clean || this.signal.aborted) return;

    const useServerWav = Boolean(serverInfo.server_tts);
    const prefetch = useServerWav
      ? api("/speak", { text: clean.slice(0, 500) }, this.signal).then(r => r.arrayBuffer())
      : null;

    this.queue.push({ text: clean.slice(0, 500), prefetch });
    if (!this.running) {
      this.running = true;
      this.donePromise = this._drain();
    }
  }

  async _drain() {
    while (this.queue.length && !this.signal.aborted) {
      const item = this.queue.shift();
      setState("speaking", inCall ? "知环正在说话（随时直接开口即可打断）" : "知环正在朗读…");
      if (item.prefetch) {
        await this._playWav(item.prefetch);
      } else {
        await this._playBrowserTTS(item.text);
      }
    }
    this.running = false;
  }

  async _playWav(bufferPromise) {
    await ensureOutputAudio();
    const raw = await bufferPromise;
    this.signal.throwIfAborted();
    const decoded = await outCtx.decodeAudioData(raw.slice(0));
    this.signal.throwIfAborted();

    const src = outCtx.createBufferSource();
    const analyser = outCtx.createAnalyser();
    analyser.fftSize = 256;
    src.buffer = decoded;
    src.connect(analyser);
    analyser.connect(outCtx.destination);
    currentAudioSrc = src;
    currentAnalyser = analyser;

    await new Promise(resolve => {
      const finish = () => {
        if (currentAudioSrc === src) {
          currentAudioSrc = null;
          currentAnalyser = null;
        }
        resolve();
      };
      src.onended = finish;
      this.signal.addEventListener("abort", () => {
        try { src.stop(); } catch {}
        finish();
      }, { once: true });
      src.start();
    });
    this.signal.throwIfAborted();
  }

  async _playBrowserTTS(text) {
    if (!("speechSynthesis" in window)) return;
    await new Promise(resolve => {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "zh-CN";
      utter.rate = 1.06;
      const voice = pickChineseVoice();
      if (voice) utter.voice = voice;
      const done = () => resolve();
      utter.onend = done;
      utter.onerror = done;
      this.signal.addEventListener("abort", () => {
        window.speechSynthesis.cancel();
        done();
      }, { once: true });
      window.speechSynthesis.speak(utter);
    });
    this.signal.throwIfAborted();
  }

  async finish() {
    await this.donePromise;
  }
}

function appendTranscript(who, text, tag = "") {
  const row = document.createElement("div");
  row.className = who === "知环" ? "msg msg-ai" : "msg msg-me";
  const head = document.createElement("div");
  head.className = "msg-head";
  head.textContent = tag ? `${who} · ${tag}` : who;
  const p = document.createElement("p");
  const node = document.createTextNode(text);
  p.append(node);
  row.append(head, p);
  $("log").append(row);
  $("log").scrollTop = $("log").scrollHeight;
  return node;
}

function captureVideoFrame() {
  const video = $("preview-video");
  if (!videoStream || !video || video.readyState < 2 || !video.videoWidth) {
    return { image: "", visual_source: "" };
  }
  const maxDim = videoSource === "screen" ? 960 : 640;
  const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
  const w = Math.max(16, Math.round(video.videoWidth * scale));
  const h = Math.max(16, Math.round(video.videoHeight * scale));
  const canvas = $("frame-canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(video, 0, 0, w, h);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
  return { image: dataUrl, visual_source: videoSource };
}

function stopVideo() {
  videoStream?.getTracks().forEach(t => t.stop());
  videoStream = null;
  videoSource = "";
  const video = $("preview-video");
  video.srcObject = null;
  $("video-pip").hidden = true;
  $("btn-cam").dataset.active = "0";
  $("btn-screen").dataset.active = "0";
}

async function toggleVideo(kind) {
  if (videoSource === kind) {
    stopVideo();
    return;
  }
  stopVideo();
  try {
    const stream =
      kind === "screen"
        ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 8 }, audio: false })
        : await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    videoStream = stream;
    videoSource = kind;
    const video = $("preview-video");
    video.srcObject = stream;
    await video.play();
    $("video-pip").hidden = false;
    $("video-label").textContent = kind === "screen" ? "🖥️ 共享代码屏幕中 · 说话自动看屏" : "📷 摄像头实时画面 · 说话自动取帧";
    $("btn-cam").dataset.active = kind === "camera" ? "1" : "0";
    $("btn-screen").dataset.active = kind === "screen" ? "1" : "0";
    stream.getVideoTracks()[0].onended = () => {
      if (videoStream === stream) stopVideo();
    };
    if (!serverInfo.vision_ready) {
      setCaption("视觉提示", serverInfo.mode === "hybrid"
        ? "仅在本机预览画面。混合模式的远程对话接口只接收文字。"
        : "画面预览已开启，当前模型无法直接理解画面。");
    }
  } catch (err) {
    stopVideo();
    setState(inCall ? "listening" : "idle", `无法开启${kind === "screen" ? "屏幕共享" : "摄像头"}：${err.message}`, true);
  }
}

async function handleTurn(value, isAudio = false) {
  interruptTurn();
  activeTurn = new AbortController();
  const signal = activeTurn.signal;
  let question = "";
  let spokenReply = "";

  try {
    if (isAudio) {
      setState("thinking", "正在听清你的问题…");
      const res = await api("/listen", value, signal, true);
      const data = await res.json();
      if (data.quota) updateBadges({ ...serverInfo, quota: data.quota });
      question = (data.text || "").trim();
    } else {
      question = value.trim();
    }
    signal.throwIfAborted();
    if (!question) {
      setState(inCall ? "listening" : "idle", inCall ? "没听清，请继续说…" : "可以点击开始实时通话，或输入文字提问。");
      return;
    }

    const frame = captureVideoFrame();
    const tag = frame.visual_source === "screen" ? "附屏幕画面" : frame.visual_source === "camera" ? "附摄像头画面" : "";
    appendTranscript("你", question, tag);
    setCaption("你", question);
    setState("thinking", frame.image ? "知环正在结合画面思考…" : "知环正在思考…");

    const turns = [...history.slice(-6), { role: "user", content: question.slice(0, 800) }];
    const code = $("code-input").value.trim().slice(0, 4000);
    const res = await api(
      "/answer",
      { turns, code, image: frame.image, visual_source: frame.visual_source },
      signal
    );

    const aiNode = appendTranscript("知环", "");
    const speech = new SpeechPipeline(signal);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "", done = false;

    while (true) {
      const part = await reader.read();
      if (part.done) break;
      buffer += part.value;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        const pkt = JSON.parse(line);
        if (pkt.notice) {
          appendTranscript("系统提示", pkt.notice);
          continue;
        }
        if (pkt.done) {
          done = true;
          if (pkt.quota) updateBadges({ ...serverInfo, quota: pkt.quota });
          continue;
        }
        signal.throwIfAborted();
        aiNode.appendData(pkt.text);
        spokenReply += pkt.text;
        setCaption("知环", spokenReply);
        $("log").scrollTop = $("log").scrollHeight;
        speech.enqueue(pkt.text);
      }
    }
    if (!done) throw new Error("通话连接中断，请重试。");
    await speech.finish();
    signal.throwIfAborted();

    setState(
      inCall ? "listening" : "idle",
      inCall ? (muted ? "已静音，点击麦克风恢复说话。" : "正在听，请直接继续说话…") : "通话已就绪，点击下方按钮开始实时通话。"
    );
  } catch (err) {
    if (!signal.aborted) {
      setState(inCall ? "listening" : "idle", err.message || "通话过程出现异常，请再试一次。", true);
    }
  } finally {
    if (question && spokenReply) {
      history.push(
        { role: "user", content: question.slice(0, 800) },
        { role: "assistant", content: spokenReply.slice(0, 800) }
      );
      if (history.length > 6) history.splice(0, history.length - 6);
    }
  }
}

async function startCall() {
  const mySession = ++callSession;
  try {
    setState("thinking", "正在接通麦克风，请允许语音权限…");
    await ensureOutputAudio();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (mySession !== callSession) {
      stream.getTracks().forEach(t => t.stop());
      return;
    }
    micStream = stream;
    micCtx = new AudioContext({ sampleRate: 16000 });
    await micCtx.audioWorklet.addModule("/capture.js");
    if (mySession !== callSession) return;

    const src = micCtx.createMediaStreamSource(stream);
    micNode = new AudioWorkletNode(micCtx, "zh-capture");
    const silent = micCtx.createGain();
    silent.gain.value = 0;
    src.connect(micNode).connect(silent).connect(micCtx.destination);

    micNode.port.onmessage = ({ data }) => {
      if (mySession !== callSession) return;
      if (data.type === "level") {
        micLevel = data.rms;
      } else if (data.type === "speech_start") {
        // Instant full-duplex barge-in: user speaks -> AI stops talking immediately!
        interruptTurn();
        setState("listening", "正在听你说…");
      } else if (data.type === "utterance") {
        void handleTurn(data.audio, true);
      }
    };
    stream.getAudioTracks()[0].onended = () => {
      if (mySession === callSession) void endCall();
    };
    await micCtx.resume();
    if (mySession !== callSession) return;

    inCall = true;
    muted = false;
    callStartedAt = Date.now();
    clearInterval(callTimer);
    callTimer = setInterval(updateClock, 1000);
    updateClock();

    $("btn-call").textContent = "📴 挂断通话";
    $("btn-call").dataset.active = "1";
    $("btn-mute").disabled = false;
    $("btn-mute").textContent = "🎙️ 麦克风开";
    $("btn-mute").dataset.muted = "0";
    setCaption("知环", "通话已接通！直接开口问我编程问题，或者点下方共享代码屏幕边看边聊。");
    setState("listening", "正在听，直接开口说话即可（随时可打断）…");
  } catch (err) {
    await endCall();
    setState("idle", `麦克风未开启：${err.message}。你也可以打开右上角字幕面板打字交流。`, true);
  }
}

async function endCall() {
  callSession++;
  inCall = false;
  muted = false;
  micLevel = 0;
  clearInterval(callTimer);
  callTimer = null;
  updateClock();
  interruptTurn();
  stopVideo();

  micStream?.getTracks().forEach(t => t.stop());
  micStream = null;
  try { micNode?.disconnect(); } catch {}
  micNode = null;
  if (micCtx) {
    try { await micCtx.close(); } catch {}
    micCtx = null;
  }

  $("btn-call").textContent = "📞 开始实时通话";
  $("btn-call").dataset.active = "0";
  $("btn-mute").disabled = true;
  $("btn-mute").textContent = "🎙️ 静音";
  $("btn-mute").dataset.muted = "0";
  setState("idle", "通话已结束，麦克风与画面均已释放。");
}

function toggleMute() {
  if (!inCall || !micNode) return;
  muted = !muted;
  micNode.port.postMessage({ type: "mute", muted });
  $("btn-mute").textContent = muted ? "🔇 已静音" : "🎙️ 麦克风开";
  $("btn-mute").dataset.muted = muted ? "1" : "0";
  if (muted) {
    setState("idle", "麦克风已静音，点击取消静音继续说话。");
  } else {
    setState("listening", "麦克风已恢复，请直接说话…");
  }
}

// 60fps fluid reactive orb visualization (responds to real mic & AI speech energy)
function startOrbVisualizer() {
  const canvas = $("orb");
  const ctx = canvas.getContext("2d");
  const freqData = new Uint8Array(128);
  let phase = 0;

  function draw() {
    const w = canvas.width, h = canvas.height;
    const cx = w / 2, cy = h / 2;
    ctx.clearRect(0, 0, w, h);

    let energy = 0;
    if (callState === "speaking") {
      if (currentAnalyser) {
        currentAnalyser.getByteFrequencyData(freqData);
        let sum = 0;
        for (let i = 0; i < 40; i++) sum += freqData[i];
        energy = Math.min(1, sum / (40 * 140));
      } else {
        energy = 0.32 + 0.22 * Math.sin(phase * 5.2);
      }
    } else if (callState === "listening") {
      energy = Math.min(1, Math.sqrt(micLevel) * 2.8);
    } else if (callState === "thinking") {
      energy = 0.28;
    } else {
      energy = 0.08;
    }

    smoothLevel += (energy - smoothLevel) * 0.18;
    const speed = callState === "thinking" ? 0.075 : callState === "speaking" ? 0.045 : 0.022;
    phase += speed;

    const palette = {
      idle: ["rgba(56, 189, 248, 0.25)", "#38bdf8", "#818cf8"],
      listening: ["rgba(52, 211, 153, 0.32)", "#34d399", "#22d3ee"],
      thinking: ["rgba(167, 139, 250, 0.36)", "#a78bfa", "#38bdf8"],
      speaking: ["rgba(56, 189, 248, 0.40)", "#7dd3fc", "#38bdf8"],
    }[callState];

    // Outer glow aura
    const baseR = 86 + smoothLevel * 28;
    const glow = ctx.createRadialGradient(cx, cy, baseR * 0.35, cx, cy, baseR * 1.48);
    glow.addColorStop(0, palette[0]);
    glow.addColorStop(1, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * 1.48, 0, Math.PI * 2);
    ctx.fill();

    // Multi-layered undulating sound rings
    for (let ring = 0; ring < 3; ring++) {
      ctx.beginPath();
      const points = 96;
      const r0 = baseR - ring * 10;
      const amp = (4 + smoothLevel * 22) * (1 - ring * 0.22);
      for (let i = 0; i <= points; i++) {
        const a = (i / points) * Math.PI * 2;
        const wobble =
          Math.sin(a * (3 + ring) + phase * (1.8 + ring * 0.5)) * amp +
          Math.cos(a * 5 - phase * 1.4) * (amp * 0.45);
        const r = r0 + wobble;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const grad = ctx.createLinearGradient(cx - r0, cy - r0, cx + r0, cy + r0);
      grad.addColorStop(0, palette[1]);
      grad.addColorStop(1, palette[2]);
      ctx.strokeStyle = grad;
      ctx.lineWidth = ring === 0 ? 3.5 : 2;
      ctx.globalAlpha = 0.9 - ring * 0.25;
      ctx.stroke();
    }

    // Center core gradient orb
    ctx.globalAlpha = 1;
    const core = ctx.createRadialGradient(cx - 18, cy - 22, 8, cx, cy, baseR * 0.72);
    core.addColorStop(0, "#e0f2fe");
    core.addColorStop(0.55, palette[1]);
    core.addColorStop(1, "rgba(15, 23, 42, 0.85)");
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * 0.68, 0, Math.PI * 2);
    ctx.fill();

    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}

// Event bindings
if ("speechSynthesis" in window) {
  window.speechSynthesis.onvoiceschanged = () => pickChineseVoice();
}
$("btn-call").onclick = () => void (inCall ? endCall() : startCall());
$("btn-mute").onclick = toggleMute;
$("btn-screen").onclick = () => void toggleVideo("screen");
$("btn-cam").onclick = () => void toggleVideo("camera");
$("btn-close-video").onclick = stopVideo;
$("btn-drawer").onclick = () => {
  const drawer = $("drawer");
  drawer.hidden = !drawer.hidden;
  $("btn-drawer").dataset.active = drawer.hidden ? "0" : "1";
  if (!drawer.hidden) $("draft").focus();
};
$("btn-clear").onclick = () => {
  interruptTurn();
  history.length = 0;
  $("log").innerHTML = "";
  setCaption("知环", "对话记录已清空。");
};
$("chat-form").onsubmit = async e => {
  e.preventDefault();
  const value = $("draft").value.trim();
  if (!value) return;
  $("draft").value = "";
  try {
    await ensureOutputAudio();
    await handleTurn(value, false);
  } catch (err) {
    setState(inCall ? "listening" : "idle", err.message, true);
  }
};
window.addEventListener("pagehide", () => void endCall());

startOrbVisualizer();
void refreshHealth();
