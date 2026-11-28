import { useCallback, useEffect, useRef, useState } from 'react';
import type { Assignment, Page, Problem, Run, Submission, User } from './api';
import { ApiError, api, newId, query } from './api';
import { clearLastSubmission, loadDraft, loadLanguage, loadLastSubmission, saveDraft, saveLanguage, saveLastSubmission } from './draft';
import { bytes, difficultyLabel, duration, dueState, memory } from './format';
import Markdown from './Markdown';
import { navigate } from './router';
import CodeEditor from './CodeEditor';
import LanguageSelect from './LanguageSelect';
import { languageLabel, starterFor, type Language } from './languages';
import { caseSummary, isRunning, outcome } from './status';
import { usePolling } from './usePoll';

type Props = { problemId: number; assignmentId: number | null; user: User };

// A-03 做题工作台：运行与正式提交是两条独立链路。
// 运行只返回真实输出；正式提交才产生 verdict、历史与成绩。
export default function Workspace({ problemId, assignmentId, user }: Props) {
  const [problem, setProblem] = useState<Problem | null>(null);
  const [assignment, setAssignment] = useState<Assignment | null>(null);
  const [code, setCode] = useState('');
  const [language, setLanguage] = useState<Language>('python');
  const [draftAt, setDraftAt] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [run, setRun] = useState<Run | null>(null);
  const [stdin, setStdin] = useState('');
  const [runBusy, setRunBusy] = useState(false);
  const [runNotice, setRunNotice] = useState('');

  const [submission, setSubmission] = useState<Submission | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // 网络失败或 5xx 时保留同一提交编号，重试不会重复计数。
  const [pending, setPending] = useState<{ key: string; id: string } | null>(null);
  const [recent, setRecent] = useState<Submission[]>([]);

  const teacher = user.role === 'teacher';
  // 提前算好“是否有任务在评测中”：提交/运行/快捷键都要用它做互斥，
  // 放在下方会导致快捷键在加载态下读到未初始化的绑定。
  const active = !!submission && isRunning(submission.status);
  const submitKey = JSON.stringify([problemId, assignmentId, language, code]);
  const pendingId = pending?.key === submitKey ? pending.id : null;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setRun(null);
    setSubmission(null);
    setPending(null);
    setRecent([]);
    api<Problem>(`/api/v1/problems/${problemId}/`)
      .then(value => {
        if (!active) return;
        setProblem(value);
        const savedLanguage = loadLanguage(user.id, problemId);
        setLanguage(savedLanguage);
        setCode(loadDraft(user.id, problemId, savedLanguage) ?? starterFor(savedLanguage, value.starter));
        setDraftAt('');
      })
      .catch(failure => { if (active) setError((failure as Error).message); })
      .finally(() => { if (active) setLoading(false); });
    api<Page<Submission>>(`/api/v1/submissions/${query({ problem: problemId, page: 1 })}`)
      .then(value => { if (active) setRecent(value.results.slice(0, 5)); })
      .catch(() => { /* 历史加载失败不影响做题 */ });
    return () => { active = false; };
  }, [problemId, user.id]);

  // 指定作业进入时展示作业名与截止状态；自由练习没有作业。
  useEffect(() => {
    if (!assignmentId) { setAssignment(null); return; }
    let active = true;
    api<Assignment>(`/api/v1/assignments/${assignmentId}/`)
      .then(value => { if (active) setAssignment(value); })
      .catch(() => { if (active) setAssignment(null); });
    return () => { active = false; };
  }, [assignmentId]);

  // 刷新或重进页面时恢复最近一次提交的查询，终态也可复核。
  useEffect(() => {
    const id = loadLastSubmission(user.id, problemId);
    if (!id) return;
    let active = true;
    api<Submission>(`/api/v1/submissions/${id}/`)
      .then(value => { if (active) setSubmission(value); })
      .catch(() => { clearLastSubmission(user.id, problemId); });
    return () => { active = false; };
  }, [problemId, user.id]);

  function edit(next: string) {
    setCode(next);
    saveDraft(user.id, problemId, next, language);
    setDraftAt(new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }));
  }

  function selectLanguage(next: Language) {
    if (!problem) return;
    setLanguage(next);
    saveLanguage(user.id, problemId, next);
    setCode(loadDraft(user.id, problemId, next) ?? starterFor(next, problem.starter));
    setDraftAt('');
  }

  // 轮询只读取 ref 里的最新任务编号，避免把副作用塞进 setState 更新函数。
  const submissionRef = useRef<Submission | null>(null);
  submissionRef.current = submission;
  const runRef = useRef<Run | null>(null);
  runRef.current = run;

  const pollSubmission = useCallback(async () => {
    const current = submissionRef.current;
    if (!current) return;
    const value = await api<Submission>(`/api/v1/submissions/${current.id}/`);
    setSubmission(value);
  }, []);
  usePolling(!!submission && isRunning(submission.status), pollSubmission);

  const pollRun = useCallback(async () => {
    const current = runRef.current;
    if (!current) return;
    const value = await api<Run>(`/api/v1/runs/${current.id}/`);
    setRun(value);
  }, []);
  usePolling(!!run && isRunning(run.status), pollRun);

  async function startRun(payload: { sample?: number; stdin?: string }) {
    if (!problem || runBusy || active) return;
    setRunBusy(true);
    setRunNotice('');
    setError('');
    try {
      const value = await api<Run>('/api/v1/runs/', {
        method: 'POST',
        body: JSON.stringify({ problem: problem.id, language, code, ...payload }),
      });
      setRun(value);
      if (payload.sample === undefined) setRunNotice('自定义输入运行结果仅供参考，不产生官方成绩。');
      else setRunNotice('');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setRunBusy(false);
    }
  }

  async function submit() {
    if (!problem || submitting || active) return;
    setSubmitting(true);
    setError('');
    const id = pendingId ?? newId();
    try {
      const value = await api<Submission>('/api/v1/submissions/', {
        method: 'POST',
        body: JSON.stringify({ id, problem: problem.id, assignment: assignmentId, language, code }),
      });
      setPending(null);
      setSubmission(value);
      saveLastSubmission(user.id, problem.id, value.id);
      setRecent(previous => [value, ...previous.filter(row => row.id !== value.id)].slice(0, 5));
    } catch (failure) {
      const reason = failure as ApiError;
      // 服务端明确拒绝（4xx）时换编号没有意义；只有网络/5xx 才保留编号等待重试。
      if (reason.status === 0 || reason.status >= 500) setPending({ key: submitKey, id });
      setError(reason.message);
    } finally {
      setSubmitting(false);
    }
  }

  // 只允许取消尚未开始的任务；服务端会把 cancelled 写回记录，页面据此停止轮询。
  async function cancelSubmission() {
    if (!submission) return;
    setCancelling(true);
    setError('');
    try {
      const value = await api<Submission>(`/api/v1/submissions/${submission.id}/cancel/`, { method: 'POST', body: '{}' });
      setSubmission(value);
      setRecent(previous => previous.map(row => (row.id === value.id ? value : row)));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setCancelling(false);
    }
  }

  // 快捷键：Ctrl/⌘ + Enter 正式提交，Ctrl/⌘ + ' 运行自定义输入。
  // 用 ref 保存最新处理函数，避免每次输入都重新绑定全局监听。
  const shortcut = useRef({ submit, run: () => startRun({ stdin }) });
  shortcut.current = { submit, run: () => startRun({ stdin }) };
  useEffect(() => {
    if (teacher) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        void shortcut.current.submit();
      } else if (event.key === "'" || event.key === '’') {
        event.preventDefault();
        void shortcut.current.run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [teacher]);

  if (loading) return <section className="school-section"><p role="status">正在加载题目…</p></section>;
  if (!problem) return <section className="school-section">
    <p className="school-error" role="alert">{error || '题目不存在或没有访问权限。'}</p>
    <button onClick={() => navigate({ view: 'bank', filters: { q: '', difficulty: '', tag: '', status: '', page: 1 } })}>返回题库</button>
  </section>;

  const due = dueState(assignment?.due_at ?? null);

  return <section className="school-section">
    <div className="school-heading">
      <div>
        <p className="school-eyebrow">题目 #{problem.id} · {difficultyLabel(problem.difficulty)}</p>
        <h1>{problem.title}</h1>
      </div>
      <button onClick={() => navigate({ view: 'bank', filters: { q: '', difficulty: '', tag: '', status: '', page: 1 } })}>返回题库</button>
    </div>
    <p className="school-meta">
      <span>时限 {problem.time_limit_ms} ms</span>
      <span>内存 {problem.memory_limit_mb} MB</span>
      <span>源码上限 {bytes(128 * 1024)}</span>
      {problem.tags.length > 0 && <span>{problem.tags.join(' · ')}</span>}
    </p>
    {assignment && <p className={due.overdue ? 'school-notice school-notice-warn' : 'school-help'}>
      当前作业：{assignment.title} · {due.text}{due.overdue ? '（提交会被拒绝）' : ''}
    </p>}
    {!assignmentId && <p className="school-help">自由练习：这次提交会计入个人进度，但不算任何作业成绩。</p>}
    {error && <p className="school-error" role="alert">{error}</p>}

    <div className="school-workspace">
      <div className="school-workspace-pane">
        <h2>题目描述</h2>
        <Markdown text={problem.statement} />
        {problem.input_description && <><h3>输入格式</h3><Markdown text={problem.input_description} /></>}
        {problem.output_description && <><h3>输出格式</h3><Markdown text={problem.output_description} /></>}
        {problem.constraints && <><h3>数据范围</h3><Markdown text={problem.constraints} /></>}

        <h3>公开样例</h3>
        {problem.samples.length === 0 && <p className="school-help">该题暂未提供公开样例。</p>}
        {problem.samples.map((sample, index) => <div className="school-sample" key={sample.id}>
          <div className="school-sample-head">
            <span>样例 {index + 1}</span>
            <button type="button" disabled={teacher || runBusy} onClick={() => void startRun({ sample: sample.id })}>用这段输入运行</button>
          </div>
          <div className="school-sample-body">
            <div><span className="school-help">输入</span><pre>{sample.stdin}</pre></div>
            <div><span className="school-help">输出</span><pre>{sample.expected_stdout}</pre></div>
          </div>
        </div>)}
      </div>

      <div className="school-workspace-pane">
        <div className="school-editor-head">
          <h2>代码编辑</h2>
          {draftAt && <span className="school-help" role="status">草稿已保存 {draftAt}</span>}
        </div>
        {teacher
          ? <p className="school-help">教师视图只显示题面与代码区；提交由学生完成。</p>
          : <>
              <div className="school-editor-tools"><LanguageSelect value={language} onChange={selectLanguage} /></div>
              <CodeEditor value={code} onChange={edit} language={language} />
              <div className="school-editor-tools">
                <button type="button" onClick={() => {
                  if (code.trim() && !window.confirm('用题目模板覆盖当前代码？')) return;
                  edit(starterFor(language, problem.starter));
                }}>载入题目模板</button>
                <span className="school-help">草稿按账号、题目与语言分别保存，只存在当前浏览器。</span>
              </div>

              <div className="school-run-row">
                <button type="button" disabled={runBusy || active} onClick={() => void startRun({ stdin })}>
                  {runBusy ? '正在运行…' : '用自定义输入运行'}
                </button>
                <button className="school-primary" type="button" disabled={submitting || active} onClick={() => void submit()}>
                  {submitting ? '正在提交…' : active ? '评测中…' : pendingId ? '重试提交（同一编号）' : '正式提交评测'}
                </button>
              </div>
              <label className="school-stdin">自定义输入（stdin）
                <textarea value={stdin} onChange={event => setStdin(event.target.value)} rows={3} placeholder="留空表示不提供输入" />
              </label>
              <p className="school-help">
                运行不会产生成绩，也不会出现在提交历史里；只有“正式提交评测”才会被记为一次提交。
                {pendingId && ' 上次提交未确认，重试沿用同一个提交编号。'}
                {' '}快捷键：Ctrl/⌘ + Enter 提交，Ctrl/⌘ + &apos; 运行。
              </p>
            </>}
      </div>
    </div>

    {run && !teacher && <RunPanel run={run} notice={runNotice} />}
    {submission && <SubmissionPanel
      submission={submission}
      cancelling={cancelling}
      onCancel={() => void cancelSubmission()}
    />}

    {recent.length > 0 && <div className="school-recent">
      <h3>本题最近的提交</h3>
      <ul>
        {recent.map(item => {
          const value = outcome(item);
          return <li key={item.id}>
            <span className={`school-status school-status-${value.tone}`}>{value.text}</span>
            <span>{languageLabel(item.language)}</span>
            <time>{new Date(item.created_at).toLocaleString('zh-CN', { hour12: false })}</time>
            <button type="button" onClick={() => setSubmission(item)}>查看结果</button>
          </li>;
        })}
      </ul>
    </div>}
  </section>;
}

