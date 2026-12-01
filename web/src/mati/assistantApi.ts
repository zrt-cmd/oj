import { api, newId } from '../school/api';

export type Diagnosis = { status: 'diagnosed' | 'needs_evidence' | 'unavailable'; concept_label: string; intent_label: string;
  level: number; evidence: string[]; next_step: string; knowledge_card: string };
type Reply = { diagnosis?: Diagnosis | null; id?: string; status: 'queued' | 'running' | 'succeeded' | 'failed';
  answer: string; source: string; error?: string; link?: 'code' | 'campus' };
type Question = { question: string; page: string; problem?: number; run?: string; selection?: string;
  language?: string; image?: string; parent?: string; submission?: string;
  image_source?: 'upload' | 'screen'; image_revision?: string; voice_confirmed?: boolean;
  hint_level?: number; selection_line?: number; attached_revision?: string; code_revision?: string; assignment?: number };

export async function askAssistant(question: Question, signal: AbortSignal, update: (value: Reply) => void) {
  const path = '/api/v1/assistant/messages/';
  let result = await api<Reply>(path, { method: 'POST', body: JSON.stringify({ ...question, id: newId() }), signal });
  const deadline = Date.now() + 120_000;
  while (result.status === 'queued' || result.status === 'running') {
    update(result);
    if (Date.now() >= deadline) throw new Error('等待回答超时，请稍后再试。');
    await new Promise(resolve => setTimeout(resolve, 700));
    if (signal.aborted) return;
    result = await api<Reply>(path + encodeURIComponent(result.id!) + '/', { signal });
  }
  if (!signal.aborted) update(result);
}

// Decode locally, strip metadata and submit only the pixels the user previews.
export async function screenshotForAssistant(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024) {
    throw new Error('请选择 8 MB 以内的 PNG、JPEG 或 WebP 截图。');
  }
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('无法读取截图，请重新选择。'));
    reader.readAsDataURL(file);
  });
  const img = new Image();
  img.src = url;
  await img.decode();
  return frameForAssistant(img, img.naturalWidth, img.naturalHeight);
}

export function frameForAssistant(img: CanvasImageSource, width: number, height: number): string {
  if (width < 1 || height < 1) throw new Error('没有可读画面，请重新选择。');
  const canvas = document.createElement('canvas');
  let scale = Math.min(1, 1280 / Math.max(width, height));
  for (let i = 0; i < 7; i++) {
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL('image/png');
    if (image.length < 740000) return image;
    scale *= 0.75;
  }
  throw new Error('截图太大，请裁剪后重试。');
}

export async function transcribeVoice(wav: Blob, signal: AbortSignal): Promise<string> {
  const form = new FormData();
  form.append('file', wav, 'question.wav');
  const path = '/api/v1/assistant/transcribe/';
  const job = await api<{ id: string }>(path, { method: 'POST', body: form, signal });
  const deadline = Date.now() + 55_000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 800));
    signal.throwIfAborted();
    const result = await api<{ status: string; text?: string }>(path + encodeURIComponent(job.id) + '/', { signal });
    if (result.status === 'queued' || result.status === 'running') continue;
    if (result.status !== 'succeeded' || !result.text?.trim()) throw new Error('未识别到语音，请重新录制。');
    return result.text.trim();
  }
  throw new Error('语音识别等待超时，请重新录音。');
}
