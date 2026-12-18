import { useEffect, useRef, useState } from "react";
import { ApiError, newId } from "../school/api";
import { EditorView } from "@codemirror/view";
import { exposeEditor, sourceRevision, type PracticeEvent } from "./tutorEvidence";
import CodeEditor from "../school/CodeEditor";
import LanguageSelect from "../school/LanguageSelect";
import { editorLabel, isLanguage, languageLabel, starterFor, type Language } from "../school/languages";
import Markdown from "../school/Markdown";
import { usePolling } from "../school/usePoll";
import { loadDraft, saveDraft, loadLanguage, saveLanguage, loadLastSubmission, saveLastSubmission } from "../school/draft";
import { outcome, isRunning, isTerminal, type Tone } from "../school/status";
import HeroArtwork from "./HeroArtwork";
import { Skeleton, EmptyState, ErrorState, Forbidden } from "./States";
import {
  displayCode, problemLink, problemTags, randomProblem, recommendedProblem, getCalendar, listProblems, getProblem, createSubmission, getSubmission, cancelSubmission,
  listSubmissions, createRun, getRun, getProgress, listAssignments,
  type User, type Problem, type Submission, type Run, type Assignment, type Page,
} from "./spacesApi";
import "./cloud.css";

export type Attachment = { kind: string; text: string; problem?: number; language?: string; runId?: string; submissionId?: string; selection_line?: number; attached_revision?: string };

/** 异步资源的三态：loading / error / ready，错误一律显式中文。 */
type Async<T> = { phase: "loading" } | { phase: "error"; message: string; forbidden?: boolean } | { phase: "ready"; data: T };

const msg = (e: unknown) => (e instanceof Error && e.message ? e.message : "请求失败，请重试。");
const loadError = (e: unknown) => ({ phase: "error" as const, message: msg(e), forbidden: e instanceof ApiError && e.status === 403 });

const DIFF_TEXT: Record<Problem["difficulty"], string> = { easy: "简单", medium: "中等", hard: "困难" };
const CLASSROOM_EXAMPLE_TAG = "课堂示例";

function isClassroomExample(problem: Problem): boolean {
  return problem.kind === "preview" && problem.tags.includes(CLASSROOM_EXAMPLE_TAG);
}

const USER_STATUS: Record<NonNullable<Problem["user_status"]>, { tone: Tone; text: string }> = {
  solved: { tone: "ok", text: "已通过" },
  attempted: { tone: "warn", text: "尝试过" },
  untried: { tone: "muted", text: "未尝试" },
};
// 运行没有 verdict 概念，这里只描述生命周期；提交结论一律走 school/status 的 outcome。
const RUN_STATUS: Record<Run["status"], { text: string; tone: Tone }> = {
  queued: { text: "排队中", tone: "info" },
  running: { text: "运行中", tone: "info" },
  succeeded: { text: "运行完成", tone: "muted" },
  failed: { text: "服务失败", tone: "warn" },
  cancelled: { text: "已取消", tone: "muted" },
};

const fmtMs = (v: number | null | undefined) => (v == null ? "不可用" : `${v}ms`);
const fmtKb = (v: number | null | undefined) => (v == null ? "不可用" : `${(v / 1024).toFixed(1)}MB`);
function fmtTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}
function summaryOf(report: Submission["report"]): { passed: number; total: number } | null {
  if (!report) return null;
  const entries = Object.values(report.summary ?? {});
  if (!entries.length) return null;
  return entries.reduce((acc, [p, t]) => ({ passed: acc.passed + p, total: acc.total + t }), { passed: 0, total: 0 });
}

export default function CloudSpace({ user, onLogin, onAttach, route }: {
  user: User | null;
  route: string;
  onLogin: () => void;
  onAttach: (item: Attachment) => void;
}) {
  if (!user) return (
    <section className="mt-band mt-stub mt-campus mt-cloud-guest">
      <div className="mt-card mt-cloud-entry">
        <HeroArtwork />
        <div className="mt-campus-copy">
          <div className="mt-stub-head"><h1>云码空间</h1><span className="mt-tag">需登录</span></div>
          <p className="mt-cloud-overview">学生个人练习主循环：选题、编写代码、运行样例、提交评测、回看历史。请先登录学校账号。</p>
          <div className="mt-cloud-intro">
            <p>选一道题，选择编程语言写下解法，运行样例，再查看提交结果。</p>
          </div>
          <div className="cta">
            <a className="mt-btn mt-btn-pill mt-campus-back-desktop" href="#/">返回首页</a>
            <button className="mt-btn mt-btn-solid" onClick={onLogin}>登录<span className="mt-campus-login-suffix">云码空间</span></button>
            <a className="mt-campus-back-mobile" href="#/">返回首页</a>
          </div>
        </div>
      </div>
    </section>
  );
  const [path, search] = route.split("?");
  const problemId = Number(path.split("/")[2]) || null;
  const assignment = Number(new URLSearchParams(search).get("assignment")) || null;
  // key 按账号隔离：换账号重挂载，草稿/结果/筛选不带过去
  return <Workspace key={user.id} user={user} selectedId={problemId} assignmentId={assignment} onAttach={onAttach} />;
}

