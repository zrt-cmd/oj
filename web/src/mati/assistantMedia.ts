import { useCallback, useEffect, useRef, useState } from 'react';
import { frameForAssistant, transcribeVoice } from './assistantApi';

const LIMIT_MS = 30_000;
const SAMPLE_RATE = 16_000;
type VoicePhase = 'idle' | 'requesting' | 'recording' | 'transcribing';
type ScreenPhase = 'idle' | 'requesting' | 'active';

function stopTracks(stream: MediaStream | null) {
  stream?.getTracks().forEach(track => track.stop());
}

function mediaError(error: unknown, device: string) {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError') return `未获得${device}权限，可重新选择或用文字提问。`;
    if (error.name === 'NotFoundError') return `没有找到可用的${device}。`;
    if (error.name === 'NotReadableError') return `${device}暂时无法读取，请检查系统权限或设备占用。`;
  }
  return error instanceof Error ? error.message : `${device}暂时不可用。`;
}

// Capture in the browser's supported media container, then resample the left channel
// to the provider's mono PCM16 WAV format. Neither container is stored on disk.
async function toWav(recording: Blob) {
  const audio = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await audio.decodeAudioData(await recording.arrayBuffer());
  } finally {
    await audio.close();
  }
  const frames = Math.min(SAMPLE_RATE * 30, Math.ceil(decoded.duration * SAMPLE_RATE));
  if (frames < SAMPLE_RATE / 5) throw new Error('录音太短，请再说一次。');
  const offline = new OfflineAudioContext(1, frames, SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  const split = offline.createChannelSplitter(decoded.numberOfChannels);
  source.connect(split);
  split.connect(offline.destination, 0);
  source.start();
  const samples = (await offline.startRendering()).getChannelData(0);
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const header = new DataView(bytes);
  const tag = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i));
  };
  tag(0, 'RIFF'); header.setUint32(4, bytes.byteLength - 8, true);
  tag(8, 'WAVE'); tag(12, 'fmt '); header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); header.setUint16(22, 1, true);
  header.setUint32(24, SAMPLE_RATE, true); header.setUint32(28, SAMPLE_RATE * 2, true);
  header.setUint16(32, 2, true); header.setUint16(34, 16, true);
  tag(36, 'data'); header.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => {
    const value = Math.max(-1, Math.min(1, sample));
    header.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  });
  return new Blob([bytes], { type: 'audio/wav' });
}

export function useAssistantMedia(onTranscript: (text: string) => void) {
  const [screen, setScreen] = useState<ScreenPhase>('idle');
  const [voice, setVoice] = useState<VoicePhase>('idle');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<MediaStream | null>(null);
  const screenSession = useRef(0), voiceSession = useRef(0);
  const display = useRef<MediaStream | null>(null), mic = useRef<MediaStream | null>(null);
  const video = useRef<HTMLVideoElement | null>(null), recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef(0), upload = useRef<AbortController | null>(null);

  const stopScreen = useCallback(() => {
    screenSession.current++;
    const stream = display.current;
    display.current = null;
    stopTracks(stream);
    if (video.current) { video.current.pause(); video.current.srcObject = null; }
    video.current = null;
    setScreen('idle'); setPreview(null);
  }, []);

  const cancelVoice = useCallback(() => {
    voiceSession.current++;
    window.clearTimeout(timer.current);
    upload.current?.abort(); upload.current = null;
    const current = recorder.current;
    if (current && current.state !== 'inactive') current.stop();
    recorder.current = null;
    stopTracks(mic.current); mic.current = null;
    setVoice('idle');
  }, []);

  const stopAll = useCallback(() => {
    stopScreen(); cancelVoice(); setError('');
  }, [stopScreen, cancelVoice]);

  useEffect(() => {
    window.addEventListener('pagehide', stopAll);
    window.addEventListener('hashchange', stopAll);
    return () => {
      window.removeEventListener('pagehide', stopAll);
      window.removeEventListener('hashchange', stopAll);
      stopAll();
    };
  }, [stopAll]);

  async function share() {
    if (screen !== 'idle') return;
    const session = ++screenSession.current;
    setError(''); setScreen('requesting');
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('此页面无法共享屏幕，请使用桌面 Chrome 或 Edge，通过 HTTPS 或 localhost 打开。');
      const stream = await navigator.mediaDevices.getDisplayMedia({ audio: false, video: { displaySurface: 'browser', frameRate: { ideal: 5, max: 10 } } });
      if (session !== screenSession.current) { stopTracks(stream); return; }
      display.current = stream;
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') throw new Error('屏幕共享已结束，请重新选择。');
      track.addEventListener('ended', () => { if (session === screenSession.current) stopScreen(); }, { once: true });
      const player = document.createElement('video');
      video.current = player;
      player.muted = true; player.playsInline = true; player.srcObject = stream;
      await player.play();
      if (session === screenSession.current) { setPreview(stream); setScreen('active'); }
    } catch (e) {
      if (session === screenSession.current) { stopScreen(); setError(mediaError(e, '屏幕共享')); }
    }
  }

  function capture() {
    const player = video.current;
    const track = display.current?.getVideoTracks()[0];
    if (!track || track.muted || track.readyState !== 'live' || !player || player.readyState < 2) {
      throw new Error('当前共享画面不可用，请重新共享或停止共享后发送。');
    }
    return frameForAssistant(player, player.videoWidth, player.videoHeight);
  }

  function finishVoice() {
    const current = recorder.current;
    if (current?.state !== 'recording') return;
    window.clearTimeout(timer.current);
    current.stop();
    stopTracks(mic.current); mic.current = null;
    setVoice('transcribing');
  }

  async function startVoice() {
    if (voice !== 'idle') return;
    const session = ++voiceSession.current;
    setError(''); setVoice('requesting');
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined' || typeof AudioContext === 'undefined') {
        throw new Error('此浏览器无法录音，请在支持录音的 HTTPS 页面打开，或输入文字。');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
      if (session !== voiceSession.current) { stopTracks(stream); return; }
      mic.current = stream;
      const current = new MediaRecorder(stream);
      recorder.current = current;
      const chunks: Blob[] = [];
      current.ondataavailable = e => { if (session === voiceSession.current && e.data.size) chunks.push(e.data); };
      current.onerror = () => {
        if (session === voiceSession.current) { cancelVoice(); setError('录音中断，请重新录制或输入文字。'); }
      };
      const track = stream.getAudioTracks()[0];
      track.addEventListener('ended', () => {
        if (session === voiceSession.current && current.state === 'recording') {
          cancelVoice(); setError('麦克风已断开，本次录音已取消。');
        }
      }, { once: true });
      current.onstop = async () => {
        if (session !== voiceSession.current) return;
        const controller = new AbortController();
        upload.current = controller;
        try {
          const wav = await toWav(new Blob(chunks, { type: current.mimeType }));
          if (session !== voiceSession.current) return;
          const text = await transcribeVoice(wav, controller.signal);
          if (session === voiceSession.current) onTranscript(text);
        } catch (e) {
          if (session === voiceSession.current) setError(mediaError(e, '语音转写'));
        } finally {
          if (session === voiceSession.current) cancelVoice();
        }
      };
      current.start();
      setVoice('recording');
      timer.current = window.setTimeout(finishVoice, LIMIT_MS);
    } catch (e) {
      if (session === voiceSession.current) { cancelVoice(); setError(mediaError(e, '麦克风')); }
    }
  }

  return { screen, voice, preview, error, stopAll, share, stopScreen, capture, startVoice, finishVoice, cancelVoice };
}
