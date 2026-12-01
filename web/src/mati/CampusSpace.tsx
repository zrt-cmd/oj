import { useCallback, useEffect, useRef, useState, type DependencyList, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  listAllProblems, displayCode, problemLink, getProgress, listClassrooms, createClassroom, joinClassroom,
  listMembers, enrollMember, removeMember, listAssignments, createAssignment, publishAssignment,
  getResults, myAssignmentCompletion, teacherOverview, downloadResults,
  type Assignment, type Classroom, type User, type Member, type ResultRow,
} from "./spacesApi";
import { api, ApiError } from "../school/api";
import { EmptyState, ErrorState, Forbidden, Skeleton } from "./States";
import { cell, type Tone } from "../school/status";
import { usePolling } from "../school/usePoll";
import "./campus.css";

/* ---------- 数据加载：状态四件套统一入口 ---------- */

type Phase = "loading" | "ready" | "error" | "forbidden";
interface Load<T> {
  phase: Phase; data: T | null; message: string;
  reload: () => Promise<void>; refresh: () => Promise<void>;
}

/** refresh 静默刷新，reload 回到骨架。 */
function useLoad<T>(fetcher: () => Promise<T>, deps: DependencyList): Load<T> {
  const [snap, setSnap] = useState<{ phase: Phase; data: T | null; message: string }>({ phase: "loading", data: null, message: "" });
  const fn = useRef(fetcher);
  fn.current = fetcher;
  const seq = useRef(0);
  const run = useCallback(async (soft: boolean) => {
    const ticket = ++seq.current;
    if (!soft) setSnap({ phase: "loading", data: null, message: "" });
    try {
      const data = await fn.current();
      if (ticket === seq.current) setSnap({ phase: "ready", data, message: "" });
    } catch (err) {
      if (ticket !== seq.current) return;
      const message = err instanceof Error ? err.message : "加载失败，请稍后重试。";
      setSnap({ phase: err instanceof ApiError && err.status === 403 ? "forbidden" : "error", data: null, message });
    }
  }, []);
  useEffect(() => {
    void run(false);
    return () => { seq.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { ...snap, reload: () => run(false), refresh: () => run(true) };
}

function Gate<T>({ load, rows = 3, children }: { load: Load<T>; rows?: number; children: (data: T) => ReactNode }) {
  if (load.phase === "loading") return <Skeleton rows={rows} />;
  if (load.phase === "forbidden") return <Forbidden />;
  if (load.phase === "error") return <ErrorState message={load.message} onRetry={load.reload} />;
  return <>{children(load.data as T)}</>;
}

/* ---------- 小件 ---------- */

function Dot({ tone }: { tone: Tone }) {
  return <span className={`cs-dot cs-dot--${tone}`} aria-hidden="true" />;
}
function StatusText({ tone, text }: { tone: Tone; text: string }) {
  return <span className="cs-status"><Dot tone={tone} />{text}</span>;
}
function Inline({ kind, text }: { kind: "error" | "ok"; text: string }) {
  if (!text) return null;
  return <p className={`cs-msg cs-msg--${kind}`} role={kind === "error" ? "alert" : "status"}>{text}</p>;
}
function fmtDateTime(iso: string | null): string {
  if (!iso) return "不限时";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "时间未知" : d.toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}
function fmtDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("zh-CN");
}

type StatIcon = "my-class" | "in-progress" | "accepted" | "completed" | "classrooms" | "roster" | "published" | "review";

function Stats({ items }: { items: { label: string; value: number | null; title?: string; error?: string; onRetry?: () => void; icon: StatIcon }[] }) {
  return (
    <div className="cs-stats" role="group" aria-label="概览统计">
      {items.map(s => (
        <div className="cs-stat" key={s.label} title={s.error ?? s.title}>
          <svg className="cs-stat-icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false" strokeLinecap="round" strokeLinejoin="round">
            <use href={`/brand/campus-stats.svg#${s.icon}`} width="48" height="48" />
          </svg>
          <span className="cs-stat-num num" aria-busy={s.value === null && !s.error}>{s.value === null ? "—" : s.value}</span>
          <span className="cs-stat-label">{s.label}</span>
          {s.error && <button type="button" className="cs-stat-retry" onClick={s.onRetry}>加载失败 · 重试</button>}
        </div>
      ))}
    </div>
  );
}

const FOCUSABLE = 'button, input, [href], select, textarea, [tabindex]:not([tabindex="-1"])';

/** 通用模态：焦点圈 + Esc 关闭 + 背景滚动锁（与 AuthModal 同纪律）。 */
function Modal({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const first = box.current?.querySelector<HTMLElement>("input, select, textarea") ?? box.current?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const y = window.scrollY;
    const prev = { pos: document.body.style.position, top: document.body.style.top, w: document.body.style.width };
    document.body.style.position = "fixed";
    document.body.style.top = `-${y}px`;
    document.body.style.width = "100%";
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") { close.current(); return; }
      if (e.key !== "Tab" || !box.current) return;
      const items = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => !el.hasAttribute("disabled"));
      if (!items.length) return;
      const head = items[0], tail = items[items.length - 1];
      if (e.shiftKey && document.activeElement === head) { e.preventDefault(); tail.focus(); }
      else if (!e.shiftKey && document.activeElement === tail) { e.preventDefault(); head.focus(); }
    };
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("keydown", onKey);
      document.body.style.position = prev.pos;
      document.body.style.top = prev.top;
      document.body.style.width = prev.w;
      window.scrollTo(0, y);
      requestAnimationFrame(() => opener?.focus?.()); // 焦点归还触发器
    };
  }, []);
  return (
    <div className="mt-mask" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`mt-modal cs-modal${wide ? " cs-modal--wide" : ""}`} ref={box} role="dialog" aria-modal="true" aria-label={title} style={{ position: "relative" }}>
        <button className="mt-close" aria-label="关闭" onClick={onClose}>×</button>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

