import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent } from "react";
import { ArrowUp, ImagePlus, Mic, MonitorUp, Minus, SquarePen, X } from "lucide-react";
import { askAssistant, screenshotForAssistant, type Diagnosis } from "./assistantApi";
import { useAssistantMedia } from "./assistantMedia";
import AssistantImageCrop from "./AssistantImageCrop";
import { editorEvidence } from "./tutorEvidence";
import { renderRing } from "./renderRing";
import type { Attachment } from "./CloudSpace";
import "./assistant.css";

type Page = "首页" | "高校空间" | "云码空间";
type Point = { x: number; y: number };
type Entry = { page: Page; question: string; attachment: Attachment | null; answer: string; link?: [string, string];
  diagnosis?: Diagnosis; source?: string; imageAttached?: boolean; screenAttached?: boolean; turnId?: string };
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
  const [hintLevel, setHintLevel] = useState(0);
  const [imageVersion, setImageVersion] = useState('unknown'), [uploadHash, setUploadHash] = useState('');
  const [cropping, setCropping] = useState(false), [voiceDraft, setVoiceDraft] = useState(false);
  const [mediaInfo, setMediaInfo] = useState<'screen' | 'voice' | null>(null);
  const [runFrame, setRunFrame] = useState<{ image: string; run?: string } | null>(null);
  const [useRunFrame, setUseRunFrame] = useState(false);
  const media = useAssistantMedia(text => {
    setDraft(prev => (prev ? prev.trimEnd() + ' ' + text : text).slice(0, 2000));
    setVoiceDraft(true);
    draftBox.current?.focus();
  });
  useEffect(() => {
    setRunFrame(null); setUseRunFrame(false);
    if (media.screen !== 'active') return;
    let frame = 0, version = 0;
    // Wait for the newly rendered public result to reach the shared video.
    const player = media.preview ? document.querySelector<HTMLVideoElement>('.zh-sharing video') : null;
    const onRun = () => {
      const epoch = ++version;
      if (!player?.requestVideoFrameCallback) return;
      player.cancelVideoFrameCallback(frame);
      frame = player.requestVideoFrameCallback(async () => {
        if (version !== epoch) return;
        try {
          const pixels = media.capture();
          const evidence = await editorEvidence(problemId, 'last');
          if (version === epoch) { setRunFrame({ image: pixels, run: evidence.run }); setUseRunFrame(false); }
        } catch { if (version === epoch) setRunFrame(null); }
      });
    };
    window.addEventListener('zhihuan:run-complete', onRun);
    return () => {
      version++;
      player?.cancelVideoFrameCallback?.(frame);
      window.removeEventListener('zhihuan:run-complete', onRun);
    };
  }, [media.screen, media.preview, problemId]);
  useEffect(() => {
    function clearMediaDraft() {
      imageRevision.current++;
      setImage(""); setImageLoading(false); setImageError(""); setUploadHash('');
      setCropping(false); setMediaInfo(null); setVoiceDraft(false); setDraft('');
    }
    window.addEventListener('hashchange', clearMediaDraft);
    return () => window.removeEventListener('hashchange', clearMediaDraft);
  }, []);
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
  function close() { media.stopAll(); setMediaInfo(null); setOpen(false); requestAnimationFrame(() => orb.current?.focus({ preventScroll: true })); }
  function reset() {
    active.current?.abort(); active.current = null; imageRevision.current++;
    setEntries([]); setBusy(false); setImage(""); setImageError(""); setImageLoading(false);
    media.stopAll(); setVoiceDraft(false); setMediaInfo(null); setCropping(false); setHintLevel(0);
    setDraft(""); clearAttachment(); draftBox.current?.focus();
  }
  async function chooseImage(file?: File) {
    if (!file) return;
    const revision = ++imageRevision.current;
    setImageLoading(true); setImageError("");
    try {
      const [pixels, editor] = await Promise.all([screenshotForAssistant(file), editorEvidence(attachment?.problem ?? problemId)]);
      if (revision === imageRevision.current) {
        setImage(pixels); setUploadHash(editor.code_revision || ''); setImageVersion('unknown'); setCropping(false);
      }
    } catch (e) {
      if (revision === imageRevision.current) setImageError(e instanceof Error ? e.message : "截图读取失败");
    } finally { if (revision === imageRevision.current) setImageLoading(false); }
  }
  async function send(preset?: string) {
    const shared = media.screen === 'active';
    const question = preset ?? (draft.trim() || (image || shared || attachment ? "请根据我附上的内容，给我一个排查方向。" : ""));
    if (!question || active.current || imageLoading || cropping || media.voice !== 'idle' || media.screen === 'requesting') return;
    let pixels = image;
    if (shared) {
      try {
        const liveFrame = media.capture();
        pixels = useRunFrame && runFrame ? runFrame.image : liveFrame;
      }
      catch (e) { setImageError(e instanceof Error ? e.message : '无法读取共享画面'); return; }
    }
    const entry: Entry = { page, question, attachment, screenAttached: shared, imageAttached: !!pixels, answer: "正在查询…" };
    const fromVoice = !preset && voiceDraft;
    setVoiceDraft(false); setMediaInfo(null);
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
      const problem = attachment?.problem ?? problemId;
      const evidence = await editorEvidence(problem, shared ? 'current' : 'none');
      if (controller.signal.aborted) return;
      await askAssistant({ ...evidence, question, page, problem, language: attachment?.language ?? evidence.language,
        selection: attachment?.kind === "代码" ? attachment.text : undefined, run: attachment?.runId ?? (shared && useRunFrame ? runFrame?.run : evidence.run),
        selection_line: attachment?.selection_line, attached_revision: attachment?.attached_revision,
        hint_level: hintLevel || undefined, voice_confirmed: fromVoice || undefined,
        image_source: shared ? 'screen' : pixels ? 'upload' : undefined,
        image_revision: shared ? 'unknown' : pixels ? (imageVersion === 'current' && uploadHash ? uploadHash : imageVersion) : undefined,
        image: pixels || undefined, submission: attachment?.submissionId, parent: entries[index - 1]?.turnId }, controller.signal, result => {
        update({ answer: result.error || result.answer || (result.status === "queued" ? "等待助教接收…" : "正在分析…"),
          source: result.source, diagnosis: result.diagnosis ?? undefined, turnId: result.status === "succeeded" ? result.id : undefined,
          link: result.link === "code" ? ["打开云码空间", "#/code"] : result.link === "campus" ? ["打开高校空间", "#/campus"] : undefined });
      });
    } catch (e) { update({ answer: e instanceof Error ? e.message : "助教暂时无法回答。" }); }
    finally { if (active.current === controller) { active.current = null; setBusy(false); } }
  }
  const graphic = <canvas ref={canvas} aria-hidden="true" width={open ? 320 : 180} height={open ? 320 : 180} />;
  if (!open) return <button className="zh-orb" ref={orb} style={position(orbPos)} aria-label="打开知环助手"
    {...orbDrag} onClick={() => setOpen(true)}>{graphic}</button>;
  const sharing = media.screen === 'active';
  return <>
    {sharing && <div aria-hidden="true" className="zh-share-viewport" />}
    <aside className={sharing ? "zh-panel zh-panel-sharing" : "zh-panel"} ref={panel} style={position(panelPos)} aria-label="知环助手"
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
    <div className="zh-stage" hidden={sharing || cropping}><button aria-label="让折环加速旋转" {...ringDrag} onClick={spinOnce}>{graphic}</button></div>
    <div className="zh-stream" ref={scroll}>
      {entries.length===0 && <><h2>{prompts[page][0]}</h2>{prompts[page].slice(1).map(q=><button className="zh-suggest" key={q} onClick={()=>send(q)}>{q}<span aria-hidden="true">↗</span></button>)}</>}
      <div role="log" aria-live="polite">{entries.map((e,i)=><div key={i} className="zh-turn"><div className="zh-mine"><small>{e.page}{e.screenAttached ? " · 共享画面" : e.imageAttached && " · 已附截图"}</small>{e.question}{e.attachment && <pre>{e.attachment.text}</pre>}</div><p>{e.answer}</p>{e.diagnosis && e.diagnosis.status !== 'unavailable' && <details className="zh-diagnosis">
        <summary>{e.diagnosis.status === 'needs_evidence' ? '补充材料与依据' : '查看诊断依据'}</summary>
        {e.diagnosis.status === 'diagnosed' && <div>{e.diagnosis.intent_label} · {e.diagnosis.concept_label}</div>}
        <div>引用材料 · {e.diagnosis.evidence.join('、')}</div>
        {e.diagnosis.next_step && <div>下一步 · {e.diagnosis.next_step}</div>}
        {e.diagnosis.knowledge_card && <div>知识提示 · {e.diagnosis.knowledge_card}</div>}
      </details>}{e.source && <small>{e.source}</small>} {e.link && <a href={e.link[1]}>{e.link[0]} ↗</a>}</div>)}</div>
    </div>
    <form className="zh-compose" onSubmit={e=>{e.preventDefault();send();}}>
      <small>当前页面 · {page}</small>{attachment && <button type="button" className="zh-attachment" aria-label="移除附带内容" onClick={clearAttachment}>已附{attachment.kind} <X size={12}/></button>}
      {signedIn && page === "云码空间" && <label className="zh-hint-level">提示深度 <select value={hintLevel} onChange={e => setHintLevel(Number(e.target.value))}>
        <option value={0}>自动</option><option value={1}>概念点拨</option><option value={2}>排查方法</option><option value={3}>局部定位</option>
      </select></label>}
      {image && !cropping && <div className="zh-media-row">
        <button type="button" className="zh-image" aria-label="移除截图" onClick={()=>setImage("")}><img src={image} alt="待发送截图"/> 移除</button>
        <button type="button" onClick={()=>setCropping(true)}>裁剪</button>
        <label>截图版本 <select aria-label="截图版本" value={imageVersion} onChange={e => setImageVersion(e.target.value)}>
          <option value="unknown">不确定</option><option value="current">选择截图时的代码</option><option value="previous">旧版代码</option>
        </select></label></div>}
      {image && cropping && <AssistantImageCrop image={image} onCrop={result => { setImage(result); setCropping(false); }} onClose={() => setCropping(false)}/>}
      {mediaInfo === 'screen' && <div className="zh-media-notice"><small>请选择需要求助的标签页。仅在发送问题时向知环附上画面。运行结束时会在此设备暂存一帧，可在提问时选用。</small>
        <button type="button" onClick={() => { setMediaInfo(null); void media.share(); }}>选择共享画面</button>
        <button type="button" onClick={() => setMediaInfo(null)}>取消</button></div>}
      {mediaInfo === 'voice' && <div className="zh-media-notice"><small>录音最多 30 秒，结束后交给 DeepSeek 转写。你可以校对后再发送问题。</small>
        <button type="button" onClick={() => { setMediaInfo(null); void media.startVoice(); }}>开始录音</button>
        <button type="button" onClick={() => setMediaInfo(null)}>取消</button></div>}
      {media.screen === 'requesting' && <div className="zh-media-row" role="status">正在选择共享画面 <button type="button" onClick={media.stopScreen}>取消共享</button></div>}
      {media.preview && <div className="zh-sharing">
        <video aria-label="共享画面预览" ref={el => { if (el && el.srcObject !== media.preview) el.srcObject = media.preview; }} muted autoPlay playsInline/>
        <div><strong className="zh-sharing-status" role="status">正在共享屏幕</strong><small>{useRunFrame ? '发送时附上运行结束画面' : '发送问题时附上此刻画面'}</small>
        <button type="button" onClick={media.stopScreen}>停止共享</button></div>
        {runFrame && <label className="zh-run-frame"><input type="checkbox" checked={useRunFrame} onChange={e => setUseRunFrame(e.target.checked)}/>
          <img src={runFrame.image} alt="最近运行结束画面"/> 附上运行结束时的画面</label>}</div>}
      {media.voice !== 'idle' && <div className="zh-media-row" role="status">
        {media.voice === 'recording' ? '正在录音' : media.voice === 'transcribing' ? '正在转写…' : '等待麦克风授权…'}
        {media.voice === 'recording' && <button type="button" onClick={media.finishVoice}>结束并转写</button>}
        <button type="button" onClick={media.cancelVoice}>取消语音</button></div>}
      {voiceDraft && <small role="status">请核对输入框中的转写，确认后发送。</small>}
      {media.error && <small role="alert">{media.error}</small>}
      {imageError && <small role="alert">{imageError}</small>}
      {imageLoading && <small role="status">正在准备截图…</small>}
      <textarea ref={draftBox} rows={2} maxLength={2000} value={draft} aria-label="给知环发消息" placeholder="问知环…" onChange={e=>{setDraft(e.target.value); if (!e.target.value.trim()) setVoiceDraft(false);}}
        onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.nativeEvent.keyCode!==229){e.preventDefault();send();}}}/>
      <div className="zh-tools"><small>{signedIn ? "提问与所附内容可发送至 DeepSeek Flash" : "访客 · 站内导览"}</small>
        {signedIn && <><input hidden ref={upload} type="file" accept="image/png,image/jpeg,image/webp" aria-label="选择截图" onChange={e=>{void chooseImage(e.target.files?.[0]); e.target.value="";}}/>
          <button type="button" aria-label="共享屏幕" title="共享屏幕" disabled={!!image || imageLoading || media.screen !== 'idle'} onClick={() => setMediaInfo(info => info === 'screen' ? null : 'screen')}><MonitorUp size={16}/></button>
          <button type="button" aria-label="语音提问" title="语音提问" disabled={media.voice !== 'idle'} onClick={() => setMediaInfo(info => info === 'voice' ? null : 'voice')}><Mic size={16}/></button>
          <button type="button" aria-label="附上截图" title="附上截图" disabled={media.screen !== 'idle'} onClick={()=>upload.current?.click()}><ImagePlus size={16}/></button></>}
        <button type="submit" aria-label="发送消息" disabled={busy || imageLoading || cropping || media.voice !== 'idle' || media.screen === 'requesting' || (!draft.trim() && !attachment && !image && media.screen !== 'active')}><ArrowUp size={17}/></button></div>
    </form>
    </aside>
  </>;
}