function RunPanel({ run, notice }: { run: Run; notice: string }) {
  const value = run.result;
  return <div className="school-panel" aria-live="polite">
    <div className="school-panel-head">
      <h3>运行结果</h3>
      <span className="school-help">{languageLabel(run.language)} · {run.is_sample ? '公开样例运行' : '自定义输入运行'} · 不产生成绩</span>
    </div>
    {isRunning(run.status) && <p>正在运行…</p>}
    {run.status === 'failed' && <p className="school-error" role="alert">{run.error || '运行服务暂不可用。'}</p>}
    {run.status === 'cancelled' && <p className="school-help">本次运行已取消。</p>}
    {value && <>
      <p className="school-meta">
        <span>{value.sandbox_status === 'Compile Error' ? '编译错误' : `沙箱状态 ${value.sandbox_status}`}</span>
        <span>用时 {duration(value.time_ms)}</span>
        <span>内存 {memory(value.memory_kb)}</span>
        <span>退出码 {value.exit_status ?? '不可用'}</span>
        {value.sandbox_status !== 'Compile Error' && typeof value.matched === 'boolean' && <span className={value.matched ? 'school-status school-status-ok' : 'school-status school-status-bad'}>
          {value.matched ? '与样例输出一致' : '与样例输出不一致'}
        </span>}
      </p>
      <p className="school-help">本次运行限制：时限 {run.time_limit_ms} ms，内存 {run.memory_limit_mb} MB。</p>
      {notice && <p className="school-help">{notice}</p>}
      <div className="school-outputs">
        <div><span className="school-help">标准输出</span><pre>{value.stdout || '（空）'}</pre></div>
        {value.stderr && <div><span className="school-help">标准错误</span><pre className="school-error-output">{value.stderr}</pre></div>}
      </div>
    </>}
  </div>;
}

