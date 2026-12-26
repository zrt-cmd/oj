// ============================================================================
// 知环 Live 前端主控脚本（运行在浏览器主线程）
// 整体工作流程：
// 1. 页面打开时请求 /health，知道后端当前是云端/本机/混合模式，以及支不支持看图
// 2. 点击「开始实时通话」后，打开麦克风并挂上 capture.js 检测人声
// 3. 人一开口 -> 立刻打断 AI 当前说话（全双工插话）
// 4. 人说完停顿 -> 把录音发给后端 /listen 转文字 -> 截取当前屏幕/摄像头画面 -> 发给 /answer
// 5. 后端一句一句流式返回答案 -> SpeechPipeline 边收边读出来（同时更新字幕和波形球）
// ============================================================================

// 快捷获取页面元素的小工具，例如 $("btn-call") 等价于 document.getElementById("btn-call")
const $ = id => document.getElementById(id);

// ---------- 全局运行状态 ----------
let serverInfo = { ready: false, mode: "disabled", vision_ready: false, server_tts: false }; // 后端健康检查返回的能力信息
let inCall = false, muted = false, callSession = 0, callTimer = null, callStartedAt = 0;     // 通话开关、静音、会话版本号（防并发串台）、计时器
let micCtx = null, micStream = null, micNode = null;                                         // 麦克风录音相关对象
let outCtx = null, currentAudioSrc = null, currentAnalyser = null;                           // 播报后端 WAV 语音和音量分析器
let videoStream = null, videoSource = ""; // 当前开启的视频源："" | "camera"（摄像头） | "screen"（共享屏幕）
let activeTurn = null;                    // 当前正在进行的这一轮对话的 AbortController（用于随时打断请求）
let callState = "idle";                   // 界面状态："idle"空闲 | "listening"在听 | "thinking"思考中 | "speaking"在说
let micLevel = 0, smoothLevel = 0;        // 麦克风实时音量 & 平滑后的动画能量值
const history = [];                       // 最近几轮对话历史（最多保留 6 条，发给大模型当上下文）

// 把代码符号和 Markdown 清洗成适合语音朗读的中文口语（比如把 <= 读成“小于等于”）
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

// ---------- 界面状态与顶部徽章更新 ----------

// 切换通话状态（idle/listening/thinking/speaking）并更新中间提示文字
function setState(next, hint, warn = false) {
  callState = next;
  document.body.dataset.state = next;
  const el = $("status");
  el.textContent = hint;
  el.dataset.warn = warn ? "1" : "0";
}

// 更新中间大字幕卡片上的说话人和文字
function setCaption(speaker, text) {
  $("caption-speaker").textContent = speaker;
  $("caption-text").textContent = text;
}

// 每秒刷新一次左上角的通话时长（00:00）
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

// 根据 /health 返回的信息，刷新顶部三个状态徽章（运行模式、视觉能力、今日额度）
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

// 启动时调用后端 /health 接口，探测服务是否配置好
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

// ---------- 语音播放与随时打断 ----------

// 确保浏览器音频输出上下文已激活（浏览器要求用户点击后才能出声）
async function ensureOutputAudio() {
  if (!outCtx || outCtx.state === "closed") {
    outCtx = new AudioContext();
  }
  if (outCtx.state === "suspended") {
    await outCtx.resume();
  }
}

// 立刻停止当前正在播放的语音（无论是浏览器自带朗读还是后端 WAV）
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

// 打断当前整轮对话：取消未完成的网络请求 + 立刻闭嘴
function interruptTurn() {
  activeTurn?.abort();
  activeTurn = null;
  stopPlayback();
}

// 从浏览器自带语音库里挑一个最自然的中文发音人（云端省钱模式用）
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

// 统一封装 POST 请求（raw=true 时传二进制录音，false 时传 JSON）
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

// 流水线语音播放器：后端每吐出一句文字就入队，一边播当前句，一边预请求下一句的 WAV（大幅降低卡顿）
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

// 往右侧抽屉的聊天记录里追加一条消息，并返回文本节点方便流式逐字追加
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

// ---------- 视频画面采集（共享屏幕 / 摄像头） ----------

// 从画中画 <video> 里抓拍一帧静态图，按比例缩放到合适大小并压缩为 JPEG Base64
// 这样只在你提问那一瞬间传一张清晰截图，不持续推高码率视频流，省流量又快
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

// 关闭当前屏幕共享或摄像头并释放硬件占用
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

// 切换开启/关闭“共享屏幕”或“摄像头”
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

// ---------- 核心对话主流程（一轮完整问答） ----------
// isAudio=true 表示来自麦克风录音（先发 /listen 转文字）；false 表示来自键盘打字
async function handleTurn(value, isAudio = false) {
  interruptTurn(); // 开始新一轮前，先把上一轮没说完的彻底打断
  activeTurn = new AbortController();
  const signal = activeTurn.signal;
  let question = "";
  let spokenReply = "";

  try {
    // 第 1 步：拿到用户的文字问题（语音先调 /listen 做语音识别 ASR）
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

    // 第 2 步：如果开了屏幕共享或摄像头，顺手抓拍当前画面一帧
    const frame = captureVideoFrame();
    const tag = frame.visual_source === "screen" ? "附屏幕画面" : frame.visual_source === "camera" ? "附摄像头画面" : "";
    appendTranscript("你", question, tag);
    setCaption("你", question);
    setState("thinking", frame.image ? "知环正在结合画面思考…" : "知环正在思考…");

    // 第 3 步：组装最近 6 条历史对话 + 可选代码框 + 可选视频截图，发给后端 /answer
    const turns = [...history.slice(-6), { role: "user", content: question.slice(0, 800) }];
    const code = $("code-input").value.trim().slice(0, 4000);
    const res = await api(
      "/answer",
      { turns, code, image: frame.image, visual_source: frame.visual_source },
      signal
    );

    // 第 4 步：流式读取后端返回的 NDJSON（每行是一个 JSON 包），收到一句就立刻更新字幕并开始朗读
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

// ---------- 通话生命周期（接通 / 挂断 / 静音） ----------

// 点击「开始实时通话」：申请麦克风权限（开启回声消除和降噪），挂载 capture.js 音频处理器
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

    // 监听 capture.js 从音频线程发来的 3 种事件：
    // - level：实时音量，用来驱动球体动画
    // - speech_start：用户刚开口，立刻打断 AI 说话
    // - utterance：用户说完一句了，把整段音频交给 handleTurn 处理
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

// 挂断通话：停止计时、打断对话、关闭视频流和麦克风，彻底释放设备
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

// 切换麦克风静音（通知 capture.js 暂停检测，但不断开通话）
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

// ---------- 中间发光球动画（60fps Canvas 绘图） ----------
// 会根据当前状态变色，并随麦克风音量或 AI 说话声音实时起伏波动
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

// ---------- 页面按钮事件绑定与初始化启动 ----------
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
