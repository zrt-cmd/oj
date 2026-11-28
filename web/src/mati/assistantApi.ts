import { api, newId } from '../school/api';

type Reply = { id?: string; status: 'queued' | 'running' | 'succeeded' | 'failed';
  answer: string; source: string; error?: string; link?: 'code' | 'campus' };
type Question = { question: string; page: string; problem?: number; run?: string; selection?: string;
  language?: string; image?: string; parent?: string; submission?: string };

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
  const canvas = document.createElement('canvas');
  let scale = Math.min(1, 1280 / Math.max(img.width, img.height));
  for (let i = 0; i < 7; i++) {
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL('image/png');
    if (image.length < 740000) return image;
    scale *= 0.75;
  }
  throw new Error('截图太大，请裁剪后重试。');
}