function Workspace({ user, selectedId, assignmentId, onAttach }: { user: User; selectedId: number | null; assignmentId: number | null; onAttach: (item: Attachment) => void }) {
  // ---- 题库列表 ----
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [tag, setTag] = useState("");
  const [pageNum, setPageNum] = useState(1);
  const [listKey, setListKey] = useState(0);
  const [list, setList] = useState<Async<Page<Problem>>>({ phase: "loading" });
  useEffect(() => {
    let alive = true;
    setList({ phase: "loading" });
    listProblems(q, difficulty, statusFilter, pageNum, tag)
      .then(data => { if (alive) setList({ phase: "ready", data }); })
      .catch(e => { if (alive) setList(loadError(e)); });
    return () => { alive = false; };
  }, [q, difficulty, statusFilter, pageNum, listKey, tag]);
  const filtersActive = q !== "" || difficulty !== "" || statusFilter !== "" || tag !== "";
  function clearFilters() { setQInput(""); setQ(""); setDifficulty(""); setStatusFilter(""); setTag(""); setPageNum(1); }


  // ---- 选题与题面 ----
  const [problem, setProblem] = useState<Async<Problem>>({ phase: "loading" });
  const [problemKey, setProblemKey] = useState(0);
  useEffect(() => {
    if (selectedId == null) return;
    let alive = true;
    setProblem({ phase: "loading" });
    getProblem(selectedId)
      .then(data => { if (alive) setProblem({ phase: "ready", data }); })
      .catch(e => { if (alive) setProblem(loadError(e)); });
    return () => { alive = false; };
  }, [selectedId, problemKey]);
  function selectProblem(id: number) {
    if (id === selectedId && !assignmentId) return;
    setHistoryCursor({ problem: id, page: 1 });
    window.location.hash = problemLink(id);
    setProblem({ phase: "loading" });
  }

  // ---- 编辑器与草稿（按账号、题目与语言隔离） ----
  const [language, setLanguage] = useState<Language>("python");
  const [code, setCode] = useState("");
  const [draftSaved, setDraftSaved] = useState<boolean | null>(null);
  const [stdin, setStdin] = useState("");
  const loadedFor = useRef<number | null>(null);
  useEffect(() => {
    if (problem.phase !== "ready") return;
    const p = problem.data;
    if (loadedFor.current === p.id) return;
    loadedFor.current = p.id;
    const savedLanguage = loadLanguage(user.id, p.id);
    setLanguage(savedLanguage);
    setCode(loadDraft(user.id, p.id, savedLanguage) ?? starterFor(savedLanguage, p.starter));
    setDraftSaved(null);
    setStdin(""); setSub(null); setRun(null);
    setSubError(""); setRunError(""); setNotice("");
    const lastId = loadLastSubmission(user.id, p.id);
    if (lastId) {
      getSubmission(lastId)
        .then(s => { if (loadedFor.current === p.id && s.problem === p.id) setSub(s); })
        .catch(e => { if (loadedFor.current === p.id && !(e instanceof ApiError && e.status === 404)) setSubError(msg(e)); });
    }
  }, [problem, user.id]);
  const trace = useRef<{ problem: number; language: string; kind: PracticeEvent["kind"]; time: string; hash: ReturnType<typeof sourceRevision> }[]>([]);
  function record(kind: PracticeEvent["kind"], source: string) {
    if (!selectedId) return;
    const last = trace.current.at(-1);
    // Coalesce a burst of typing; retain the last revision of that burst.
    if (kind === "edit" && last?.kind === kind && last.problem === selectedId && last.language === language
        && Date.now() - Date.parse(last.time) < 1200) trace.current.pop();
    trace.current.push({ problem: selectedId, language, kind, time: new Date().toISOString(), hash: sourceRevision(source) });
    if (trace.current.length > 12) trace.current.shift();
  }
  function editCode(value: string) {
    record("edit", value);
    setCode(value);
    if (selectedId !== null) setDraftSaved(saveDraft(user.id, selectedId, value, language));
  }

  // ---- 作业下拉（listAssignments 已按身份过滤，只保留含本题的作业） ----
  const [assignments, setAssignments] = useState<Async<Assignment[]>>({ phase: "loading" });
  const [assignKey, setAssignKey] = useState(0);
  useEffect(() => {
    let alive = true;
    setAssignments({ phase: "loading" });
    listAssignments()
      .then(p => { if (alive) setAssignments({ phase: "ready", data: p.results }); })
      .catch(e => { if (alive) setAssignments({ phase: "error", message: msg(e) }); });
    return () => { alive = false; };
  }, [assignKey]);
  const readyProblem = problem.phase === "ready" && problem.data.id === selectedId ? problem.data : null;
  function selectLanguage(next: Language, source?: string) {
    if (!readyProblem) return;
    setLanguage(next);
    saveLanguage(user.id, readyProblem.id, next);
    setCode(source ?? loadDraft(user.id, readyProblem.id, next) ?? starterFor(next, readyProblem.starter));
    setDraftSaved(source === undefined ? null : saveDraft(user.id, readyProblem.id, source, next));
  }
  const assignOptions = assignments.phase === "ready" && readyProblem && user.role === "student"
    ? assignments.data.filter(a => a.published && a.problems.includes(readyProblem.id))
    : [];
  const assignTitle = (id: number) =>
    (assignments.phase === "ready" ? assignments.data.find(a => a.id === id)?.title : undefined) ?? `作业 ${id}`;

  // ---- 提交 ----
  const [sub, setSub] = useState<Submission | null>(null);
  const [subError, setSubError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submitIdem = useRef<{ key: string; id: string } | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [progressKey, setProgressKey] = useState(0);
  async function submit() {
    if (!readyProblem || submitting) return;
    if (assignmentId && !assignOptions.some(a => a.id === assignmentId && a.published)) { setSubError("当前作业不可用，请确认作业归属。"); return; }
    if (!code.trim()) { setSubError("代码为空，先写点内容再提交。"); return; }
    // UUID 幂等：同一份代码重试沿用同一编号，避免重复提交
    const key = `${readyProblem.id}|${assignmentId ?? ""}|${language}|${code}`;
    if (!submitIdem.current || submitIdem.current.key !== key) submitIdem.current = { key, id: newId() };
    record("submit", code);
    setSubmitting(true); setSubError("");
    try {
      const s = await createSubmission({ problem: readyProblem.id, assignment: assignmentId, code, language, id: submitIdem.current.id });
      submitIdem.current = null;
      if (loadedFor.current === s.problem) setSub(s);
      saveLastSubmission(user.id, readyProblem.id, s.id);
      setHistoryKey(k => k + 1); setProgressKey(k => k + 1);
      if (isTerminal(s.status)) setListKey(k => k + 1);
    } catch (e) { setSubError(msg(e)); }
    finally { setSubmitting(false); }
  }
  async function cancel() {
    if (!sub) return;
    try {
      const next = await cancelSubmission(sub.id);
      setSub(current => current?.id === next.id ? next : current);
      setHistoryKey(k => k + 1);
    } catch (e) { setSubError(msg(e)); }
  }
  const subActive = !!sub && isRunning(sub.status);
  usePolling(subActive, async () => {
    if (!sub) return;
    try {
      const next = await getSubmission(sub.id);
      setSub(current => current?.id === next.id && !isTerminal(current.status) ? next : current);
      if (isTerminal(next.status)) { setHistoryKey(k => k + 1); setProgressKey(k => k + 1); setListKey(k => k + 1); }
    } catch (e) { setSubError(msg(e)); }
  });

  // ---- 运行 ----
  const [run, setRun] = useState<Run | null>(null);
  const [runError, setRunError] = useState("");
  const [running, setRunning] = useState(false);
  async function startRun(sample?: number) {
    if (!readyProblem || running) return;
    if (!code.trim()) { setRunError("代码为空，先写点内容再运行。"); return; }
    record("run", code);
    setRunning(true); setRunError("");
    try {
      const r = await createRun(sample
        ? { problem: readyProblem.id, code, language, sample }
        : { problem: readyProblem.id, code, language, stdin });
      if (loadedFor.current === r.problem) setRun(r);
    } catch (e) { setRunError(msg(e)); }
    finally { setRunning(false); }
  }
  const runActive = !!run && isRunning(run.status);
  usePolling(runActive, async () => {
    if (!run) return;
    try { const next = await getRun(run.id); setRun(current => current?.id === next.id ? next : current); }
    catch (e) { setRunError(msg(e)); }
  });
  const runBusy = running || runActive;
  const submitBusy = submitting || subActive;
  useEffect(() => {
    if (run && run.problem === selectedId && !isRunning(run.status))
      window.dispatchEvent(new Event("zhihuan:run-complete"));
  }, [run, selectedId]);
  useEffect(() => {
    if (!readyProblem) return;
    return exposeEditor(readyProblem.id, async runContext => {
      const events = await Promise.all(trace.current.filter(e => e.problem === readyProblem.id && e.language === language)
        .map(async e => ({ kind: e.kind, time: e.time, version: await e.hash })));
      // Automatically attached results describe the current draft. Explicitly selected records
      // still go through the assistant's version check, even if the user has since edited the code.
      const completedRun = run?.problem === readyProblem.id && !isRunning(run.status) ? run : null;
      const runId = completedRun && (runContext === 'last' ||
        (runContext === 'current' && completedRun.language === language && completedRun.code === code))
        ? completedRun.id : undefined;
      return { code_revision: await sourceRevision(code), language, assignment: assignmentId ?? undefined,
        events: events.filter((e): e is PracticeEvent => !!e.version),
        run: runId };
    });
  }, [readyProblem, assignmentId, code, language, run]);

  // ---- 本题提交历史 ----
  const [historyCursor, setHistoryCursor] = useState({ problem: selectedId, page: 1 });
  const historyPage = historyCursor.problem === selectedId ? historyCursor.page : 1;
  const setHistoryPage = (page: number | ((current: number) => number)) =>
    setHistoryCursor({ problem: selectedId, page: typeof page === "number" ? page : page(historyPage) });
  const [history, setHistory] = useState<Async<Page<Submission>>>({ phase: "loading" });
  useEffect(() => {
    if (selectedId == null) return;
    let alive = true;
    setHistory({ phase: "loading" });
    listSubmissions({ problem: selectedId }, historyPage)
      .then(data => { if (alive) setHistory({ phase: "ready", data }); })
      .catch(e => { if (alive) setHistory({ phase: "error", message: msg(e) }); });
    return () => { alive = false; };
  }, [selectedId, historyKey, historyPage, user.id]);

  // ---- 顶部进度 ----
  const [progress, setProgress] = useState<Async<Awaited<ReturnType<typeof getProgress>>>>({ phase: "loading" });
  useEffect(() => {
    let alive = true;
    setProgress({ phase: "loading" });
    getProgress(true)
      .then(data => { if (alive) setProgress({ phase: "ready", data }); })
      .catch(e => { if (alive) setProgress({ phase: "error", message: msg(e) }); });
    return () => { alive = false; };
  }, [progressKey, user.id]);

  // ---- 附上选中代码 / 附上运行报错 → 知环助手 ----
  const editorBox = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState("");
  async function attachSelection() {
    const sel = window.getSelection();
    const text = sel?.toString() ?? "";
    const inside = !!sel && sel.rangeCount > 0 && !!editorBox.current?.contains(sel.getRangeAt(0).commonAncestorContainer);
    if (!text.trim() || !inside) { setNotice("先在编辑器里选中要讨论的代码，再点「附上选中代码」。"); return; }
    if (text.length > 8000) { setNotice("请选取 8000 字符以内的相关代码。"); return; }
    const content = editorBox.current?.querySelector<HTMLElement>(".cm-content");
    const view = content && EditorView.findFromDOM(content);
    const selectionLine = view ? view.state.doc.lineAt(view.state.selection.main.from).number : undefined;
    const attachedRevision = await sourceRevision(code);
    if (loadedFor.current !== readyProblem?.id) return;
    onAttach({ kind: "代码", text, problem: readyProblem?.id, language, selection_line: selectionLine, attached_revision: attachedRevision });
    setNotice("");
  }
  function attachError() {
    if (!run) { setNotice("先运行一次代码，才能附上运行报错。"); return; }
    if (isRunning(run.status)) { setNotice("这次运行还没结束，等结果出来再附上。"); return; }
    const text = run.error
      ? run.error
      : run.result?.stderr.trim()
        ? run.result.stderr
        : run.result
          ? `沙箱状态 ${run.result.sandbox_status}，退出码 ${run.result.exit_status ?? "不可用"}。程序输出：\n${run.result.stdout || "（无输出）"}`
          : "运行结束但没有返回结果。";
    onAttach({ kind: "报错", text: text.slice(0, 1800), problem: run.problem, language: run.language, runId: run.id });
    setNotice("");
  }

  const subOutcome = sub ? outcome(sub) : null;
  const subSummary = sub ? summaryOf(sub.report) : null;
  const compileError = run?.result?.sandbox_status === "Compile Error";
  const runOutcome = compileError ? { text: "编译错误", tone: "bad" } : run ? RUN_STATUS[run.status] : null;
  const runSamplePos = run?.sample && readyProblem ? readyProblem.samples.find(s => s.id === run.sample)?.position : undefined;

  const [tags, setTags] = useState<Record<string, number>>({});
  const [calendar, setCalendar] = useState<Awaited<ReturnType<typeof getCalendar>> | null>(null);
  const [todayPick, setTodayPick] = useState<Problem | null>(null);
  const [railError, setRailError] = useState("");
  const [randomBusy, setRandomBusy] = useState(false);
  const [randomError, setRandomError] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([problemTags(), getCalendar(), recommendedProblem()])
      .then(([nextTags, nextCalendar, nextProblem]) => {
        if (!active) return;
        setTags(nextTags); setCalendar(nextCalendar); setTodayPick(nextProblem); setRailError("");
      })
      .catch(error => { if (active) setRailError(msg(error)); });
    return () => { active = false; };
  }, [user.id, historyKey]);
  async function randomPick() {
    setRandomBusy(true); setRandomError("");
    try {
      const next = await randomProblem(q, difficulty, statusFilter, tag);
      if (next) selectProblem(next.id);
      else setRandomError("没有符合条件的题目。");
    } catch (error) { setRandomError(msg(error)); }
    finally { setRandomBusy(false); }
  }
  const railAssigns = assignments.phase === "ready" && user.role === "student"
    ? assignments.data.filter(a => a.published) : [];
  const calDays = new Set(calendar?.dates.map(day => day.date));
  const previewCount = progress.phase === "ready" ? progress.data.preview ?? 0 : 0;
  const classroomExampleCount = Math.min(tags[CLASSROOM_EXAMPLE_TAG] ?? 0, previewCount);
  const reviewCount = previewCount - classroomExampleCount;

  return (
    <section className="mt-band cl-band" aria-label="云码空间">
      <header className="cl-hero">
        <HeroArtwork />
        <div className="cl-hero-copy">
          <h1>云码空间</h1>
          <p className="cl-hero-slogan">没有起点，只有下一步。</p>
          <p className="cl-hero-sub">Hi，{user.first_name}。选题、写码、运行、提交——你的练习环已就绪。</p>
        </div>
      </header>

      {progress.phase === "loading" ? <Skeleton rows={1} />
        : progress.phase === "error" ? (
          <p className="cl-inline-error" role="alert">进度加载失败：{progress.message}{" "}
            <button className="mt-linklike" onClick={() => setProgressKey(k => k + 1)}>重试</button></p>
        ) : (
          <div className="cl-progress">
            <div className="cl-stats">
              <span>题库<b className="num">{progress.data.total + previewCount}</b></span>
              {classroomExampleCount > 0 && <span>课堂示例<b className="num">{classroomExampleCount}</b></span>}
              {reviewCount > 0 && <span>待复核<b className="num">{reviewCount}</b></span>}
              <span>已通过<b className="num cl-ok">{progress.data.solved}</b></span>
              <span>尝试过<b className="num">{Math.max(0, progress.data.attempted - progress.data.solved)}</b></span>
              <span>未尝试<b className="num">{progress.data.unsolved}</b></span>
            </div>
            <div className="cl-bar" role="progressbar" aria-label="已通过题目占比"
              aria-valuemin={0} aria-valuemax={progress.data.total} aria-valuenow={progress.data.solved}>
              <div className="cl-bar-in" style={{ width: `${progress.data.total ? (progress.data.solved / progress.data.total) * 100 : 0}%` }} />
            </div>
          </div>
        )}

      <div className="cl-layout">
        <aside className="mt-card cl-list" aria-label="题库列表">
          <div className="cl-tags" role="group" aria-label="按标签筛选">
            {Object.entries(tags).map(([t, n]) => (
              <button key={t} type="button" className={`cl-tag${tag === t ? " on" : ""}`} aria-pressed={tag === t}
                onClick={() => { setTag(tag === t ? "" : t); setPageNum(1); }}>{t}<span className="num">{n}</span></button>
            ))}
          </div>
          <div className="cl-pills" role="group" aria-label="按我的状态筛选">
            {[["", "全部题目"], ["solved", "已通过"], ["attempted", "尝试过"], ["untried", "未尝试"]].map(([v, label]) => (
              <button key={v} type="button" className={`cl-pill${statusFilter === v ? " on" : ""}`} aria-pressed={statusFilter === v}
                onClick={() => { setStatusFilter(v); setPageNum(1); }}>{label}</button>
            ))}
          </div>
          <form className="cl-searchrow" onSubmit={e => { e.preventDefault(); setPageNum(1); setQ(qInput.trim()); }}>
            <label className="sr-only" htmlFor="cl-q">搜索题目</label>
            <input id="cl-q" value={qInput} onChange={e => setQInput(e.target.value)} placeholder="搜索题目…" />
            <button className="mt-btn mt-btn-ghost cl-btn-sm" type="submit">搜索</button>
            <label className="sr-only" htmlFor="cl-diff">按难度筛选</label>
            <select id="cl-diff" value={difficulty} onChange={e => { setDifficulty(e.target.value); setPageNum(1); }}>
              <option value="">全部难度</option>
              <option value="easy">简单</option>
              <option value="medium">中等</option>
              <option value="hard">困难</option>
            </select>
            <span className="cl-solved-count num">{progress.phase === "ready" ? `${progress.data.solved}/${progress.data.total}` : "—"} 已解答</span>
            <button type="button" className="mt-btn mt-btn-pill cl-btn-sm" onClick={randomPick} disabled={randomBusy || list.phase !== "ready" || !list.data.count}>随机一题</button>
          </form>
          {randomError && <p className="cl-inline-error" role="alert">{randomError}</p>}
          {list.phase === "loading" ? <Skeleton rows={6} />
            : list.phase === "error" ? list.forbidden ? <Forbidden /> : <ErrorState message={list.message} onRetry={() => setListKey(k => k + 1)} />
              : list.data.results.length === 0 ? (
                <EmptyState title="没有匹配的题目" hint="换个关键词，或清空筛选条件再看看。"
                  action={filtersActive ? <button className="mt-btn mt-btn-pill" onClick={clearFilters}>清空筛选</button> : undefined} />
              ) : (
                <>
                  <ul className="cl-items">
                    {list.data.results.map(p => {
                      const st = USER_STATUS[p.user_status ?? "untried"];
                      const classroomExample = isClassroomExample(p);
                      return (
                        <li key={p.id}>
                          <button className="cl-item" aria-current={selectedId === p.id ? "true" : undefined}
                            onClick={() => selectProblem(p.id)}>
                            <span className="cl-item-code num">{displayCode(p)}</span>
                            <span className="cl-item-title">{p.title}</span>
                            <span className="cl-item-tags">{p.tags.filter(t => !classroomExample || t !== CLASSROOM_EXAMPLE_TAG).map(t => <span className="mt-chip" key={t}>{t}</span>)}</span>
                            {p.kind === "preview" ? <span className="cl-diff cl-diff--medium">{classroomExample ? CLASSROOM_EXAMPLE_TAG : "待复核"}</span> :
                            <span className={`cl-diff cl-diff--${p.difficulty}`}>{DIFF_TEXT[p.difficulty]}</span>}
                            {p.kind !== "preview" && <span className="cl-dot" data-tone={st.tone} aria-hidden="true" />}
                            <span className="sr-only">{p.kind === "preview" ? "" : st.text}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="cl-pager">
                    <button className="mt-btn mt-btn-ghost" disabled={list.data.previous == null}
                      onClick={() => { setPageNum(page => page - 1); }}>上一页</button>
                    <span className="num">第 {pageNum} 页 · 共 {list.data.count} 题</span>
                    <button className="mt-btn mt-btn-ghost" disabled={list.data.next == null}
                      onClick={() => { setPageNum(page => page + 1); }}>下一页</button>
                  </div>
                </>
              )}
        </aside>

        <div className="cl-work">
          {selectedId == null ? (
            <div className="mt-card">
              <EmptyState title="先选一道题" hint="从左侧题库挑一道题，题面、编辑器和运行结果会出现在这里。" />
            </div>
          ) : problem.phase === "loading" || (problem.phase === "ready" && !readyProblem) ? (
            <div className="mt-card"><Skeleton rows={8} /></div>
          ) : problem.phase === "error" ? (
            <div className="mt-card">{problem.forbidden ? <Forbidden /> : <ErrorState message={problem.message} onRetry={() => setProblemKey(k => k + 1)} />}</div>
          ) : (
            <>
              <article className="mt-card cl-problem" aria-label="题面">
                <div className="cl-problem-head">
                  <h2><span className="num">{displayCode(problem.data)}</span> {problem.data.title}</h2>
                  <span className="mt-diff">{isClassroomExample(problem.data) ? CLASSROOM_EXAMPLE_TAG : problem.data.kind === "preview" ? "待复核" : DIFF_TEXT[problem.data.difficulty]}</span>
                  {problem.data.tags.filter(t => !isClassroomExample(problem.data) || t !== CLASSROOM_EXAMPLE_TAG).map(t => <span className="mt-chip" key={t}>{t}</span>)}
                </div>
                <Markdown className="cl-statement" text={problem.data.statement} />
                <dl className="cl-desc">
                  <div><dt>输入</dt><dd>{problem.data.input_description}</dd></div>
                  <div><dt>输出</dt><dd>{problem.data.output_description}</dd></div>
                  <div><dt>约束</dt><dd>{problem.data.constraints}</dd></div>
                </dl>
                {problem.data.kind === "preview" && <p>{isClassroomExample(problem.data)
                  ? "此题供课堂阅读。"
                  : "题面或测试数据正在复核，暂未开放运行与提交。"}</p>}
                {problem.data.online_judge_available && <h3>公开样例</h3>}
                {problem.data.online_judge_available && problem.data.samples.map(s => (
                  <div className="cl-sample" key={s.id}>
                    <div className="cl-sample-h">
                      <span>样例 {s.position}</span>
                      <button className="mt-btn mt-btn-ghost" disabled={runBusy} onClick={() => startRun(s.id)}>用这段输入运行</button>
                    </div>
                    <div className="cl-sample-io">
                      <div><span className="cl-io-label">输入</span><pre>{s.stdin}</pre></div>
                      <div><span className="cl-io-label">期望输出</span><pre>{s.expected_stdout}</pre></div>
                    </div>
                  </div>
                ))}
              </article>

              {problem.data.online_judge_available && <>
                <section className="mt-card cl-editor" aria-label="代码编辑与运行">
                  <div className="cl-sec-head">
                    <h3>代码编辑</h3>
                    <LanguageSelect value={language} onChange={selectLanguage} />
                    <span className="cl-draft" role="status">{draftSaved === false ? "无法保存到浏览器，请先备份代码" : draftSaved ? "草稿已自动保存" : "编辑后自动保存草稿"}</span>
                  </div>
                  <div ref={editorBox}>
                    <CodeEditor value={code} onChange={editCode} language={language} label={`${editorLabel(language)}：${problem.data.title}`} height="min(44dvh, 360px)" />
                  </div>
                  <div className="cl-runrow">
                    <label htmlFor="cl-stdin">自定义输入（stdin）</label>
                    <textarea id="cl-stdin" className="cl-stdin" rows={3} value={stdin} spellCheck={false}
                      onChange={e => setStdin(e.target.value)}
                      placeholder="点「运行」时传给程序的内容；点样例上的按钮则改用样例输入。" />
                    <div className="cl-actions">
                      <button className="mt-btn mt-btn-pill" disabled={runBusy} onClick={() => startRun()}>运行</button>
                      <label className="cl-assign-label" htmlFor="cl-assignment">提交到作业</label>
                      <select id="cl-assignment" className="cl-assign-select" value={assignmentId ?? ""}
                        onChange={e => window.location.hash = problemLink(readyProblem!.id, Number(e.target.value) || null)}>
                        <option value="">不关联作业（自由练习）</option>
                        {assignOptions.map(a => <option key={a.id} value={a.id}>{a.title}（{a.classroom_name}）</option>)}
                      </select>
                      <button className="mt-btn mt-btn-solid" disabled={submitBusy} onClick={submit}>提交评测</button>
                    </div>
                  </div>
                  {assignmentId !== null && assignments.phase === "ready" && !assignOptions.some(a => a.id === assignmentId) && (
                    <p className="cl-inline-error" role="alert">此作业不可用。<a href={problemLink(problem.data.id)}>切换到自由练习</a></p>
                  )}
                  {assignments.phase === "error" && (
                    <p className="cl-inline-error" role="alert">作业列表加载失败：{assignments.message}{" "}
                      <button className="mt-linklike" onClick={() => setAssignKey(k => k + 1)}>重试</button>（可先自由练习）</p>
                  )}
                  <div className="cta cl-attach">
                    <button className="mt-btn mt-btn-ghost" onClick={attachSelection}>附上选中代码</button>
                    <button className="mt-btn mt-btn-ghost" disabled={!run || runBusy} onClick={attachError}>附上运行结果</button>
                  </div>
                  {notice && <p className="cl-notice" role="status">{notice}</p>}
                </section>

                {run && runOutcome && (
                  <section className="mt-card cl-result" aria-label="运行结果" aria-live="polite">
                    <div className="cl-sec-head">
                      <h3>运行结果{runSamplePos ? ` · 样例 ${runSamplePos}` : run.is_sample ? "" : " · 自定义输入"} · {languageLabel(run.language)}</h3>
                                </div>
                    <p className="cl-verdict">
                      <span className="cl-dot" data-tone={runOutcome.tone} aria-hidden="true" />
                      <b>{runOutcome.text}</b>
                      {run.result?.matched === true && <span className="cl-ok-text">与样例输出一致</span>}
                      {!compileError && run.result?.matched === false && <span className="cl-bad-text">与样例输出不一致</span>}
                    </p>
                    {runError && <p className="cl-inline-error" role="alert">{runError}</p>}
                    {run.error && <p className="cl-inline-error" role="alert">服务失败：{run.error}</p>}
                    {run.result && (
                      <>
                        <div className="cl-sample-io">
                          <div><span className="cl-io-label">输出 stdout</span><pre>{run.result.stdout || "（无输出）"}</pre></div>
                          <div><span className="cl-io-label">错误 stderr</span><pre className={run.result.stderr ? "cl-stderr" : undefined}>{run.result.stderr || "（无）"}</pre></div>
                        </div>
                        <p className="cl-meta num">退出码 {run.result.exit_status ?? "不可用"} · 耗时 {fmtMs(run.result.time_ms)} · 内存 {fmtKb(run.result.memory_kb)}</p>
                      </>
                    )}
                  </section>
                )}

                {sub && subOutcome && (
                  <section className="mt-card cl-result" aria-label="提交结果" aria-live="polite">
                    <div className="cl-sec-head">
                      <h3>提交结果</h3>
                                </div>
                    <p className="cl-verdict">
                      <span className="cl-dot" data-tone={subOutcome.tone} aria-hidden="true" />
                      <b>{subOutcome.text}</b>
                      {subOutcome.code && <span className="cl-verdict-code num">{subOutcome.code}</span>}
                      {subSummary && <span className="cl-meta-inline num">通过 {subSummary.passed}/{subSummary.total} 组</span>}
                      {sub.status === "queued" && <button className="mt-btn mt-btn-ghost cl-cancel" onClick={cancel}>取消排队</button>}
                    </p>
                    <p className="cl-meta">{languageLabel(sub.language)} · 提交于 {fmtTime(sub.created_at)} · {sub.assignment ? `关联作业：${assignTitle(sub.assignment)}` : "自由练习"}</p>
                    {sub.status === "succeeded" && <button className="mt-linklike" onClick={() => onAttach({
                      kind: "评测结论", text: `${languageLabel(sub.language)} · ${sub.verdict}`, problem: sub.problem,
                      language: sub.language, submissionId: sub.id })}>向知环询问这次评测</button>}
                    {subError && <p className="cl-inline-error" role="alert">{subError}</p>}
                    {sub.error && <p className="cl-inline-error" role="alert">服务失败：{sub.error}</p>}
                    {sub.report && (
                      <ul className="cl-cases" aria-label="逐组结果">
                        {sub.report.tests.map(t => (
                          <li key={t.id} className="cl-case" data-tone={t.passed ? "ok" : "bad"}>
                            {t.id} {t.passed ? "通过" : "未通过"}
                            <span className="cl-case-meta num">{fmtMs(t.time_ms)} · {fmtKb(t.memory_kb)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}

                <section className="mt-card cl-history" aria-label="本题提交历史">
                  <div className="cl-sec-head cl-history-head">
                    <h3>本题提交历史</h3>
                    <button className="mt-linklike" onClick={() => setHistoryKey(k => k + 1)}>刷新</button>
                  </div>
                  {history.phase === "ready" && <div className="cl-pager"><button disabled={!history.data.previous} onClick={() => setHistoryPage(page => page - 1)}>上一页</button><span>第 {historyPage} 页</span><button disabled={!history.data.next} onClick={() => setHistoryPage(page => page + 1)}>下一页</button></div>}
                  {history.phase === "loading" ? <Skeleton rows={3} />
                    : history.phase === "error" ? <ErrorState message={history.message} onRetry={() => setHistoryKey(k => k + 1)} />
                      : history.data.results.length === 0 ? (
                        <EmptyState title="还没有提交记录" hint="写好代码后点「提交评测」，记录会出现在这里。" />
                      ) : (
                        <div className="cl-table-scroll">
                          <table>
                            <thead>
                              <tr><th>时间</th><th>语言</th><th>结论</th><th>通过组数</th><th>作业</th><th><span className="sr-only">操作</span></th></tr>
                            </thead>
                            <tbody>
                              {history.data.results.map(s => {
                                const o = outcome(s);
                                const sum = summaryOf(s.report);
                                return (
                                  <tr key={s.id}>
                                    <td className="num">{fmtTime(s.created_at)}</td>
                                    <td>{languageLabel(s.language)}</td>
                                    <td><span className="cl-dot" data-tone={o.tone} aria-hidden="true" />{o.text}{o.code && `（${o.code}）`}</td>
                                    <td className="num">{sum ? `${sum.passed}/${sum.total}` : "不可用"}</td>
                                    <td>{s.assignment ? assignTitle(s.assignment) : "自由练习"}</td>
                                    <td>
                                      <details><summary>查看源码</summary><pre>{s.code}</pre></details>
                                      {isLanguage(s.language) && <button className="mt-linklike" onClick={() => {
                                        if (isLanguage(s.language)) selectLanguage(s.language, s.code);
                                      }}>载入代码</button>}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                </section>
              </>}
            </>
          )}
        </div>

        <aside className="cl-rail" aria-label="练习侧栏">
          {railError && <ErrorState message={railError} onRetry={() => setHistoryKey(k => k + 1)} />}
          <div className="mt-card cl-rail-card">
            <h3>今日 1 题</h3>
            {todayPick ? <>
              <p className="cl-rail-title"><span className="num">{displayCode(todayPick)}</span> {todayPick.title}</p>
              <p className="cl-rail-meta">
                <span className={`cl-diff cl-diff--${todayPick.difficulty}`}>{DIFF_TEXT[todayPick.difficulty]}</span>
                {todayPick.tags.map(t => <span className="mt-chip" key={t}>{t}</span>)}
              </p>
              <button className="mt-btn mt-btn-solid cl-btn-sm" onClick={() => selectProblem(todayPick.id)}>去练习</button>
            </> : <p className="cl-rail-meta">暂无推荐题</p>}
          </div>
          <div className="mt-card cl-rail-card">
            <h3>练习日历 · {calendar?.month ?? ""}</h3>
            <div className="cl-cal" aria-label="本月练习日历">
              {Array.from({ length: calendar?.days_in_month ?? 0 }, (_, i) => {
                const d = i + 1;
                const key = calendar?.month + "-" + String(d).padStart(2, "0");
                return <span key={d} className={`cl-cal-day${calDays.has(key) ? " done" : ""}${key === calendar?.today ? " today" : ""}`}>{d}</span>;
              })}
            </div>
            <p className="cl-rail-meta">蓝点 = 当天有提交</p>
          </div>
          <div className="mt-card cl-rail-card">
            <h3>我的题单</h3>
            {assignments.phase === "loading" ? <Skeleton rows={2} />
              : assignments.phase === "error" ? <ErrorState message={assignments.message} onRetry={() => setAssignKey(k => k + 1)} />
              : railAssigns.length === 0
              ? <p className="cl-rail-meta">加入班级后，作业题单会出现在这里。</p>
              : railAssigns.map(a => (
                <details key={a.id}><summary className="cl-rail-link">{a.title} · {a.problem_count} 题</summary>{a.problems.map((id, i) => <a className="cl-rail-link" key={id} href={problemLink(id, a.id)}>第 {i + 1} 题</a>)}</details>
              ))}
          </div>
        </aside>
      </div>
    </section>
  );
}