/* ---------- 入口 ---------- */

export default function CampusSpace({ user: me, onLogin }: { user: User | null; onLogin: () => void }) {

  if (!me) return (
    <section className="mt-band mt-stub mt-campus mt-campus-entry">
      <div className="mt-card">
        <iframe className="mt-campus-seal" src="/media/seal/index.html" title="广州理工学院校徽交互动效" />
        <div className="mt-campus-copy">
          <div className="mt-stub-head"><h1>高校空间</h1></div>
          <p className="mt-campus-overview">
            班级与成员管理、作业布置、成绩矩阵与 CSV 导出按角色开放：
            教师组织教学，学生入班跟进作业。
          </p>
          <p className="mt-campus-roles">
            <span>教师管理班级、布置作业、查看成绩。</span>
            <span>学生加入班级、完成练习、跟进作业。</span>
          </p>
          <div className="cta">
            <a className="mt-btn mt-btn-pill mt-campus-back-desktop" href="#/">返回首页</a>
            <button className="mt-btn mt-btn-solid" onClick={onLogin}>登录<span className="mt-campus-login-suffix">高校空间</span></button>
            <a className="mt-campus-back-mobile" href="#/">返回首页</a>
          </div>
        </div>
      </div>
    </section>
  );

  const isTeacher = me.role === "teacher";
  return (
    <section className="mt-band cs-space" aria-label="高校空间">
      <header className="cs-hero">
        <iframe className="cs-hero-seal" src="/media/seal/index.html" title="校徽莫比乌斯环交互动效" />
        <div className="cs-hero-copy">
          <div className="cs-head-title">
            <h1>高校空间</h1>
          </div>
          <p className="cs-hero-slogan">教与学，同环而行。</p>
          <p className="cs-head-sub">
            <span className="mt-chip">{isTeacher ? "教师视图" : "学生视图"}</span>
            <span>{isTeacher
              ? `Hi，${me.first_name}。管班级、布作业、看成绩——你的教学工作台已就绪。`
              : `Hi，${me.first_name}。入班、选题、写代码——每一环都算数。`}</span>
          </p>
        </div>
      </header>
      {isTeacher ? <TeacherView me={me} /> : <StudentView me={me} />}
    </section>
  );
}

function ClassCardContent({ classroom }: { classroom: Classroom }) {
  return <>
    <strong>{classroom.name}</strong>
    <span>{classroom.student_count} 名学生</span>
  </>;
}

