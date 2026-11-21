import { useCallback, useEffect, useRef, useState, type DependencyList, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  PROBLEMS, getSession, getProgress, listClassrooms, joinClassroom, listMembers, enrollMember, removeMember,
  listAssignments, createAssignment, getResults, myAssignmentCompletion, resultsCsv,
  type Assignment, type Classroom, type DemoUser, type Member, type ResultRow,
} from "./mockApi";
import { EmptyState, ErrorState, Forbidden, Skeleton } from "./States";
import { cell, type Tone } from "../school/status";
import { usePolling } from "../school/usePoll";
import type { AuthTab } from "./AuthPage";
import "./campus.css";

/* ---------- 数据加载：状态四件套统一入口 ---------- */

type Phase = "loading" | "ready" | "error" | "forbidden";
interface Load<T> {
  phase: Phase; data: T | null; message: string;
  reload: () => Promise<void>; refresh: () => Promise<void>;
}

/** 拉取演示数据：权限错误归入 forbidden；refresh 静默刷新（轮询/计数联动用），reload 回到骨架。 */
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
      setSnap({ phase: message.includes("没有访问权限") ? "forbidden" : "error", data: null, message });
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

/** 概览统计块（华为式图标入口）：辨识度图标+数字+标签；数字未就绪显式占位，不伪造 0。 */
function teachingGlyph(id: "classrooms" | "roster" | "published" | "review") {
  return <use href={`/brand/campus-stats.svg#${id}`} width="24" height="24" stroke="none" />;
}
const STAT_ICONS = {
  class: <><rect x="3" y="4" width="18" height="11" rx="2" /><path d="M12 15v3" /><circle cx="7" cy="20" r="1.4" fill="currentColor" stroke="none" /><circle cx="12" cy="20" r="1.4" fill="currentColor" stroke="none" /><circle cx="17" cy="20" r="1.4" fill="currentColor" stroke="none" /></>,
  classrooms: teachingGlyph("classrooms"),
  roster: teachingGlyph("roster"),
  published: teachingGlyph("published"),
  assignment: <><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 8h6M9 11.5h6" /><path d="M9 16l2 2 4-4" /></>,
  review: teachingGlyph("review"),
  pass: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 12.2l2.4 2.4 4.6-4.8" /></>,
  flag: <><path d="M6 21V4" /><path d="M6 4h11l-2.5 3.5L17 11H6" /></>,
};
function Stats({ items }: { items: { label: string; value: number | null; title?: string; error?: string; onRetry?: () => void; icon: keyof typeof STAT_ICONS }[] }) {
  return (
    <div className="cs-stats" role="group" aria-label="概览统计">
      {items.map(s => (
        <div className="cs-stat" key={s.label} title={s.error ?? s.title}>
          <span className={`cs-stat-icon cs-stat-icon--${s.icon}`} aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{STAT_ICONS[s.icon]}</svg>
          </span>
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

/**
 * 高校空间：教学组织，按角色双视图（纯前端演示，数据全部来自 mockApi）。
 * 学生=「我的学习」dashboard（统计 + 班级窄栏 + 作业行）；
 * 教师=「教学工作台」master-detail（统计 + 班级侧栏 + 成员/作业/成绩页签）。
 * user/onLogin 由外壳注入；未注入时回退到演示会话（getSession）与 onAuth("login")。
 */
export default function CampusSpace({ user, onLogin, onAuth }: {
  user?: DemoUser | null;
  onLogin?: () => void;
  onAuth?: (t: AuthTab) => void;
}) {
  const me = user === undefined ? getSession() : user;
  const login = onLogin ?? (() => onAuth?.("login"));

  if (!me) return (
    <section className="mt-band mt-stub mt-campus">
      <div className="mt-card">
        <iframe className="mt-campus-seal" src="/media/seal/index.html" title="广州理工学院校徽交互动效" />
        <div className="mt-campus-copy">
          <div className="mt-stub-head"><h1>高校空间</h1></div>
          <p>
            班级与成员管理、作业布置、成绩矩阵与 CSV 导出按角色开放：
            教师组织教学，学生入班跟进作业。登录后进入演示。
          </p>
          <div className="cta">
            <a className="mt-btn mt-btn-pill" href="#/">返回首页</a>
            <button className="mt-btn mt-btn-solid" onClick={login}>登录</button>
          </div>
        </div>
      </div>
    </section>
  );

  const isTeacher = me.role === "teacher" || me.is_staff;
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

/* ---------- 学生视图：我的学习 ---------- */

function StudentView({ me }: { me: DemoUser }) {
  const classrooms = useLoad(() => listClassrooms(), [me.id]);
  const assignments = useLoad(() => listAssignments(), [me.id]);
  const completion = useLoad(() => myAssignmentCompletion(), [me.id]);
  const progress = useLoad(() => getProgress(), [me.id]);
  const [joinOpen, setJoinOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [stuClassPage, setStuClassPage] = useState(0);
  const stuClassPages = Math.max(1, classrooms.data?.results.length ?? 0);

  const items = completion.data ?? [];
  const refreshAll = () => { classrooms.refresh(); assignments.refresh(); completion.refresh(); progress.refresh(); };
  const retryAll = () => { classrooms.reload(); assignments.reload(); completion.reload(); progress.reload(); };

  return <>
    <Stats items={[
      { label: "我的班级", icon: "class", value: classrooms.data ? classrooms.data.results.length : null },
      { label: "进行中作业", icon: "assignment", value: completion.data ? items.filter(i => i.state === "doing").length : null },
      { label: "已通过题", icon: "pass", value: progress.data ? progress.data.solved : null },
      { label: "已完成作业", icon: "flag", value: completion.data ? items.filter(i => i.state === "done").length : null },
    ]} />
    <div className="cs-student-grid">
      <section className="cs-col" aria-label="我的班级">
        <div className="mt-sec-h">
          <h2>我的班级</h2>
          <button type="button" className="mt-btn mt-btn-pill cs-btn-sm" onClick={() => setJoinOpen(true)}>加入班级</button>
        </div>
        <div className="mt-card">
          {notice && <div className="cs-form-msgs"><Inline kind="ok" text={notice} /></div>}
          <Gate load={classrooms} rows={2}>
            {data => data.results.length === 0
              ? <EmptyState
                  title="还没有加入班级"
                  hint="向任课老师索取班级码后入班。"
                  action={<button type="button" className="mt-btn mt-btn-pill cs-btn-sm" onClick={() => setJoinOpen(true)}>加入班级</button>}
                />
              : <>
                  <div className="cs-class-list">
                    <div className="cs-page-track" style={{ transform: `translateX(-${stuClassPage * 100}%)` }}>
                      {data.results.map(c => (
                        <div key={c.id} className="cs-class-item">
                          <span className="cs-class-name">{c.name}</span>
                          <span className="cs-class-meta"><span className="num">{c.student_count}</span> 名学生</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  {stuClassPages > 1 && (
                    <div className="cs-page-bar">
                      <button type="button" aria-label="上一组班级" disabled={stuClassPage === 0} onClick={() => setStuClassPage(p => p - 1)}>‹</button>
                      <span className="num">{stuClassPage + 1}/{stuClassPages}</span>
                      <button type="button" aria-label="下一组班级" disabled={stuClassPage >= stuClassPages - 1} onClick={() => setStuClassPage(p => p + 1)}>›</button>
                    </div>
                  )}
                </>}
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
  none: { text: "未提交", tone: "muted" },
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
            <a href="#/code" className="cs-row-go" aria-label={`去云码空间练习「${title}」`}>去练习</a>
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
] as const;
type TabKey = typeof TABS[number]["key"];

function TeacherView({ me }: { me: DemoUser }) {
  const classrooms = useLoad(() => listClassrooms(), [me.id]);
  const assignments = useLoad(() => listAssignments(), [me.id]);
  // 待核查行数 = 各作业成绩矩阵中 needs_review 学生行之和（并发拉取）
  const review = useLoad(async () => {
    const res = await listAssignments();
    const all = await Promise.all(res.results.map(a => getResults(a.id)));
    return all.reduce((n, d) => n + d.rows.filter(r => r.needs_review).length, 0);
  }, [me.id]);
  const [picked, setPicked] = useState<number | null>(null);
  const [tab, setTab] = useState<TabKey>("members");
  const [classPage, setClassPage] = useState(0);
  const list = classrooms.data?.results ?? [];
  const classPages = Math.max(1, list.length);
  const active = list.find(c => c.id === picked) ?? list[0] ?? null;

  const refreshCounts = () => { classrooms.refresh(); review.refresh(); };
  const refreshWork = () => { assignments.refresh(); review.refresh(); };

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
      { label: "班级数", icon: "classrooms", value: classrooms.data ? classrooms.data.results.length : null },
      { label: "学生总数", icon: "roster", value: classrooms.data ? classrooms.data.results.reduce((n, c) => n + c.student_count, 0) : null },
      { label: "已发布作业", icon: "published", value: assignments.data ? assignments.data.results.filter(a => a.published).length : null },
      { label: "待核查", icon: "review", value: review.data, title: "评测中或服务失败、需人工确认的学生行数",
        error: review.phase === "error" ? review.message : undefined, onRetry: () => void review.reload() },
    ]} />
    <div className="cs-teacher-grid">
      <aside className="cs-side" aria-label="班级选择">
        <div className="mt-sec-h"><h2>班级</h2></div>
        <div className="mt-card">
          <Gate load={classrooms} rows={2}>
            {data => data.results.length === 0
              ? <EmptyState title="还没有班级" hint="演示班级由管理员预置；如需新班级请联系管理员。" />
              : <>
                  <div className="cs-side-list" role="group" aria-label="班级列表">
                    <div className="cs-page-track" style={{ transform: `translateX(-${classPage * 100}%)` }}>
                      {data.results.map((c, i) => (
                        <button key={c.id} type="button" className="cs-side-item" aria-pressed={active?.id === c.id}
                          onClick={() => { setPicked(c.id); setClassPage(i); }}>
                          <span className="cs-class-name">{c.name}</span>
                          <span className="cs-class-meta"><span className="num">{c.student_count}</span> 名学生</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  {classPages > 1 && (
                    <div className="cs-page-bar">
                      <button type="button" aria-label="上一个班级" disabled={classPage === 0}
                        onClick={() => { const np = classPage - 1; setClassPage(np); setPicked(list[np]?.id ?? null); }}>‹</button>
                      <span className="num">{classPage + 1}/{classPages}</span>
                      <button type="button" aria-label="下一个班级" disabled={classPage >= classPages - 1}
                        onClick={() => { const np = classPage + 1; setClassPage(np); setPicked(list[np]?.id ?? null); }}>›</button>
                    </div>
                  )}
                  {active && (
                    <div className="cs-side-code">
                      <span>班级码</span>
                      <code>{active.join_code}</code>
                      <span className="cs-muted">发给学生自助入班</span>
                    </div>
                  )}
                </>}
          </Gate>
        </div>
      </aside>

      <div className="cs-main">
        {classrooms.phase === "loading" ? <div className="mt-card"><Skeleton rows={4} /></div>
          : !active ? (classrooms.phase === "ready"
              ? <div className="mt-card"><EmptyState title="还没有班级" hint="演示班级由管理员预置；如需新班级请联系管理员。" /></div>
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
                {tab === "members" && <MembersPanel key={active.id} classroom={active} onChanged={refreshCounts} />}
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
              </div>
            </>}
      </div>
    </div>
  </>;
}

/* ---------- 成员页签 ---------- */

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

  return (
    <div className="cs-panel-body" aria-label={`作业管理：${classroom.name}`}>
      <div className="cs-panel-bar">
        <span className="cs-muted">共 <span className="num">{items.length}</span> 份作业，布置后学生在作业完成度中可见</span>
        <button type="button" className="mt-btn mt-btn-pill cs-btn-sm" onClick={() => setOpen(true)}>布置作业</button>
      </div>
      {notice && <div className="cs-form-msgs"><Inline kind="ok" text={notice} /></div>}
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
                    <td><StatusText tone={a.published ? "ok" : "muted"} text={a.published ? "已发布" : "未发布"} /></td>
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
          <div className="cs-check-grid">
            {PROBLEMS.map(p => (
              <label key={p.id} className="cs-check">
                <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
                <span><code>{p.display_code}</code> {p.title}</span>
              </label>
            ))}
          </div>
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

type ResultsData = Awaited<ReturnType<typeof getResults>>;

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
  const pending = results.phase === "ready" && !!results.data?.rows.some(r => r.results.some(c => c.status === "pending"));
  usePolling(pending, results.refresh, 2000);

  function exportCsv(data: ResultsData) {
    const blob = new Blob([resultsCsv(data)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `assignment-${data.assignment.id}-results.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
          <button type="button" className="mt-btn mt-btn-solid cs-btn-sm" disabled={results.phase !== "ready" || !results.data} onClick={() => { if (results.data) exportCsv(results.data); }}>导出 CSV</button>
        </div>
      </div>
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
                        <th scope="col" key={p.id} title={p.title}>{PROBLEMS.find(x => x.id === p.id)?.display_code ?? `题${p.id}`}</th>
                      ))}
                      <th scope="col">通过</th>
                      <th scope="col">总分</th>
                      <th scope="col">待核查</th>
                    </tr>
                  </thead>
                  <tbody>{data.rows.map(r => <ResultRowView key={r.student_id} row={r} />)}</tbody>
                </table>
              </div>
              <p className="mt-foot-note">单元格结论由演示脚本生成，非真实评测；“待核查”表示评测中或服务失败，需人工确认。总分 = 通过题数占比 × 100。</p>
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
