// ============================================================================
// 音频采集处理器（运行在浏览器独立的 AudioWorklet 音频线程里，不卡界面）
// 核心作用：
// 1. 持续监听麦克风 16kHz 单声道声音，把浏览器浮点音量转成后端要的 16位整数 PCM
// 2. 实时判断“人是不是开口说话了”（VAD 语音活动检测）
// 3. 一开口就立刻发 speech_start（用来打断 AI 正在说的话）
// 4. 说完停顿 0.65 秒后，把整句话音频打包发给 voice.js（事件名 utterance）
// ============================================================================
class FullDuplexCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.lead = [];          // 预缓冲：保存开口前约 200ms 的声音，防止吞掉第一个字
    this.frames = [];        // 正在录制这一句话的所有音频片段
    this.totalSamples = 0;   // 当前这句话累计采样点数（16000点 = 1秒）
    this.voiced = 0;         // 连续检测到人声的采样点数
    this.quiet = 0;          // 说话后连续静音的采样点数
    this.meterCounter = 0;   // 计数器：定期往主线程发音量大小，用来驱动波形球动画
    this.floor = 0.0025;     // 动态环境底噪阈值（会自动适应房间安静/嘈杂程度）
    this.muted = false;      // 是否处于静音状态
    this.maxSamples = 16000 * 15; // 单句话最长 15 秒安全上限（防止一直录不停）
    this.bargeInSamples = 1440;   // 持续约 90ms 人声就判定为“开口说话/插话打断”
    this.pauseSamples = Math.round(16000 * 0.65); // 停顿 0.65 秒就认为这句话说完了

    // 接收主线程（voice.js）发来的控制消息，比如点击“静音”按钮
    this.port.onmessage = ({ data }) => {
      if (data?.type === "mute") {
        this.muted = Boolean(data.muted);
        // 静音时清空还没发出去的缓存，防止取消静音后把旧杂音发出去
        if (this.muted) {
          this.lead = [];
          this.frames = [];
          this.totalSamples = 0;
          this.voiced = 0;
          this.quiet = 0;
        }
      }
    };
  }

  // 把录好的一整句话拼接成一块连续内存，零拷贝发给 voice.js 去请求后端识别
  emitUtterance() {
    const audio = new Int16Array(this.totalSamples);
    let offset = 0;
    for (const frame of this.frames) {
      audio.set(frame, offset);
      offset += frame.length;
    }
    this.frames = [];
    this.totalSamples = 0;
    this.voiced = 0;
    this.quiet = 0;
    this.port.postMessage({ type: "utterance", audio: audio.buffer }, [audio.buffer]);
  }

  // 浏览器每隔几毫秒会自动调用一次 process，传入最新一小段麦克风采样（通常 128 个点）
  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input?.length) return true; // 返回 true 表示继续保持处理器运行

    // 如果当前静音，只发 0 音量让波形球静止，不做录音检测
    if (this.muted) {
      this.meterCounter += input.length;
      if (this.meterCounter >= 640) {
        this.meterCounter = 0;
        this.port.postMessage({ type: "level", rms: 0 });
      }
      return true;
    }

    // 1. 把浮点采样（-1.0 ~ 1.0）转成 16位整数 PCM（-32767 ~ 32767），同时计算音量能量
    const pcm = new Int16Array(input.length);
    let energy = 0;
    for (let i = 0; i < input.length; i++) {
      const v = Math.max(-1, Math.min(1, input[i]));
      pcm[i] = Math.round(v * 32767);
      energy += v * v;
    }
    // 计算均方根音量（RMS），超过“绝对下限”且高于“底噪的3.3倍”才算有人说话
    const rms = Math.sqrt(energy / input.length);
    const speech = rms > Math.max(0.011, this.floor * 3.3);

    // 2. 每累计 640 个点（约 40ms）向界面汇报一次实时音量，让中间的发光球随声音跳动
    this.meterCounter += input.length;
    if (this.meterCounter >= 640) {
      this.meterCounter = 0;
      this.port.postMessage({ type: "level", rms });
    }

    // 3. 还没正式开始录这一句：处于“等待开口”状态
    if (!this.frames.length) {
      if (!speech) {
        // 没人说话时，平滑更新环境底噪估值
        this.floor = 0.99 * this.floor + 0.01 * rms;
      }
      this.lead.push(pcm);
      // 只保留最近 25 帧（约 200ms），避免开口第一个音节被截断
      if (this.lead.length > 25) this.lead.shift();
      this.voiced = speech ? this.voiced + input.length : 0;
      // 持续说话达到 ~90ms：正式开始录制，并通知主线程立刻打断 AI 播报
      if (this.voiced >= this.bargeInSamples) {
        this.frames = this.lead;
        this.totalSamples = this.frames.reduce((sum, f) => sum + f.length, 0);
        this.lead = [];
        this.quiet = 0;
        this.port.postMessage({ type: "speech_start" });
      }
      return true;
    }

    // 4. 正在录制中：把每一帧都存下来，并统计停顿了多久
    this.frames.push(pcm);
    this.totalSamples += pcm.length;
    this.quiet = speech ? 0 : this.quiet + input.length;

    // 如果停顿够 0.65 秒，或者已经录满 15 秒，就结束这一句并发送给主线程
    if (this.quiet >= this.pauseSamples || this.totalSamples >= this.maxSamples) {
      this.emitUtterance();
    }
    return true;
  }
}

// 注册处理器名称 "zh-capture"，voice.js 里通过这个名字加载它
registerProcessor("zh-capture", FullDuplexCapture);