function ClassPicker({ classes, selectedId, onSelect, controlsDetails = false }: {
  classes: Classroom[];
  selectedId: number | null;
  onSelect: (id: number) => void;
  controlsDetails?: boolean;
}) {
  const index = Math.max(0, classes.findIndex(c => c.id === selectedId));
  const current = classes[index];
  return <>
    <ul className="cs-class-stack" aria-label="班级列表">
      {classes.map(c => <li key={c.id}>
        {controlsDetails
          ? <button className="cs-class-card" type="button" aria-pressed={c.id === current.id} onClick={() => onSelect(c.id)}>
              <ClassCardContent classroom={c} />
            </button>
          : <div className="cs-class-card"><ClassCardContent classroom={c} /></div>}
      </li>)}
    </ul>
    <div className="cs-class-card cs-class-current" aria-live="polite" aria-atomic="true">
      <ClassCardContent classroom={current} />
    </div>
    {classes.length > 1 && <div className="cs-class-pager" role="group" aria-label="班级翻页">
      <button type="button" aria-label="上一个班级" disabled={index === 0} onClick={() => onSelect(classes[index - 1].id)}>‹</button>
      <span>{index + 1}/{classes.length}</span>
      <button type="button" aria-label="下一个班级" disabled={index === classes.length - 1} onClick={() => onSelect(classes[index + 1].id)}>›</button>
    </div>}
  </>;
}

/* ---------- 学生视图：我的学习 ---------- */

function StudentView({ me }: { me: User }) {
  const classrooms = useLoad(() => listClassrooms(), [me.id]);
  const assignments = useLoad(() => listAssignments(), [me.id]);
  const completion = useLoad(() => myAssignmentCompletion(), [me.id]);
  const progress = useLoad(() => getProgress(), [me.id]);
  const [joinOpen, setJoinOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [selectedClassId, setSelectedClassId] = useState<number | null>(null);

  const items = completion.data ?? [];
  const refreshAll = () => { classrooms.refresh(); assignments.refresh(); completion.refresh(); progress.refresh(); };
  const retryAll = () => { classrooms.reload(); assignments.reload(); completion.reload(); progress.reload(); };
  usePolling(true, async () => { await Promise.all([assignments.refresh(), completion.refresh(), progress.refresh()]); }, 5000);

  return <>
    <Stats items={[
      { label: "我的班级", icon: "my-class", value: classrooms.data ? classrooms.data.results.length : null },
      { label: "进行中作业", icon: "in-progress", value: completion.data ? items.filter(i => i.state === "doing").length : null },
      { label: "已通过题", icon: "accepted", value: progress.data ? progress.data.solved : null },
      { label: "已完成作业", icon: "completed", value: completion.data ? items.filter(i => i.state === "done").length : null },
    ]} />
    <div className="cs-student-grid">
      <section className="cs-col" aria-label="我的班级">
        <div className="mt-sec-h">
          <h2>我的班级</h2>
          <button type="button" className="mt-btn mt-btn-pill cs-btn-sm" onClick={() => setJoinOpen(true)}>加入班级</button>
        </div>
        <div>
          {notice && <div className="cs-form-msgs"><Inline kind="ok" text={notice} /></div>}
          <Gate load={classrooms} rows={2}>
            {data => data.results.length === 0
              ? <EmptyState
                  title="还没有加入班级"
                  hint="向任课老师索取班级码后入班。"
                  action={<button type="button" className="mt-btn mt-btn-pill cs-btn-sm" onClick={() => setJoinOpen(true)}>加入班级</button>}
                />
              : <ClassPicker classes={data.results} selectedId={selectedClassId} onSelect={setSelectedClassId} />}
          </Gate>
        </div>
      </section>

      <section className="cs-col" aria-label="作业完成度">
        <div className="mt-sec-h"><h2>作业完成度</h2><a className="cs-practice-link" href="#/code">去云码空间练习</a></div>
        <div className="mt-card">
          {completion.phase === "loading" || assignments.phase === "loading" ? <Skeleton rows={3} />
            : completion.phase === "forbidden" || assignments.phase === "forbidden" ? <Forbidden />
            : completion.phase === "error" ? <ErrorState message={completion.message} onRetry={retryAll} />
            : assignments.phase === "error" ? <ErrorState message={assignments.message} onRetry={retryAll} />
            : <CompletionList items={completion.data ?? []} metas={assignments.data?.results ?? []} onJoin={() => setJoinOpen(true)} />}
        </div>
      </section>
    </div>
    {joinOpen && (
      <JoinModal
        onClose={() => setJoinOpen(false)}
        onJoined={c => { setJoinOpen(false); setNotice(`已加入「${c.name}」。`); refreshAll(); }}
      />
    )}
  </>;
}

function JoinModal({ onClose, onJoined }: { onClose: () => void; onJoined: (c: Classroom) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) { setError("请输入班级码，向任课老师索取。"); return; }
    setBusy(true); setError("");
    try {
      onJoined(await joinClassroom(trimmed));
    } catch (err) {
      setError(err instanceof Error ? err.message : "入班失败，请重试。");
      setBusy(false);
    }
  }

  return (
    <Modal title="加入班级" onClose={onClose}>
      <form onSubmit={e => void submit(e)}>
        <div className="cs-field">
          <label htmlFor="cs-join-code">班级码</label>
          <input id="cs-join-code" className="cs-input" value={code} onChange={e => setCode(e.target.value)} placeholder="向任课老师索取" autoComplete="off" />
        </div>
        <Inline kind="error" text={error} />
        <button className="mt-btn mt-btn-solid" type="submit" disabled={busy}>{busy ? "加入中…" : "加入班级"}</button>
      </form>
    </Modal>
  );
}

