import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from "react";
import { ArrowUp, ImagePlus, Minus, SquarePen, X } from "lucide-react";
import { askAssistant, screenshotForAssistant } from "./assistantApi";
import { renderRing } from "./renderRing";
import type { Attachment } from "./CloudSpace";
import "./assistant.css";

type Page = "首页" | "高校空间" | "云码空间";
type Point = { x: number; y: number };
type Entry = { page: Page; question: string; attachment: Attachment | null; answer: string; link?: [string, string];
  source?: string; imageAttached?: boolean; turnId?: string };
const prompts: Record<Page, string[]> = {
  首页: ["想从哪里开始？", "我想在线写代码", "我想了解高校空间"],
  高校空间: ["想了解高校空间的什么？", "这里有哪些功能？", "去哪里练习编程？"],
  云码空间: ["想了解云码空间的什么？", "怎么进入云码空间？", "去哪里浏览题库？"],
};
function guide(question: string, page: Page): Pick<Entry, "answer" | "link"> {
  if (/语言/.test(question)) return { answer: "登录云码空间，选择一道题，在「代码编辑」标题旁切换编程语言。", link: ["打开云码空间", "#/code"] };
  if (/选中|附上/.test(question)) return { answer: "登录云码空间后，在练习编辑框选中几行代码，然后点「附上选中代码」。", link: page === "云码空间" ? undefined : ["打开云码空间", "#/code"] };
  if (/代码|编程|云码|练习/.test(question)) return { answer: "用学校账号登录云码空间，可以浏览题库、选择编程语言和查看评测结论。", link: page === "云码空间" ? undefined : ["打开云码空间", "#/code"] };
  if (/高校|班级|课程|作业|成绩|功能/.test(question)) return { answer: "学生可以入班和查看作业进度，教师可以管理班级、发布作业和导出成绩。", link: ["查看高校空间", "#/campus"] };
  if (/题库|题目/.test(question)) return { answer: "登录后进入云码空间即可查看题库和公开样例。", link: ["打开云码空间", "#/code"] };
  return { answer: "我可以带你找到高校空间和云码空间。登录后还可以查询自己的学习数据，或向 DeepSeek Flash 提问。", link: ["登录知环", "#/login"] };
}

function useDrag(start: () => Point, move: (origin: Point, dx: number, dy: number) => void, end?: () => void, tap?: () => void) {
  const drag = useRef<{ id: number; x: number; y: number; origin: Point; moved: boolean } | null>(null);
  const suppress = useRef(false);
  const release = (e: ReactPointerEvent<HTMLElement>) => {
    if (drag.current?.id !== e.pointerId) return;
    const touchTap = !!tap && e.type === "pointerup" && e.pointerType === "touch" && !drag.current.moved;
    suppress.current = drag.current.moved || touchTap;
    drag.current = null;
    end?.();
    if (touchTap) tap?.();
  };
  return {
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      if (drag.current || !e.isPrimary || e.button !== 0) return;
      suppress.current = false;
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, origin: start(), moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove(e: ReactPointerEvent<HTMLElement>) {
      const g = drag.current;
      if (!g || g.id !== e.pointerId) return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (!g.moved && Math.hypot(dx, dy) < 6) return;
      g.moved = true;
      move(g.origin, dx, dy);
    },
    onPointerUp: release, onPointerCancel: release, onLostPointerCapture: release,
    onClickCapture(e: ReactMouseEvent<HTMLElement>) {
      if (suppress.current && e.detail !== 0) { e.preventDefault(); e.stopPropagation(); }
      suppress.current = false;
    },
  };
}
function origin(node: HTMLElement | null): Point {
  const r = node!.getBoundingClientRect();
  return { x: r.left, y: r.top };
}
function fit(node: HTMLElement, x: number, y: number): Point {
  return { x: Math.max(0, Math.min(x, innerWidth - node.offsetWidth)), y: Math.max(0, Math.min(y, innerHeight - node.offsetHeight)) };
}
function position(p: Point | null) {
  return p ? { left: p.x, top: p.y, right: "auto", bottom: "auto" } : undefined;
}

type Props = { page: Page; signedIn: boolean; problemId?: number; open: boolean; setOpen: (open: boolean) => void; blocked: boolean;
  attachment: Attachment | null; clearAttachment: () => void };