function SubmissionPanel({ submission, cancelling, onCancel }: {
  submission: Submission;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const value = outcome(submission);
  const summary = caseSummary(submission.report);
  // 只报“第几组未通过”，不带隐藏输入、期望输出和原始输出。
  const failed = (submission.report?.tests ?? []).filter(test => !test.passed).map(test => test.why);
  return <div className="school-panel" aria-live="polite">
    <div className="school-panel-head">
      <h3>
        评测结论：
        <span className={`school-status school-status-${value.tone}`}>{value.text}{value.code ? `（${value.code}）` : ''}</span>
      </h3>
      <span className="school-help">
        {languageLabel(submission.language)} · 提交编号 <code title={submission.id}>{submission.id.slice(0, 8)}</code>
        {' · '}
        <time>{new Date(submission.created_at).toLocaleString('zh-CN', { hour12: false })}</time>
      </span>
      {submission.status === 'queued' && <button type="button" disabled={cancelling} onClick={onCancel}>
        {cancelling ? '正在取消…' : '取消本次提交'}
      </button>}
    </div>

    {isRunning(submission.status) && <p>评测进行中，页面会自动更新结果。</p>}
    {submission.status === 'failed' && <p className="school-error" role="alert">
      评测服务未能完成本次任务，这不代表代码错误。请稍后重试；如持续出现请联系教师。
    </p>}
    {submission.status === 'cancelled' && <p className="school-help">本次提交已取消。</p>}

    {submission.status === 'succeeded' && <>
      {summary && <p className="school-meta"><span>通过测试 {summary.passed} / {summary.total}</span></p>}
      {failed.length > 0 && <p className="school-help">未通过的用例：{failed.join('、')}</p>}
      {submission.report && <details className="school-details">
        <summary>逐例摘要（不含隐藏输入与期望输出）</summary>
        <ul>
          {submission.report.tests.map(test => <li key={test.id}>
            <span>{test.why}</span>
            <span className={test.passed ? 'school-status school-status-ok' : 'school-status school-status-bad'}>
              {test.passed ? '通过' : test.message || '未通过'}
            </span>
            <span className="school-help">{duration(test.time_ms)} · {memory(test.memory_kb)}</span>
          </li>)}
        </ul>
      </details>}
    </>}
  </div>;
}