const STATE_META: Record<"none" | "doing" | "done" | "late", { text: string; tone: Tone }> = {
  none: { text: "未开始", tone: "muted" },
  doing: { text: "进行中", tone: "info" },
  done: { text: "已完成", tone: "ok" },
  late: { text: "已截止", tone: "warn" },
};

function CompletionList({ items, metas, onJoin }: {
  items: Awaited<ReturnType<typeof myAssignmentCompletion>>; metas: Assignment[]; onJoin: () => void;
}) {
  if (items.length === 0) return (
    <EmptyState
      title="暂无作业"
      hint="加入班级后，老师布置的作业会出现在这里。"
      action={<button type="button" className="mt-btn mt-btn-pill cs-btn-sm" onClick={onJoin}>加入班级</button>}
    />
  );
  return (
    <div className="cs-rows">
      {items.map(it => {
        const meta = metas.find(a => a.id === it.assignment_id);
        const s = STATE_META[it.state];
        const pct = it.total > 0 ? Math.round((it.passed / it.total) * 100) : 0;
        const title = meta?.title ?? `作业 #${it.assignment_id}`;
        return (
          <article key={it.assignment_id} className="cs-row">
            <div className="cs-row-main">
              <h3>{title}</h3>
              <p className="cs-row-meta">{meta?.classroom_name ?? "班级未知"} · 截止 {fmtDateTime(meta?.due_at ?? null)}</p>
            </div>
            <div className="cs-row-progress">
              <div className="cs-progress" role="progressbar" aria-valuemin={0} aria-valuemax={it.total} aria-valuenow={it.passed} aria-label={`「${title}」已通过 ${it.passed} / ${it.total} 题`}>
                <span className={`cs-progress-bar cs-progress-bar--${s.tone}`} style={{ width: `${pct}%` }} />
              </div>
              <span className="cs-row-count num">通过 {it.passed}/{it.total}</span>
            </div>
            <div className="cs-row-status"><StatusText tone={s.tone} text={s.text} /></div>
            <details className="cs-assignment-problems">
              <summary>作业题目</summary>
              <ul>{it.problems.map(problem => <li key={problem.id}>
                <a className="cs-row-go" href={problemLink(problem.id, it.assignment_id)}>{problem.title}</a>
                {" · "}{problem.passed ? "已通过" : "未通过"}
              </li>)}</ul>
            </details>
            {it.problems.length > 0 && <a href={problemLink((it.problems.find(p => !p.passed) ?? it.problems[0]).id, it.assignment_id)}
              className="cs-row-go" aria-label={`去云码空间练习「${title}」`}>去练习</a>}
          </article>
        );
      })}
    </div>
  );
}

/* ---------- 教师视图：教学工作台（master-detail） ---------- */

const TABS = [
  { key: "members", label: "成员" },
  { key: "assignments", label: "作业" },
  { key: "results", label: "成绩" },
  { key: "tutor", label: "助教学情" },
] as const;
type TabKey = typeof TABS[number]["key"];

