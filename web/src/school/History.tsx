import { useEffect, useState } from 'react';
import type { Assignment, Page, Problem, Submission, User } from './api';
import { api, query } from './api';
import { dateTime } from './format';
import { emptyHistory, navigate } from './router';
import type { HistoryFilters } from './router';
import { saveDraft, saveLanguage } from './draft';
import { isLanguage, languageLabel } from './languages';
import Skeleton from './Skeleton';
import { caseSummary, isRunning, outcome } from './status';

type Props = { user: User; filters: HistoryFilters; problems: Problem[]; assignments: Assignment[] };

const VERDICT_OPTIONS = ['AC', 'WA', 'TLE', 'MLE', 'RE', 'OLE', 'CE'];

// A-04 提交历史：按题目、结论、作业筛选并分页；详情只读，可把旧代码载回编辑器。
export default function History({ user, filters, problems, assignments }: Props) {
  const [page, setPage] = useState<Page<Submission> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Submission | null>(null);
  const [studentText, setStudentText] = useState(filters.student);
  const teacher = user.role === 'teacher';

  useEffect(() => { setStudentText(filters.student); }, [filters.student]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api<Page<Submission>>(`/api/v1/submissions/${query({ ...filters })}`)
      .then(value => { if (active) setPage(value); })
      .catch(failure => { if (active) { setError((failure as Error).message); setPage(null); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filters.problem, filters.assignment, filters.verdict, filters.student, filters.page]);

  function update(patch: Partial<HistoryFilters>) {
    setSelected(null);
    navigate({ view: 'history', filters: { ...filters, ...patch, page: patch.page ?? 1 } });
  }

  // 学生用户名输入停止 300ms 后才写地址栏，避免逐字母查询。
  useEffect(() => {
    if (studentText === filters.student) return;
    const timer = window.setTimeout(() => update({ student: studentText }), 300);
    return () => window.clearTimeout(timer);
  }, [studentText]);

  const rows = page?.results ?? [];
  const filtered = filters.problem || filters.assignment || filters.verdict || filters.student;

  return <section className="school-section">
    <div className="school-heading">
      <div>
        <p className="school-eyebrow">提交记录</p>
        <h1>{teacher ? '本班学生的提交' : '我的提交记录'}</h1>
      </div>
      <span className="school-help">共 {page?.count ?? 0} 条</span>
    </div>

    <form className="school-filters" onSubmit={event => event.preventDefault()}>
      <label>题目
        <select value={filters.problem ?? ''} onChange={event => update({ problem: event.target.value ? Number(event.target.value) : null })}>
          <option value="">全部题目</option>
          {problems.map(item => <option key={item.id} value={item.id}>#{item.id} {item.title}</option>)}
        </select>
      </label>
      <label>作业
        <select value={filters.assignment ?? ''} onChange={event => update({ assignment: event.target.value ? Number(event.target.value) : null })}>
          <option value="">全部作业</option>
          {assignments.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>
      <label>结论
        <select value={filters.verdict} onChange={event => update({ verdict: event.target.value })}>
          <option value="">全部结论</option>
          {VERDICT_OPTIONS.map(code => <option key={code} value={code}>{code}</option>)}
        </select>
      </label>
      {teacher && <label>学生用户名
        <input value={studentText} onChange={event => setStudentText(event.target.value)} placeholder="例如 student01" />
      </label>}
      {filtered && <button type="button" onClick={() => update(emptyHistory)}>清除筛选</button>}
    </form>

    {error && <p className="school-error" role="alert">{error}</p>}

    {loading && !rows.length
      ? <Skeleton rows={5} />
      : rows.length
        ? <div className="school-history">
            <div className="school-history-head">
              <span>题目</span><span>{teacher ? '学生' : '结论'}</span><span>{teacher ? '结论' : '提交时间'}</span>
              <span>{teacher ? '提交时间' : '作业'}</span>
            </div>
            {rows.map(item => {
              const value = outcome(item);
              const assignment = assignments.find(entry => entry.id === item.assignment);
              return <button
                className="school-history-row"
                key={item.id}
                onClick={() => navigate({ view: 'submission', id: item.id })}
                aria-current={selected?.id === item.id ? 'true' : undefined}
              >
                <span>{item.problem_title}</span>
                <span className={`school-status school-status-${value.tone}`}>{value.text}</span>
                <span>{teacher ? `学生 #${item.owner}` : dateTime(item.created_at)}</span>
                <span>{teacher ? dateTime(item.created_at) : assignment?.title ?? '自由练习'}</span>
              </button>;
            })}
          </div>
        : <p className="school-empty">
            {filtered ? '没有符合条件的提交记录。' : teacher ? '本班学生还没有提交记录。' : '还没有提交记录。到题库里选一道题开始吧。'}
          </p>}

    <div className="school-pager">
      <button onClick={() => update({ page: filters.page - 1 })} disabled={filters.page <= 1 || loading}>上一页</button>
      <span>第 {filters.page} 页</span>
      <button onClick={() => update({ page: filters.page + 1 })} disabled={!page?.next || loading}>下一页</button>
    </div>

    {selected && <SubmissionDetail
      submission={selected}
      assignment={assignments.find(entry => entry.id === selected.assignment)}
      onClose={() => setSelected(null)}
      onLoad={() => {
        if (!isLanguage(selected.language)) return;
        saveDraft(user.id, selected.problem, selected.code, selected.language);
        saveLanguage(user.id, selected.problem, selected.language);
        navigate({ view: 'problem', id: selected.problem, assignment: selected.assignment });
      }}
    />}
  </section>;
}

function SubmissionDetail({ submission, assignment, onClose, onLoad }: {
  submission: Submission;
  assignment: Assignment | undefined;
  onClose: () => void;
  onLoad: () => void;
}) {
  const value = outcome(submission);
  const summary = caseSummary(submission.report);
  return <article className="school-detail">
    <div className="school-detail-head">
      <h3>{submission.problem_title}</h3>
      <button onClick={onClose}>关闭</button>
    </div>
    <p className="school-meta">
      <span className={`school-status school-status-${value.tone}`}>{value.text}{value.code ? `（${value.code}）` : ''}</span>
      <span>{assignment?.title ?? '自由练习'}</span>
      <span>{languageLabel(submission.language)}</span>
      <span>{dateTime(submission.created_at)}</span>
      <span>提交编号 <code title={submission.id}>{submission.id.slice(0, 8)}</code></span>
      {submission.report && <span>题目版本 v{submission.report.problem_version}</span>}
      {summary && <span>通过 {summary.passed}/{summary.total}</span>}
    </p>
    {submission.status === 'failed' && <p className="school-error">这是服务故障，不是代码判定结果。</p>}
    {isRunning(submission.status) && <p className="school-help">这次提交仍在评测队列中，稍后刷新可看到结论。</p>}
    <pre className="school-code-view">{submission.code}</pre>
    <div className="school-detail-actions">
      <button onClick={onLoad} disabled={!isLanguage(submission.language)}>把这段代码载入编辑器</button>
      <span className="school-help">载入会覆盖当前浏览器里该题对应语言的草稿。</span>
    </div>
  </article>;
}
