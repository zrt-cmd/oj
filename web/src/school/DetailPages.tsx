import { useEffect, useState } from 'react';
import type { Assignment, Classroom, Problem, Submission, User } from './api';
import { api } from './api';
import { dateTime, dueState } from './format';
import { emptyHistory, navigate } from './router';
import type { Route } from './router';
import { caseSummary, outcome } from './status';
import useAssignmentCompletions from './useAssignmentCompletions';
import AssignmentOverview from './AssignmentOverview';
import ClassroomMembers from './ClassroomMembers';

type Props = { route: Extract<Route, { view: 'assignment' | 'classroom' | 'submission' }>; assignments: Assignment[]; classrooms: Classroom[]; problems: Problem[]; user: User; loading: boolean; onReload: () => Promise<void> };

export default function DetailPages({ route, assignments, classrooms, problems, user, loading, onReload }: Props) {
  const selectedAssignment = route.view === 'assignment' ? assignments.filter(value => value.id === route.id) : [];
  const { completed, error: completionError } = useAssignmentCompletions(selectedAssignment, user);
  if (route.view === 'assignment') {
    const item = assignments.find(value => value.id === route.id);
    if (!item) return loading ? <section className="school-section"><p role="status">正在加载作业…</p></section> : <Missing title="作业不存在或当前账号无权查看。" back="assignments" />;
    const due = dueState(item.due_at);
    return <section className="school-section">
      <p><button onClick={() => navigate({ view: 'assignments' })}>返回作业列表</button></p>
      <div className="school-heading"><div><p className="school-eyebrow">{item.classroom_name}</p><h1>{item.title}</h1></div><span className={due.overdue ? 'school-status school-status-warn' : 'school-help'}>{due.text}</span></div>
      {item.description && <p className="school-assignment-desc">{item.description}</p>}
      <p className="school-help">{item.problem_count} 道题 · {item.due_at ? `截止 ${dateTime(item.due_at)}` : '无截止时间'}</p>
      {completionError && <p className="school-error" role="alert">完成状态读取失败：{completionError}</p>}
      <div className="school-assignments">{item.problems.map(id => { const p = problems.find(value => value.id === id); return <article className="school-assignment" key={id}><h2>#{id} {p?.title ?? '题目'} {user.role === 'student' && completed.has(`${item.id}:${id}`) && <span className="school-completed">已完成</span>}</h2><button onClick={() => navigate({ view: 'problem', id, assignment: item.id })}>打开题目</button></article>; })}</div>
      <div className="school-detail-actions">{user.role === 'teacher' && <button onClick={() => navigate({ view: 'results', assignment: item.id })}>查看成绩</button>}<button onClick={() => navigate({ view: 'history', filters: { ...emptyHistory, assignment: item.id } })}>查看提交记录</button></div>
      {user.role === 'teacher' && <AssignmentOverview assignmentId={item.id} />}
    </section>;
  }
  if (route.view === 'classroom') {
    const item = classrooms.find(value => value.id === route.id);
    if (!item) return loading ? <section className="school-section"><p role="status">正在加载班级…</p></section> : <Missing title="班级不存在或当前账号无权查看。" back="classrooms" />;
    const work = assignments.filter(value => value.classroom === item.id);
    return <section className="school-section"><p><button onClick={() => navigate({ view: 'classrooms' })}>返回班级列表</button></p><div className="school-heading"><div><p className="school-eyebrow">班级详情</p><h1>{item.name}</h1></div><span className="school-help">{item.student_count} 名学生</span></div>{user.role === 'teacher' && item.join_code && <p className="school-meta"><span>班级码</span><code>{item.join_code}</code></p>}{user.role === 'teacher' && <ClassroomMembers classroomId={item.id} onReload={onReload} />}<h2>班级作业</h2>{work.length ? <div className="school-assignments">{work.map(a => <article className="school-assignment" key={a.id}><h2><button className="school-link-button" onClick={() => navigate({ view: 'assignment', id: a.id })}>{a.title}</button></h2><p className="school-help">{a.problem_count} 道题 · {dueState(a.due_at).text}</p></article>)}</div> : <p className="school-empty">这个班级还没有可见作业。</p>}</section>;
  }
  return <SubmissionPage id={route.id} assignments={assignments} user={user} />;
}

function SubmissionPage({ id, assignments, user }: { id: string; assignments: Assignment[]; user: User }) {
  const [item, setItem] = useState<Submission | null>(null); const [error, setError] = useState('');
  useEffect(() => { let active = true; api<Submission>(`/api/v1/submissions/${encodeURIComponent(id)}/`).then(v => { if (active) setItem(v); }).catch(e => { if (active) setError((e as Error).message); }); return () => { active = false; }; }, [id]);
  if (error) return <Missing title={error} back="history" />;
  if (!item) return <section className="school-section"><p role="status">正在加载提交记录…</p></section>;
  const result = outcome(item); const summary = caseSummary(item.report);
  return <section className="school-section"><p><button onClick={() => navigate({ view: 'history', filters: emptyHistory })}>返回提交记录</button></p><div className="school-heading"><div><p className="school-eyebrow">提交详情 · {item.problem_title}</p><h1 className={`school-status school-status-${result.tone}`}>{result.text}{result.code ? `（${result.code}）` : ''}</h1></div></div><p className="school-meta"><span>{assignments.find(a => a.id === item.assignment)?.title ?? '自由练习'}</span><span>{dateTime(item.created_at)}</span><span>{user.role === 'teacher' ? `学生 #${item.owner}` : ''}</span><span>编号 <code>{item.id}</code></span><span>通过 {summary ? `${summary.passed}/${summary.total}` : '暂无报告'}</span></p>{item.status === 'failed' && <p className="school-error">这是服务故障，不是代码判定结果。</p>}<pre className="school-code-view">{item.code}</pre></section>;
}

function Missing({ title, back }: { title: string; back: 'assignments' | 'classrooms' | 'history' }) { return <section className="school-section"><p className="school-error" role="alert">{title}</p><button onClick={() => navigate(back === 'history' ? { view: 'history', filters: emptyHistory } : { view: back })}>返回</button></section>; }