function TeacherView({ me }: { me: User }) {
  const classrooms = useLoad(() => listClassrooms(), [me.id]);
  const assignments = useLoad(() => listAssignments(), [me.id]);
  const overview = useLoad(teacherOverview, [me.id]);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");
  const [picked, setPicked] = useState<number | null>(null);
  const [tab, setTab] = useState<TabKey>("members");
  const list = classrooms.data?.results ?? [];
  const active = list.find(c => c.id === picked) ?? list[0] ?? null;

  const refreshCounts = () => { classrooms.refresh(); overview.refresh(); };
  const refreshWork = () => { assignments.refresh(); overview.refresh(); };
  usePolling(true, overview.refresh, 5000);

  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const idx = TABS.findIndex(t => t.key === tab);
    const next = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1
      : e.key === "ArrowRight" ? (idx + 1) % TABS.length : (idx + TABS.length - 1) % TABS.length;
    setTab(TABS[next].key);
    document.getElementById(`cs-tab-${TABS[next].key}`)?.focus();
  }

  return <>
    <Stats items={[
      { label: "班级数", icon: "classrooms", value: overview.data?.classroom_count ?? null },
      { label: "学生总数", icon: "roster", value: overview.data?.student_count ?? null },
      { label: "已发布作业", icon: "published", value: overview.data?.published_count ?? null },
      { label: "待核查", icon: "review", value: overview.data?.needs_review_count ?? null, title: "评测中或服务失败、需人工确认的作业学生行数",
        error: overview.phase === "error" ? overview.message : undefined, onRetry: () => void overview.reload() },
    ]} />
    <div className="cs-teacher-grid">
      <aside className="cs-side" aria-label="班级选择">
        <div className="mt-sec-h"><h2>班级</h2><button className="mt-btn mt-btn-pill cs-btn-sm" onClick={() => setCreating(true)}>新建班级</button></div>
        <Inline kind="ok" text={notice} />
        <Gate load={classrooms} rows={2}>
          {data => data.results.length === 0
            ? <EmptyState title="还没有班级" hint="先创建班级，再添加学生。" />
            : <ClassPicker classes={data.results} selectedId={picked} onSelect={setPicked} controlsDetails />}
        </Gate>
      </aside>

      <div className="cs-main">
        {classrooms.phase === "loading" ? <div className="mt-card"><Skeleton rows={4} /></div>
          : !active ? (classrooms.phase === "ready"
              ? <div className="mt-card"><EmptyState title="还没有班级" hint="创建后可管理成员和作业。" /></div>
              : null)
          : <>
              <div className="mt-sec-h">
                <h2>{active.name}</h2>
                <span className="sub"><span className="num">{active.student_count}</span> 名学生 · 切换页签管理</span>
              </div>
              <div className="cs-tabs" role="tablist" aria-label="班级管理页签" onKeyDown={onTabKey}>
                {TABS.map(t => (
                  <button key={t.key} type="button" role="tab" id={`cs-tab-${t.key}`}
                    aria-selected={tab === t.key} aria-controls={tab === t.key ? `cs-panel-${t.key}` : undefined}
                    tabIndex={tab === t.key ? 0 : -1}
                    onClick={() => setTab(t.key)}>{t.label}</button>
                ))}
              </div>
              <div className="mt-card cs-panel" role="tabpanel" id={`cs-panel-${tab}`} aria-labelledby={`cs-tab-${tab}`}>
                {tab === "members" && <>
                  {active.join_code && <div className="cs-side-code">
                    <span>班级码</span><code>{active.join_code}</code>
                    <button className="mt-linklike" onClick={async () => {
                      try { await navigator.clipboard.writeText(active.join_code!); setNotice("已复制班级码。"); }
                      catch { setNotice("复制不可用，请长按或选中班级码手动复制。"); }
                    }}>复制班级码</button>
                  </div>}
                  <MembersPanel key={active.id} classroom={active} onChanged={refreshCounts} />
                </>}
                {tab === "assignments" && (
                  <Gate load={assignments} rows={3}>
                    {data => <AssignmentsPanel key={active.id} classroom={active} items={data.results.filter(a => a.classroom === active.id)} onCreated={refreshWork} />}
                  </Gate>
                )}
                {tab === "results" && (
                  <Gate load={assignments} rows={3}>
                    {data => <ResultsPanel key={active.id} assignments={data.results.filter(a => a.classroom === active.id)} />}
                  </Gate>
                )}
                {tab === "tutor" && <TutorSummary key={active.id} classroomId={active.id} />}
              </div>
            </>}
      </div>
    </div>
    {creating && <CreateClassroomModal onClose={() => setCreating(false)} onCreated={classroom => {
      setCreating(false); setPicked(classroom.id); setTab("members");
      setNotice(`已创建「${classroom.name}」。`); refreshCounts();
    }} />}
  </>;
}

function CreateClassroomModal({ onClose, onCreated }: { onClose: () => void; onCreated: (classroom: Classroom) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    try { onCreated(await createClassroom(name.trim())); }
    catch (err) { setError(err instanceof Error ? err.message : "创建班级失败。"); setBusy(false); }
  }
  return <Modal title="新建班级" onClose={onClose}>
    <form onSubmit={submit}>
      <div className="cs-field"><label htmlFor="cs-class-name">班级名称</label>
        <input className="cs-input" id="cs-class-name" value={name} onChange={e => setName(e.target.value)} required maxLength={120} /></div>
      <Inline kind="error" text={error} />
      <button className="mt-btn mt-btn-solid" type="submit" disabled={busy}>创建班级</button>
    </form>
  </Modal>;
}

