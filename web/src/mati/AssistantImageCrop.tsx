import { useEffect, useRef, useState } from 'react';

// Selection uses normalized coordinates so the saved crop matches the source
// pixels regardless of the preview's responsive size.
type Box = { x: number; y: number; w: number; h: number };
export default function AssistantImageCrop({ image, onCrop, onClose }: {
  image: string; onCrop: (result: string) => void; onClose: () => void;
}) {
  const img = useRef<HTMLImageElement>(null);
  const anchor = useRef<{ x: number; y: number; id: number } | null>(null);
  const [box, setBox] = useState<Box>({ x: 0, y: 0, w: 1, h: 1 });
  useEffect(() => { anchor.current = null; setBox({ x: 0, y: 0, w: 1, h: 1 }); }, [image]);
  function point(x: number, y: number) {
    const rect = img.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (x - rect.left) / rect.width)), y: Math.min(1, Math.max(0, (y - rect.top) / rect.height)) };
  }
  function apply() {
    const src = img.current!;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(box.w * src.naturalWidth));
    canvas.height = Math.max(1, Math.round(box.h * src.naturalHeight));
    canvas.getContext('2d')!.drawImage(src, box.x * src.naturalWidth, box.y * src.naturalHeight, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    onCrop(canvas.toDataURL('image/png'));
  }
  return <div className="zh-crop">
    <small>拖动框选需要发送的区域</small>
    <div className="zh-crop-source" onPointerDown={e => {
      if (e.button !== 0) return;
      const p = point(e.clientX, e.clientY);
      anchor.current = { ...p, id: e.pointerId }; e.currentTarget.setPointerCapture(e.pointerId);
      setBox({ ...p, w: 0, h: 0 });
    }} onPointerMove={e => {
      const a = anchor.current;
      if (!a || e.pointerId !== a.id) return;
      const p = point(e.clientX, e.clientY);
      setBox({ x: Math.min(a.x,p.x), y: Math.min(a.y,p.y), w: Math.abs(p.x-a.x), h: Math.abs(p.y-a.y) });
    }} onLostPointerCapture={() => { anchor.current = null; }}>
      <img ref={img} src={image} alt="截图裁剪预览" draggable={false}/>
      <span style={{ left: box.x * 100 + '%', top: box.y * 100 + '%', width: box.w * 100 + '%', height: box.h * 100 + '%' }} />
    </div>
    <div><button type="button" disabled={box.w < .01 || box.h < .01} onClick={apply}>应用裁剪</button>
      <button type="button" onClick={onClose}>取消裁剪</button></div>
  </div>;
}
