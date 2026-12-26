import { useEffect, useState, type FormEvent } from "react";
import {
  createProblem, createTestCase, deleteProblem, deleteTestCase, displayCode,
  getManageProblem, listManageProblems, listTestCases, problemLink, updateProblem,
  type Difficulty, type JudgeMode, type Page, type Problem, type TestCase, type User,
} from "./spacesApi";
import { languages } from "../school/languages";
import ProblemImportModal from "./ProblemImportModal";
import { EmptyState, ErrorState, Skeleton } from "./States";

const DIFF_LABEL: Record<Difficulty, string> = { easy: "简单", medium: "中等", hard: "困难" };
const MODE_LABEL: Record<JudgeMode, string> = {
  exact: "精确比对", float: "浮点误差", spj: "Special Judge", functional: "函数式评测",
};

export default function ProblemManager({ user }: { user: User }) {
  const isSuper = Boolean(user.is_superuser);
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [published, setPublished] = useState("");
  const [judgeMode, setJudgeMode] = useState("");
  const [ordering, setOrdering] = useState("id");
  const [mineOnly, setMineOnly] = useState(!isSuper);
  const [pageNum, setPageNum] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);

  const [data, setData] = useState<Page<Problem> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);

  const [editing, setEditing] = useState<Problem | "new" | null>(null);
  const [casesTarget, setCasesTarget] = useState<Problem | null>(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => { setQ(qInput.trim()); setPageNum(1); }, 250);
    return () => window.clearTimeout(t);
  }, [qInput]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    listManageProblems({
      q: q || undefined,
      difficulty: difficulty || undefined,
      published: published || undefined,
      judge_mode: judgeMode || undefined,
      ordering,
      mine: mineOnly ? 1 : undefined,
      page: pageNum,
    })
      .then(res => { if (alive) setData(res); })
      .catch(err => { if (alive) setError(err instanceof Error ? err.message : "加载题库失败。"); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [q, difficulty, published, judgeMode, ordering, mineOnly, pageNum, reloadKey]);

  const reload = () => setReloadKey(k => k + 1);
  const canEdit = (p: Problem) => isSuper || p.owner === user.id;

  async function openEdit(p: Problem) {
    setError(""); setNotice("");
    try {
      const fresh = await getManageProblem(p.id);
      setEditing(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : "读取题目详情失败。");
    }
  }

  async function togglePublish(p: Problem) {
    setBusyId(p.id); setError(""); setNotice("");
    try {
      await updateProblem(p.id, { published: !p.published });
      setNotice(p.published ? `已下架「${p.title}」。` : `已发布「${p.title}」。`);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换发布状态失败。");
    } finally { setBusyId(null); }
  }

  async function remove(p: Problem) {
    if (!window.confirm(`确认删除题目「${p.title}」？已有提交或作业引用的题目无法删除，请改为下架。`)) return;
    setBusyId(p.id); setError(""); setNotice("");
    try {
      await deleteProblem(p.id);
      setNotice(`已删除「${p.title}」。`);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败。");
    } finally { setBusyId(null); }
  }

  const rows = data?.results ?? [];

  return (
    <div className="cs-panel-body" aria-label="题库管理">
      <div className="cs-panel-bar">
        <div className="cs-mgr-filters">
          <input
            className="cs-input cs-mgr-search"
            value={qInput}
            onChange={e => setQInput(e.target.value)}
            placeholder="搜索题号、标题或 slug"
            aria-label="搜索题目"
          />
          <select className="cs-input cs-mgr-select" value={difficulty} onChange={e => { setDifficulty(e.target.value); setPageNum(1); }} aria-label="难度筛选">
            <option value="">全部难度</option>
            <option value="easy">简单</option>
            <option value="medium">中等</option>
            <option value="hard">困难</option>
          </select>
          <select className="cs-input cs-mgr-select" value={published} onChange={e => { setPublished(e.target.value); setPageNum(1); }} aria-label="发布状态">
            <option value="">全部状态</option>
            <option value="true">已发布</option>
            <option value="false">草稿</option>
          </select>
          <select className="cs-input cs-mgr-select" value={judgeMode} onChange={e => { setJudgeMode(e.target.value); setPageNum(1); }} aria-label="评测模式">
            <option value="">全部模式</option>
            <option value="exact">精确比对</option>
            <option value="float">浮点误差</option>
            <option value="spj">Special Judge</option>
            <option value="functional">函数式评测</option>
          </select>
          <select className="cs-input cs-mgr-select" value={ordering} onChange={e => { setOrdering(e.target.value); setPageNum(1); }} aria-label="排序方式">
            <option value="id">按题号升序</option>
            <option value="-id">最新创建</option>
            <option value="difficulty">难度从低到高</option>
            <option value="-pass_rate">通过率从高到低</option>
            <option value="-submissions">提交数最多</option>
          </select>
          <label className="cs-check cs-mgr-check">
            <input type="checkbox" checked={mineOnly} onChange={e => { setMineOnly(e.target.checked); setPageNum(1); }} />
            <span>仅看我创建的</span>
          </label>
        </div>
        <div className="cs-mgr-pager-btns">
          <button type="button" className="mt-btn mt-btn-pill cs-btn-sm" onClick={() => setImporting(true)}>
            批量导入
          </button>
          <button type="button" className="mt-btn mt-btn-solid cs-btn-sm" onClick={() => setEditing("new")}>
            新建题目
          </button>
        </div>
      </div>

      <div className="cs-form-msgs">
        {error && <p className="cs-msg cs-msg--error" role="alert">{error}</p>}
        {notice && <p className="cs-msg cs-msg--ok" role="status">{notice}</p>}
      </div>

      {loading && !rows.length ? (
        <div className="cs-mgr-pad"><Skeleton rows={4} /></div>
      ) : error && !rows.length ? (
        <div className="cs-mgr-pad"><ErrorState message={error} onRetry={reload} /></div>
      ) : rows.length === 0 ? (
        <div className="cs-mgr-pad"><EmptyState title="暂无符合条件的题目" hint="点击右上角「新建题目」，或调整筛选条件。" /></div>
      ) : (
        <div className="cs-scroll">
          <table className="cs-full">
            <caption className="sr-only">题库管理列表</caption>
            <thead>
              <tr>
                <th scope="col">题号</th>
                <th scope="col">题目</th>
                <th scope="col">难度</th>
                <th scope="col">模式</th>
                <th scope="col">样例 / 私测</th>
                <th scope="col">通过率</th>
                <th scope="col">状态</th>
                {isSuper && <th scope="col">创建者</th>}
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(p => (
                <tr key={p.id}>
                  <td className="num"><code>{displayCode(p)}</code></td>
                  <td className="cs-mgr-title-cell">
                    <a href={problemLink(p.id)} className="cs-mgr-title-link">{p.title}</a>
                    {p.tags.length > 0 && <span className="cs-mgr-subtags">{p.tags.slice(0, 3).join(" · ")}</span>}
                  </td>
                  <td>{DIFF_LABEL[p.difficulty]}</td>
                  <td><span className="cs-badge">{MODE_LABEL[p.judge_mode ?? "exact"]}</span></td>
                  <td className="num">{p.sample_count} / {p.private_test_count ?? "—"}</td>
                  <td className="num">
                    {p.pass_rate != null ? `${p.pass_rate}% (${p.submission_count})` : "—"}
                  </td>
                  <td>
                    <span className="cs-status">
                      <span className={`cs-dot cs-dot--${p.published ? "ok" : "muted"}`} aria-hidden="true" />
                      {p.published ? "已发布" : "草稿"}
                    </span>
                  </td>
                  {isSuper && <td><code>{p.owner_username ?? `#${p.owner}`}</code></td>}
                  <td className="cs-mgr-actions">
                    {canEdit(p) ? <>
                      <button type="button" className="mt-linklike" onClick={() => void openEdit(p)}>编辑</button>
                      <button type="button" className="mt-linklike" onClick={() => setCasesTarget(p)}>测试点</button>
                      <button type="button" className="mt-linklike" disabled={busyId === p.id} onClick={() => void togglePublish(p)}>
                        {p.published ? "下架" : "发布"}
                      </button>
                      <button type="button" className="mt-linklike cs-danger-link" disabled={busyId === p.id} onClick={() => void remove(p)}>
                        删除
                      </button>
                    </> : <span className="cs-muted-text">只读</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.count > 0 && (
        <div className="cs-panel-bar cs-mgr-pager">
          <span className="cs-muted-text">共 <span className="num">{data.count}</span> 道题 · 第 {pageNum} 页</span>
          <div className="cs-mgr-pager-btns">
            <button type="button" className="mt-btn mt-btn-pill cs-btn-sm" disabled={pageNum <= 1 || loading} onClick={() => setPageNum(n => n - 1)}>上一页</button>
            <button type="button" className="mt-btn mt-btn-pill cs-btn-sm" disabled={!data.next || loading} onClick={() => setPageNum(n => n + 1)}>下一页</button>
          </div>
        </div>
      )}

      {editing && (
        <ProblemEditorModal
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={saved => {
            setEditing(null);
            setNotice(editing === "new" ? `已创建草稿「${saved.title}」，请继续添加私有测试点后发布。` : `已更新「${saved.title}」（v${saved.version}）。`);
            reload();
          }}
        />
      )}

      {casesTarget && (
        <TestCasesModal
          problem={casesTarget}
          onClose={() => { setCasesTarget(null); reload(); }}
        />
      )}

      {importing && (
        <ProblemImportModal
          user={user}
          onClose={() => setImporting(false)}
          onImported={summary => {
            setImporting(false);
            setNotice(summary);
            reload();
          }}
        />
      )}
    </div>
  );
}

function ProblemEditorModal({ initial, onClose, onSaved }: {
  initial: Problem | null; onClose: () => void; onSaved: (p: Problem) => void;
}) {
  const [slug, setSlug] = useState(initial?.slug ?? "");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [difficulty, setDifficulty] = useState<Difficulty>(initial?.difficulty ?? "easy");
  const [judgeMode, setJudgeMode] = useState<JudgeMode>(initial?.judge_mode ?? "exact");
  const [floatTolerance, setFloatTolerance] = useState(String(initial?.float_tolerance ?? 1e-6));
  const [checkerLanguage, setCheckerLanguage] = useState(initial?.checker_language ?? "python");
  const [checkerCode, setCheckerCode] = useState(initial?.checker_code ?? "");
  const [failFast, setFailFast] = useState(Boolean(initial?.fail_fast));
  const [timeLimit, setTimeLimit] = useState(String(initial?.time_limit_ms ?? 1000));
  const [memoryLimit, setMemoryLimit] = useState(String(initial?.memory_limit_mb ?? 128));
  const [tagsText, setTagsText] = useState((initial?.tags ?? []).join(", "));
  const [source, setSource] = useState(initial?.source ?? "");
  const [statement, setStatement] = useState(initial?.statement ?? "");
  const [inputDesc, setInputDesc] = useState(initial?.input_description ?? "");
  const [outputDesc, setOutputDesc] = useState(initial?.output_description ?? "");
  const [constraints, setConstraints] = useState(initial?.constraints ?? "");
  const [starter, setStarter] = useState(initial?.starter ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    const tags = tagsText.split(/[,，]/).map(s => s.trim()).filter(Boolean);
    const payload = {
      slug: slug.trim(),
      title: title.trim(),
      statement: statement.trim(),
      input_description: inputDesc,
      output_description: outputDesc,
      constraints,
      starter,
      difficulty,
      tags,
      source: source.trim(),
      judge_mode: judgeMode,
      float_tolerance: Number(floatTolerance) || 1e-6,
      checker_language: checkerLanguage,
      checker_code: judgeMode === "spj" ? checkerCode : "",
      fail_fast: failFast,
      time_limit_ms: Number(timeLimit) || 1000,
      memory_limit_mb: Number(memoryLimit) || 128,
    };
    try {
      const saved = initial
        ? await updateProblem(initial.id, payload)
        : await createProblem({ ...payload, published: false });
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存题目失败。");
      setBusy(false);
    }
  }

  return (
    <div className="mt-mask" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mt-modal cs-modal cs-modal--xl" role="dialog" aria-modal="true" aria-label={initial ? "编辑题目" : "新建题目"} style={{ position: "relative" }}>
        <button className="mt-close" aria-label="关闭" onClick={onClose}>×</button>
        <h2>{initial ? `编辑题目 · ${displayCode(initial)}` : "新建题目（草稿）"}</h2>
        <form onSubmit={e => void submit(e)}>
          <div className="cs-form-grid2">
            <div className="cs-field">
              <label htmlFor="pm-slug">Slug（英文/数字/连字符）</label>
              <input id="pm-slug" className="cs-input" value={slug} onChange={e => setSlug(e.target.value)} required placeholder="如 p11-two-sum" />
            </div>
            <div className="cs-field">
              <label htmlFor="pm-title">题目标题</label>
              <input id="pm-title" className="cs-input" value={title} onChange={e => setTitle(e.target.value)} required placeholder="两数之和" />
            </div>
            <div className="cs-field">
              <label htmlFor="pm-diff">难度</label>
              <select id="pm-diff" className="cs-input" value={difficulty} onChange={e => setDifficulty(e.target.value as Difficulty)}>
                <option value="easy">简单</option>
                <option value="medium">中等</option>
                <option value="hard">困难</option>
              </select>
            </div>
            <div className="cs-field">
              <label htmlFor="pm-mode">评测模式</label>
              <select id="pm-mode" className="cs-input" value={judgeMode} onChange={e => setJudgeMode(e.target.value as JudgeMode)}>
                <option value="exact">精确文本比对</option>
                <option value="float">浮点误差比对</option>
                <option value="spj">自定义 Special Judge</option>
                <option value="functional">可信函数式评测</option>
              </select>
            </div>
            <div className="cs-field">
              <label htmlFor="pm-time">基准时限 (ms, 100–10000)</label>
              <input id="pm-time" className="cs-input" type="number" min={100} max={10000} value={timeLimit} onChange={e => setTimeLimit(e.target.value)} />
            </div>
            <div className="cs-field">
              <label htmlFor="pm-mem">基准内存 (MB, 16–1024)</label>
              <input id="pm-mem" className="cs-input" type="number" min={16} max={1024} value={memoryLimit} onChange={e => setMemoryLimit(e.target.value)} />
            </div>
            <div className="cs-field">
              <label htmlFor="pm-tags">标签（逗号分隔，最多 10 个）</label>
              <input id="pm-tags" className="cs-input" value={tagsText} onChange={e => setTagsText(e.target.value)} placeholder="数组, 哈希" />
            </div>
            <div className="cs-field">
              <label htmlFor="pm-source">来源</label>
              <input id="pm-source" className="cs-input" value={source} onChange={e => setSource(e.target.value)} placeholder="广州理工 OJ 原创" />
            </div>
          </div>

          {(judgeMode === "float" || judgeMode === "functional") && (
            <div className="cs-field">
              <label htmlFor="pm-tol">浮点误差容忍度 (0 &lt; tol ≤ 1)</label>
              <input id="pm-tol" className="cs-input" value={floatTolerance} onChange={e => setFloatTolerance(e.target.value)} />
            </div>
          )}

          {judgeMode === "spj" && (
            <div className="cs-spj-box">
              <div className="cs-field">
                <label htmlFor="pm-chk-lang">Special Judge 校验器语言（读取同目录 input.txt / output.txt / expected.txt，退出 0=AC，1=WA）</label>
                <select id="pm-chk-lang" className="cs-input" value={checkerLanguage} onChange={e => setCheckerLanguage(e.target.value)}>
                  {Object.entries(languages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </div>
              <div className="cs-field">
                <label htmlFor="pm-chk-code">校验器源码（学生不可见）</label>
                <textarea id="pm-chk-code" className="cs-input cs-mono-area" rows={5} value={checkerCode} onChange={e => setCheckerCode(e.target.value)} required />
              </div>
            </div>
          )}

          <div className="cs-field">
            <label htmlFor="pm-stmt">题目描述（支持 Markdown）</label>
            <textarea id="pm-stmt" className="cs-input" rows={4} value={statement} onChange={e => setStatement(e.target.value)} required />
          </div>
          <div className="cs-form-grid2">
            <div className="cs-field">
              <label htmlFor="pm-in">输入说明</label>
              <textarea id="pm-in" className="cs-input" rows={2} value={inputDesc} onChange={e => setInputDesc(e.target.value)} />
            </div>
            <div className="cs-field">
              <label htmlFor="pm-out">输出说明</label>
              <textarea id="pm-out" className="cs-input" rows={2} value={outputDesc} onChange={e => setOutputDesc(e.target.value)} />
            </div>
          </div>
          <div className="cs-field">
            <label htmlFor="pm-con">数据范围与约束</label>
            <input id="pm-con" className="cs-input" value={constraints} onChange={e => setConstraints(e.target.value)} />
          </div>
          <div className="cs-field">
            <label htmlFor="pm-starter">代码模板（可选）</label>
            <textarea id="pm-starter" className="cs-input cs-mono-area" rows={3} value={starter} onChange={e => setStarter(e.target.value)} />
          </div>

          <div className="cs-form-foot">
            <label className="cs-check">
              <input type="checkbox" checked={failFast} onChange={e => setFailFast(e.target.checked)} />
              <span>启用 Fail-Fast（首个非 AC 即停止同组评测）</span>
            </label>
            <button className="mt-btn mt-btn-solid" type="submit" disabled={busy}>{busy ? "保存中…" : "保存题目"}</button>
          </div>
          {error && <p className="cs-msg cs-msg--error" role="alert">{error}</p>}
        </form>
      </div>
    </div>
  );
}

function TestCasesModal({ problem, onClose }: { problem: Problem; onClose: () => void }) {
  const [cases, setCases] = useState<TestCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [stdin, setStdin] = useState("");
  const [expected, setExpected] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [subtask, setSubtask] = useState("");
  const [score, setScore] = useState("0");
  const [busy, setBusy] = useState(false);

  async function load() {
    setLoading(true); setError("");
    try {
      const page = await listTestCases(problem.id);
      setCases(page.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载测试点失败。");
    } finally { setLoading(false); }
  }

  useEffect(() => { void load(); }, [problem.id]);

  async function addCase(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await createTestCase({
        problem: problem.id,
        stdin,
        expected_stdout: expected,
        is_public: isPublic,
        position: cases.length,
        subtask: subtask.trim(),
        score: Math.max(0, Number(score) || 0),
      });
      setStdin(""); setExpected("");
      setNotice("已添加测试点，题目版本已自动递增。");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加测试点失败。");
    } finally { setBusy(false); }
  }

  async function removeCase(tc: TestCase) {
    if (!window.confirm(`确认删除测试点 #${tc.id}？`)) return;
    setError(""); setNotice("");
    try {
      await deleteTestCase(tc.id);
      setNotice(`已删除测试点 #${tc.id}。`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败（已发布题目必须保留至少 1 组私有测试）。");
    }
  }

  const pubCount = cases.filter(c => c.is_public).length;
  const privCount = cases.length - pubCount;

  return (
    <div className="mt-mask" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mt-modal cs-modal cs-modal--xl" role="dialog" aria-modal="true" aria-label="测试点管理" style={{ position: "relative" }}>
        <button className="mt-close" aria-label="关闭" onClick={onClose}>×</button>
        <h2>测试点管理 · {problem.title}</h2>
        <p className="cs-muted-text" style={{ marginTop: 0 }}>
          公开样例 {pubCount} 组 · 私有测试 {privCount} 组（发布题目至少需要 1 组私有测试；配置子任务/分值将自动启用部分分）。
        </p>

        {error && <p className="cs-msg cs-msg--error" role="alert">{error}</p>}
        {notice && <p className="cs-msg cs-msg--ok" role="status">{notice}</p>}

        {loading ? <Skeleton rows={3} /> : cases.length === 0 ? (
          <EmptyState title="暂无测试点" hint="在下方添加公开样例与私有测试数据。" />
        ) : (
          <div className="cs-scroll cs-tc-list">
            <table className="cs-full">
              <thead>
                <tr><th>#</th><th>类型</th><th>子任务</th><th>分值</th><th>输入预览</th><th>期望输出预览</th><th>操作</th></tr>
              </thead>
              <tbody>
                {cases.map((tc, idx) => (
                  <tr key={tc.id}>
                    <td className="num">{idx + 1}</td>
                    <td>
                      <span className="cs-status">
                        <span className={`cs-dot cs-dot--${tc.is_public ? "info" : "ok"}`} aria-hidden="true" />
                        {tc.is_public ? "公开样例" : "私有测试"}
                      </span>
                    </td>
                    <td>{tc.subtask || "—"}</td>
                    <td className="num">{tc.score || "—"}</td>
                    <td><code>{tc.stdin.slice(0, 28).replace(/\n/g, "↵")}</code></td>
                    <td><code>{tc.expected_stdout.slice(0, 28).replace(/\n/g, "↵")}</code></td>
                    <td>
                      <button type="button" className="mt-linklike cs-danger-link" onClick={() => void removeCase(tc)}>删除</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <form className="cs-tc-form" onSubmit={e => void addCase(e)}>
          <h3>新增测试点</h3>
          <div className="cs-form-grid2">
            <div className="cs-field">
              <label htmlFor="tc-in">标准输入 (stdin)</label>
              <textarea id="tc-in" className="cs-input cs-mono-area" rows={3} value={stdin} onChange={e => setStdin(e.target.value)} />
            </div>
            <div className="cs-field">
              <label htmlFor="tc-out">期望输出 (expected_stdout)</label>
              <textarea id="tc-out" className="cs-input cs-mono-area" rows={3} value={expected} onChange={e => setExpected(e.target.value)} />
            </div>
            <div className="cs-field">
              <label htmlFor="tc-sub">子任务分组（可选，如 S1）</label>
              <input id="tc-sub" className="cs-input" value={subtask} onChange={e => setSubtask(e.target.value)} placeholder="留空表示普通测试" />
            </div>
            <div className="cs-field">
              <label htmlFor="tc-score">分值（0 表示不按分值汇总）</label>
              <input id="tc-score" className="cs-input" type="number" min={0} max={1000} value={score} onChange={e => setScore(e.target.value)} />
            </div>
          </div>
          <div className="cs-form-foot">
            <label className="cs-check">
              <input type="checkbox" checked={isPublic} onChange={e => setIsPublic(e.target.checked)} />
              <span>设为公开样例（学生可见）</span>
            </label>
            <button className="mt-btn mt-btn-solid" type="submit" disabled={busy}>{busy ? "添加中…" : "添加测试点"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