/* ---------- 成员页签 ---------- */

type TutorMetrics = {
  turns: number; learners: number; window_days: number; needs_evidence: number;
  diagnosed: number; unavailable: number; concepts: { label: string; count: number; practice: string }[];
  levels: { level: number; count: number }[];
};

function TutorSummary({ classroomId }: { classroomId: number }) {
  const summary = useLoad(() => api<TutorMetrics>(`/api/v1/classrooms/${classroomId}/tutor-summary/`), [classroomId]);
  return <section aria-label="班级助教学情">
    <div className="mt-sec-h"><h3>作业求助情况</h3>
      <button className="mt-linklike" onClick={() => void summary.reload()}>刷新</button></div>
    <Gate load={summary}>
      {data => data.turns === 0
        ? <EmptyState title="近 30 天还没有作业求助记录" hint="学生从本班作业进入云码空间并获得教学反馈后，这里会显示班级汇总。" />
        : <><p>近 {data.window_days} 天，{data.learners} 名学生在本班作业中求助 {data.turns} 次。已有 {data.diagnosed} 次获得知识点提示，{data.needs_evidence} 次需补充材料，{data.unavailable} 次未形成结构化诊断。</p>
          <p>提示深度　{data.levels.map(l => `${["概念点拨", "排查方法", "局部定位"][l.level - 1]} ${l.count} 次`).join(" · ")}</p>
          {data.concepts.length > 0 && <div className="cs-scroll"><table className="cs-table">
            <caption>知识点与课堂练习建议</caption>
            <thead><tr><th scope="col">知识点</th><th scope="col">求助次数</th><th scope="col">课堂练习</th></tr></thead>
            <tbody>{data.concepts.map(c => <tr key={c.label}><td>{c.label}</td><td>{c.count}</td><td>{c.practice || "结合本周教学安排复核。"}</td></tr>)}</tbody>
          </table></div>}</>}
    </Gate>
  </section>;
}

