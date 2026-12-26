// Continuous full-duplex 16 kHz mono PCM voice activity detector with 200ms pre-roll,
// instant barge-in ("speech_start"), fast 0.65s turn-taking ("utterance"), and live level meter.
class FullDuplexCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.lead = [];
    this.frames = [];
    this.totalSamples = 0;
    this.voiced = 0;
    this.quiet = 0;
    this.meterCounter = 0;
    this.floor = 0.0025;
    this.muted = false;
    this.maxSamples = 16000 * 15; // 15s single utterance safety cap
    this.bargeInSamples = 1440; // ~90ms sustained voice triggers instant barge-in
    this.pauseSamples = Math.round(16000 * 0.65); // snappy 0.65s pause ends user turn

    this.port.onmessage = ({ data }) => {
      if (data?.type === "mute") {
        this.muted = Boolean(data.muted);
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

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input?.length) return true;
    if (this.muted) {
      this.meterCounter += input.length;
      if (this.meterCounter >= 640) {
        this.meterCounter = 0;
        this.port.postMessage({ type: "level", rms: 0 });
      }
      return true;
    }

    const pcm = new Int16Array(input.length);
    let energy = 0;
    for (let i = 0; i < input.length; i++) {
      const v = Math.max(-1, Math.min(1, input[i]));
      pcm[i] = Math.round(v * 32767);
      energy += v * v;
    }
    const rms = Math.sqrt(energy / input.length);
    const speech = rms > Math.max(0.011, this.floor * 3.3);

    this.meterCounter += input.length;
    if (this.meterCounter >= 640) {
      this.meterCounter = 0;
      this.port.postMessage({ type: "level", rms });
    }

    if (!this.frames.length) {
      if (!speech) {
        this.floor = 0.99 * this.floor + 0.01 * rms;
      }
      this.lead.push(pcm);
      // Keep ~200ms pre-roll (25 frames * 128 samples = 3200 samples)
      if (this.lead.length > 25) this.lead.shift();
      this.voiced = speech ? this.voiced + input.length : 0;
      if (this.voiced >= this.bargeInSamples) {
        this.frames = this.lead;
        this.totalSamples = this.frames.reduce((sum, f) => sum + f.length, 0);
        this.lead = [];
        this.quiet = 0;
        this.port.postMessage({ type: "speech_start" });
      }
      return true;
    }

    this.frames.push(pcm);
    this.totalSamples += pcm.length;
    this.quiet = speech ? 0 : this.quiet + input.length;

    if (this.quiet >= this.pauseSamples || this.totalSamples >= this.maxSamples) {
      this.emitUtterance();
    }
    return true;
  }
}

registerProcessor("zh-capture", FullDuplexCapture);