export default function GlobalAssistant({ page, signedIn, problemId, open, setOpen, blocked, attachment, clearAttachment }: Props) {
  const orb = useRef<HTMLButtonElement>(null), panel = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null), draftBox = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null), closeBtn = useRef<HTMLButtonElement>(null);
  const phase = useRef(1.25), boost = useRef(0), hand = useRef(false);
  const actionTouch = useRef<{ node: HTMLElement; x: number; y: number } | null>(null);
  const [orbPos, setOrbPos] = useState<Point | null>(null), [panelPos, setPanelPos] = useState<Point | null>(null);
  const [draft, setDraft] = useState(""), [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false), [image, setImage] = useState("");
  const [imageError, setImageError] = useState(""), [imageLoading, setImageLoading] = useState(false);
  const upload = useRef<HTMLInputElement>(null), active = useRef<AbortController | null>(null);
  const imageRevision = useRef(0);
  useEffect(() => () => { active.current?.abort(); imageRevision.current++; }, []);

  const orbDrag = useDrag(() => origin(orb.current), (p, dx, dy) => {
    setOrbPos(fit(orb.current!, p.x + dx, p.y + dy)); setPanelPos(null);
  }, undefined, () => setOpen(true));
  const headerDrag = useDrag(() => origin(panel.current), (p, dx, dy) => setPanelPos(fit(panel.current!, p.x + dx, p.y + dy)));
  const ringDrag = useDrag(() => ({ x: phase.current, y: 0 }), (p, dx, dy) => {
    hand.current = true; boost.current = 0; phase.current = p.x + (dx - .45 * dy) * .028;
    const ctx = canvas.current?.getContext("2d"); if (ctx) renderRing(ctx, phase.current);
  }, () => { hand.current = false; }, spinOnce);
  function spinOnce() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      phase.current += .25;
      const ctx = canvas.current?.getContext("2d");
      if (ctx) renderRing(ctx, phase.current);
    } else boost.current = Math.min(8, boost.current + 5.2);
  }

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || blocked) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0, last = performance.now();
    function tick(t: number) {
      if (t - last >= 1000 / 32) {
        const dt = Math.min(.08, (t - last) / 1000); last = t;
        if (!hand.current) phase.current += dt * ((open ? .76 : .46) + boost.current);
        boost.current *= Math.exp(-2.4 * dt);
        renderRing(ctx!, phase.current);
      }
      frame = requestAnimationFrame(tick);
    }
    function sync() {
      cancelAnimationFrame(frame); last = performance.now(); renderRing(ctx!, phase.current);
      if (!document.hidden && !reduced.matches) frame = requestAnimationFrame(tick);
    }
    sync(); document.addEventListener("visibilitychange", sync); reduced.addEventListener("change", sync);
    return () => { cancelAnimationFrame(frame); document.removeEventListener("visibilitychange", sync); reduced.removeEventListener("change", sync); };
  }, [open, blocked]);

  useLayoutEffect(() => {
    function resize() {
      if (open && panel.current) {
        const n = panel.current;
        setPanelPos(p => p ? fit(n,p.x,p.y) : orbPos ? fit(n, orbPos.x < innerWidth/2 ? orbPos.x : orbPos.x + 70 - n.offsetWidth, orbPos.y + 70 - n.offsetHeight) : null);
      } else if (orb.current) {
        const n = orb.current;
        setOrbPos(p => { if (!p) return null; const v = fit(n,p.x,p.y); return v.x===p.x && v.y===p.y ? p : v; });
      }
    }
    resize(); addEventListener("resize",resize); return () => removeEventListener("resize",resize);
  }, [open, orbPos]);
  useEffect(() => {
    if (!open || blocked) return;
    (innerWidth > 700 ? draftBox.current : closeBtn.current)?.focus({ preventScroll: true });
    function key(e: KeyboardEvent) { if (e.key === "Escape") close(); }
    addEventListener("keydown",key); return () => removeEventListener("keydown",key);
  }, [open, blocked]);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [entries, open]);
  function close() { setOpen(false); requestAnimationFrame(() => orb.current?.focus({ preventScroll: true })); }
  function reset() {
    active.current?.abort(); active.current = null; imageRevision.current++;
    setEntries([]); setBusy(false); setImage(""); setImageError(""); setImageLoading(false);
    setDraft(""); clearAttachment(); draftBox.current?.focus();
  }
  async function chooseImage(file?: File) {
    if (!file) return;
    const revision = ++imageRevision.current;
    setImageLoading(true); setImageError("");
    try {
      const pixels = await screenshotForAssistant(file);
      if (revision === imageRevision.current) setImage(pixels);
    } catch (e) {
      if (revision === imageRevision.current) setImageError(e instanceof Error ? e.message : "截图读取失败");
    } finally { if (revision === imageRevision.current) setImageLoading(false); }
  }
  async function send(preset?: string) {
    const question = preset ?? (draft.trim() || (image || attachment ? "请根据我附上的内容，给我一个排查方向。" : ""));
    if (!question || active.current || imageLoading) return;
    const entry: Entry = { page, question, attachment, imageAttached: !!image, answer: "正在查询…" };
    setDraft("");
    clearAttachment();
    setImage(""); setImageError("");
    if (!signedIn) {
      setEntries(old => [...old, { ...entry, ...guide(question, page), source: "站内导览" }]);
      return;
    }
    const index = entries.length;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true); setEntries(old => [...old, entry]);
    function update(fields: Partial<Entry>) {
      if (!controller.signal.aborted) setEntries(old => old.map((item, i) => i === index ? { ...item, ...fields } : item));
    }
    try {
      await askAssistant({ question, page, problem: attachment?.problem ?? problemId, language: attachment?.language,
        selection: attachment?.kind === "代码" ? attachment.text : undefined, run: attachment?.runId,
        image: image || undefined, submission: attachment?.submissionId, parent: entries[index - 1]?.turnId }, controller.signal, result => {
        update({ answer: result.error || result.answer || (result.status === "queued" ? "等待助教接收…" : "正在分析…"),
          source: result.source, turnId: result.status === "succeeded" ? result.id : undefined,
          link: result.link === "code" ? ["打开云码空间", "#/code"] : result.link === "campus" ? ["打开高校空间", "#/campus"] : undefined });
      });
    } catch (e) { update({ answer: e instanceof Error ? e.message : "助教暂时无法回答。" }); }
    finally { if (active.current === controller) { active.current = null; setBusy(false); } }
  }
  const graphic = <canvas ref={canvas} aria-hidden="true" width={open ? 320 : 180} height={open ? 320 : 180} />;
  if (!open) return <button className="zh-orb" ref={orb} style={position(orbPos)} aria-label="打开知环助手"
    {...orbDrag} onClick={() => setOpen(true)}>{graphic}</button>;
  return <aside className="zh-panel" ref={panel} style={position(panelPos)} aria-label="知环助手"
    onTouchStart={e => {
      const node = (e.target as Element).closest<HTMLElement>("button, a[href]");
      const t = e.touches[0];
      actionTouch.current = e.touches.length === 1 && node && !node.closest(".zh-stage")
        ? { node, x: t.clientX, y: t.clientY } : null;
    }}
    onTouchCancel={() => { actionTouch.current = null; }}
    onTouchEnd={e => {
      // Some touch browsers suppress the next synthesized click after moving a fixed panel.
      const tap = actionTouch.current, t = e.changedTouches[0];
      actionTouch.current = null;
      if (!tap || !e.cancelable || Math.hypot(t.clientX - tap.x, t.clientY - tap.y) > 6 ||
          !tap.node.contains(document.elementFromPoint(t.clientX,t.clientY))) return;
      e.preventDefault();
      tap.node.click();
    }}>
    <div className="zh-bar"><div className="zh-handle" {...headerDrag}><b>知环</b><small>全站学习助手</small></div>
      <button aria-label="新对话" title="新对话" onClick={reset}><SquarePen size={17}/></button>
      <button ref={closeBtn} aria-label="收起助手" title="收起" onClick={close}><Minus size={18}/></button></div>
    <div className="zh-stage"><button aria-label="让折环加速旋转" {...ringDrag} onClick={spinOnce}>{graphic}</button></div>
    <div className="zh-stream" ref={scroll}>
      {entries.length===0 && <><h2>{prompts[page][0]}</h2>{prompts[page].slice(1).map(q=><button className="zh-suggest" key={q} onClick={()=>send(q)}>{q}<span aria-hidden="true">↗</span></button>)}</>}
      <div role="log" aria-live="polite">{entries.map((e,i)=><div key={i} className="zh-turn"><div className="zh-mine"><small>{e.page}{e.imageAttached && " · 已附截图"}</small>{e.question}{e.attachment && <pre>{e.attachment.text}</pre>}</div><p>{e.answer}</p>{e.source && <small>{e.source}</small>} {e.link && <a href={e.link[1]}>{e.link[0]} ↗</a>}</div>)}</div>
    </div>
    <form className="zh-compose" onSubmit={e=>{e.preventDefault();send();}}>
      <small>当前页面 · {page}</small>{attachment && <button type="button" className="zh-attachment" aria-label="移除附带内容" onClick={clearAttachment}>已附{attachment.kind} <X size={12}/></button>}
      {image && <button type="button" className="zh-image" aria-label="移除截图" onClick={()=>setImage("")}><img src={image} alt="待发送截图"/> 移除</button>}
      {imageError && <small role="alert">{imageError}</small>}
      {imageLoading && <small role="status">正在准备截图…</small>}
      <textarea ref={draftBox} rows={2} maxLength={2000} value={draft} aria-label="给知环发消息" placeholder="问知环…" onChange={e=>setDraft(e.target.value)}
        onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.nativeEvent.keyCode!==229){e.preventDefault();send();}}}/>
      <div className="zh-tools"><small>{signedIn ? "提问与所附内容可发送至 DeepSeek Flash" : "访客 · 站内导览"}</small>
        {signedIn && <><input hidden ref={upload} type="file" accept="image/png,image/jpeg,image/webp" aria-label="选择截图" onChange={e=>{void chooseImage(e.target.files?.[0]); e.target.value="";}}/>
          <button type="button" aria-label="附上截图" title="附上截图" onClick={()=>upload.current?.click()}><ImagePlus size={16}/></button></>}
        <button type="submit" aria-label="发送消息" disabled={busy||imageLoading||(!draft.trim()&&!attachment&&!image)}><ArrowUp size={17}/></button></div>
    </form>
  </aside>;
}