function MembersPanel({ classroom, onChanged }: { classroom: Classroom; onChanged: () => void }) {
  const members = useLoad(() => listMembers(classroom.id), [classroom.id]);
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = username.trim();
    if (!name) { setError("请输入学生用户名，例如 student04。"); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      await enrollMember(classroom.id, name);
      setNotice(`已把 ${name} 加入「${classroom.name}」。`);
      setUsername("");
      members.refresh(); onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加失败，请重试。");
    } finally { setBusy(false); }
  }

  async function remove(m: Member) {
    if (!window.confirm(`确认把 ${m.username}（${m.first_name}）移出「${classroom.name}」？`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await removeMember(classroom.id, m.username);
      setNotice(`已移出 ${m.username}。`);
      members.refresh(); onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "移出失败，请重试。");
    } finally { setBusy(false); }
  }

  return (
    <div className="cs-panel-body" aria-label={`成员管理：${classroom.name}`}>
      {members.phase !== "forbidden" && (
        <form className="cs-inline-form" onSubmit={e => void add(e)}>
          <label className="sr-only" htmlFor="cs-add-name">学生用户名</label>
          <input id="cs-add-name" className="cs-input" value={username} onChange={e => setUsername(e.target.value)} placeholder="学生用户名，如 student04" autoComplete="off" />
          <button className="mt-btn mt-btn-solid cs-btn-sm" type="submit" disabled={busy}>{busy ? "处理中…" : "添加"}</button>
        </form>
      )}
      <div className="cs-form-msgs"><Inline kind="error" text={error} /><Inline kind="ok" text={notice} /></div>
      <Gate load={members} rows={3}>
        {data => data.length === 0
          ? <EmptyState title="班级还没有学生" hint="在上方按用户名添加，或把班级码发给学生自助入班。" />
          : (
            <div className="cs-scroll">
              <table className="cs-full">
                <caption className="sr-only">班级成员</caption>
                <thead><tr><th scope="col">用户名</th><th scope="col">姓名</th><th scope="col">入班时间</th><th scope="col">操作</th></tr></thead>
                <tbody>
                  {data.map(m => (
                    <tr key={m.id}>
                      <td><code>{m.username}</code></td>
                      <td>{m.first_name}</td>
                      <td className="num">{fmtDay(m.joined_at)}</td>
                      <td><button type="button" className="mt-btn mt-btn-ghost cs-btn-sm" disabled={busy} onClick={() => void remove(m)} aria-label={`把 ${m.username} 移出班级`}>移出</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Gate>
    </div>
  );
}

/* ---------- 作业页签 ---------- */

function AssignmentsPanel({ classroom, items, onCreated }: { classroom: Classroom; items: Assignment[]; onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [publishing, setPublishing] = useState<number | null>(null);
  async function publish(id: number) {
    setPublishing(id); setError(""); setNotice("");
    try { const result = await publishAssignment(id); setNotice(`已发布「${result.title}」。`); onCreated(); }
    catch (err) { setError(err instanceof Error ? err.message : "发布失败，请重试。"); }
    finally { setPublishing(null); }
  }

  return (
    <div className="cs-panel-body" aria-label={`作业管理：${classroom.name}`}>
      <div className="cs-panel-bar">
        <span className="cs-muted">共 <span className="num">{items.length}</span> 份作业，布置后学生在作业完成度中可见</span>
        <button type="button" className="mt-btn mt-btn-pill cs-btn-sm" onClick={() => setOpen(true)}>布置作业</button>
      </div>
      {notice && <div className="cs-form-msgs"><Inline kind="ok" text={notice} /></div>}
      <Inline kind="error" text={error} />
      {items.length === 0
        ? <EmptyState
            title="还没有作业"
            hint="给这个班布置第一份作业。"
            action={<button type="button" className="mt-btn mt-btn-pill cs-btn-sm" onClick={() => setOpen(true)}>布置作业</button>}
          />
        : (
          <div className="cs-scroll">
            <table className="cs-full">
              <caption className="sr-only">作业列表</caption>
              <thead><tr><th scope="col">作业</th><th scope="col">题数</th><th scope="col">截止时间</th><th scope="col">状态</th></tr></thead>
              <tbody>
                {items.map(a => (
                  <tr key={a.id}>
                    <td>{a.title}</td>
                    <td className="num">{a.problem_count}</td>
                    <td className="num">{fmtDateTime(a.due_at)}</td>
                    <td><StatusText tone={a.published ? "ok" : "muted"} text={a.published ? "已发布" : "未发布"} />
                      {!a.published && <button className="mt-linklike" disabled={publishing !== null} onClick={() => void publish(a.id)}>发布</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {open && (
        <AssignmentModal
          classroom={classroom}
          onClose={() => setOpen(false)}
          onCreated={a => {
            setOpen(false);
            setNotice(`已布置「${a.title}」${a.published ? "" : "（未发布，学生暂不可见）"}。`);
            onCreated();
          }}
        />
      )}
    </div>
  );
}

function AssignmentModal({ classroom, onClose, onCreated }: { classroom: Classroom; onClose: () => void; onCreated: (a: Assignment) => void }) {
  const problems = useLoad(listAllProblems, []);
  const [title, setTitle] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [due, setDue] = useState("");
  const [description, setDescription] = useState("");
  const [published, setPublished] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function toggle(id: number) {
    setPicked(p => p.includes(id) ? p.filter(x => x !== id) : [...p, id].sort((a, b) => a - b));
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!title.trim()) { setError("请填写作业标题。"); return; }
    if (picked.length === 0) { setError("至少勾选一道题目。"); return; }
    if (due && Number.isNaN(new Date(due).getTime())) { setError("截止时间格式不正确。"); return; }
    setBusy(true); setError("");
    try {
      const a = await createAssignment({
        classroom: classroom.id, title: title.trim(), description: description.trim(),
        problems: picked, due_at: due ? new Date(due).toISOString() : null, published,
      });
      onCreated(a);
    } catch (err) {
      setError(err instanceof Error ? err.message : "布置失败，请重试。");
      setBusy(false);
    }
  }

  return (
    <Modal title={`布置作业 · ${classroom.name}`} wide onClose={onClose}>
      <form onSubmit={e => void submit(e)}>
        <div className="cs-field">
          <label htmlFor="cs-af-title">标题</label>
          <input id="cs-af-title" className="cs-input" value={title} onChange={e => setTitle(e.target.value)} placeholder="如：循环结构巩固" />
        </div>
        <div className="cs-field">
          <label htmlFor="cs-af-due">截止时间（可选）</label>
          <input id="cs-af-due" className="cs-input" type="datetime-local" value={due} onChange={e => setDue(e.target.value)} />
        </div>
        <div className="cs-field">
          <label htmlFor="cs-af-desc">说明（可选）</label>
          <input id="cs-af-desc" className="cs-input" value={description} onChange={e => setDescription(e.target.value)} placeholder="给学生的一句话要求" />
        </div>
        <fieldset className="cs-checks">
          <legend>题目（多选，至少一道）</legend>
          <Gate load={problems}>{data => data.results.length === 0
            ? <EmptyState title="暂无可布置的编程题" hint="请联系题库管理员。" />
            : <div className="cs-check-grid">{data.results.map(p => (
              <label key={p.id} className="cs-check">
                <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                <span><code>{displayCode(p)}</code> {p.title}</span>
              </label>
            ))}</div>}</Gate>
        </fieldset>
        <Inline kind="error" text={error} />
        <div className="cs-form-foot">
          <label className="cs-check">
            <input type="checkbox" checked={published} onChange={e => setPublished(e.target.checked)} />
            布置后立即发布
          </label>
          <button className="mt-btn mt-btn-solid cs-btn-sm" type="submit" disabled={busy}>{busy ? "布置中…" : "布置作业"}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- 成绩页签 ---------- */

function ResultsPanel({ assignments }: { assignments: Assignment[] }) {
  const [aid, setAid] = useState<number | null>(null);
  const active = assignments.find(a => a.id === aid) ?? assignments[0];
  if (!active) return (
    <EmptyState title="还没有作业" hint="先在「作业」页签布置作业，学生提交后这里生成成绩矩阵。" />
  );
  return <ResultsMatrix key={active.id} assignments={assignments} active={active} aid={aid} setAid={setAid} />;
}

function ResultsMatrix({ assignments, active, setAid }: {
  assignments: Assignment[]; active: Assignment; aid: number | null; setAid: (id: number) => void;
}) {
  const results = useLoad(() => getResults(active.id), [active.id]);
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const pending = results.phase === "ready" && !!results.data?.rows.some(r => r.results.some(c => c.status === "pending"));
  usePolling(true, results.refresh, pending ? 2000 : 5000);

  async function exportCsv() {
    setExportError(""); setExporting(true);
    try { await downloadResults(active.id); }
    catch (err) { setExportError(err instanceof Error ? err.message : "下载失败，请重试。"); }
    finally { setExporting(false); }
  }

  return (
    <div className="cs-results">
      <div className="cs-results-bar">
        <div className="cs-field cs-field-inline">
          <label htmlFor="cs-res-aid">选择作业</label>
          <select id="cs-res-aid" className="cs-input" value={active.id} onChange={e => setAid(Number(e.target.value))}>
            {assignments.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
          </select>
        </div>
        <div className="cta">
          <button type="button" className="mt-btn mt-btn-ghost cs-btn-sm" onClick={() => void results.reload()}>刷新</button>
          <button type="button" className="mt-btn mt-btn-solid cs-btn-sm" disabled={results.phase !== "ready" || exporting} onClick={() => void exportCsv()}>导出 CSV</button>
        </div>
      </div>
      <Inline kind="error" text={exportError} />
      <Gate load={results} rows={4}>
        {data => data.rows.length === 0
          ? <EmptyState title="该班级还没有学生" hint="先在「成员」页签添加学生，再查看成绩。" />
          : <>
              <p className="cs-scroll-hint">左右滑动查看完整矩阵</p>
              <div className="cs-scroll">
                <table className="cs-matrix cs-full">
                  <caption className="sr-only">「{data.assignment.title}」成绩矩阵</caption>
                  <thead>
                    <tr>
                      <th scope="col">学生</th>
                      {data.problems.map(p => (
                        <th scope="col" key={p.id} title={p.title}>{p.title}</th>
                      ))}
                      <th scope="col">通过</th>
                      <th scope="col">总分</th>
                      <th scope="col">待核查</th>
                    </tr>
                  </thead>
                  <tbody>{data.rows.map(r => <ResultRowView key={r.student_id} row={r} />)}</tbody>
                </table>
              </div>
              <p className="mt-foot-note">“待核查”表示评测中或服务失败，需人工确认。总分 = 通过题数占比 × 100。</p>
            </>}
      </Gate>
    </div>
  );
}

function ResultRowView({ row }: { row: ResultRow }) {
  return (
    <tr>
      <th scope="row"><span className="cs-student"><span>{row.username}</span><small>{row.first_name}</small></span></th>
      {row.results.map(c => {
        const v = cell(c.status, c.verdict);
        return <td key={c.problem_id}><StatusText tone={v.tone} text={v.text} /></td>;
      })}
      <td className="num">{row.passed}/{row.total}</td>
      <td className="num">{Number(row.score).toFixed(2)}</td>
      <td>{row.needs_review ? <StatusText tone="warn" text="是" /> : <span className="cs-muted">否</span>}</td>
    </tr>
  );
}
