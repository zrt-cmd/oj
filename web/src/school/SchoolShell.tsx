import { useEffect, useState } from 'react';
import App from '../App';
import { api, session, signIn, signOut } from './api';
import type { Assignment, Classroom, Hint, Page, Problem, Submission, User } from './api';
import './school.css';

const statusText: Record<string, string> = { queued: '排队中', running: '处理中', succeeded: '已完成', failed: '服务失败', cancelled: '已取消' };

export default function SchoolShell() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const isPortal = location.pathname.startsWith('/school');
  useEffect(() => { if (isPortal) { document.documentElement.dataset.theme = 'light'; document.documentElement.style.colorScheme = 'light'; document.title = '广州理工 OJ · 教学工作台'; } }, [isPortal]);
  useEffect(() => {
    let active = true;
    session().then(value => { if (active) setUser(value.user); }).catch(error => { if (active) setError(String(error.message)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  // Original PaperLeet learning drafts are namespaced by account in school mode.
  document.documentElement.dataset.schoolUser = user ? String(user.id) : 'guest';
  async function leave() {
    try { await signOut(); setUser(null); location.assign('/school/'); }
    catch (error) { setError((error as Error).message); }
  }
  return <>
    <header className="school-nav">
      <a className="school-name" href="/school/">广州理工 OJ <span>教学与智能助教</span></a>
      <nav aria-label="主要导航"><a href="/school/" aria-current={isPortal ? 'page' : undefined}>教学工作台</a><a href="/">PaperLeet 学习题库</a>{user?.is_staff && <a href="/admin/">管理后台</a>}</nav>
      <div className="school-account">{loading ? <span>正在连接…</span> : user ? <><span>{user.username} · {user.role === 'teacher' ? '教师' : '学生'}</span><button onClick={() => void leave()}>退出</button></> : <a href="/school/">登录</a>}</div>
    </header>
    {error && <p className="school-global-error" role="alert">{error}</p>}
    {isPortal ? <main className="school-main">
      {loading ? <p role="status">正在加载工作台…</p> : !user ? <Login onLogin={setUser} /> : <Dashboard key={user.id} user={user} />}
    </main> : <><aside className="school-library-note">论文学习题库：草稿保存在当前浏览器。课程作业和在线评测请进入<a href="/school/">教学工作台</a>。论文算法题目前提供阅读和本地练习。</aside>{!loading && <App key={user?.id ?? 'guest'} />}</>}
  </>;
}

function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <section className="school-login">
    <div><p className="school-eyebrow">广州理工学院 · 程序设计教学</p><h1>把每一次练习，变成有反馈的学习。</h1><p>在这里查看班级作业、提交代码，追踪评测结果，并向 AI 助教请求分级提示。</p><div className="school-login-features"><span>班级与作业</span><span>服务端评测</span><span>启发式辅导</span></div></div>
    <form onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError('');
      try { const user = await signIn(username, password); setPassword(''); onLogin(user); }
      catch (error) { setError((error as Error).message); }
      finally { setBusy(false); }
    }}><h2>登录教学工作台</h2><label>用户名<input autoComplete="username" required value={username} onChange={e => setUsername(e.target.value)} /></label><label>密码<input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>{error && <p className="school-error" role="alert">{error}</p>}<button className="school-primary" disabled={busy}>{busy ? '正在登录…' : '登录'}</button><p className="school-help">请联系任课教师或管理员获取账号。</p></form>
  </section>;
}

function Dashboard({ user }: { user: User }) {
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [assignmentId, setAssignmentId] = useState<number | null>(null);
  const [problemId, setProblemId] = useState<number | null>(null);
  const [code, setCode] = useState('');
  const [current, setCurrent] = useState<Submission | null>(null);
  const [hint, setHint] = useState<Hint | null>(null);
  const [question, setQuestion] = useState('我应该从哪里开始排查？');
  const [level, setLevel] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [ready, setReady] = useState(false);
  const [className, setClassName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [assignmentTitle, setAssignmentTitle] = useState('');
  const [selectedClass, setSelectedClass] = useState('');
  const problem = problems.find(p => p.id === problemId);
  const assignment = assignments.find(a => a.id === assignmentId);
  const teacher = user.role === 'teacher';
  const active = current && ['queued', 'running'].includes(current.status);

  async function refresh() {
    const [classes, work, bank, history] = await Promise.all([
      api<Page<Classroom>>('/api/v1/classrooms/'), api<Page<Assignment>>('/api/v1/assignments/'),
      api<Page<Problem>>('/api/v1/problems/?page_size=50'), api<Page<Submission>>('/api/v1/submissions/'),
    ]);
    setClassrooms(classes.results); setAssignments(work.results); setProblems(bank.results); setSubmissions(history.results);
    setReady(true);
  }
  useEffect(() => { void refresh().catch(error => setError(error.message)); }, []);
  useEffect(() => {
    if (!current || !['queued', 'running'].includes(current.status)) return;
    let stopped = false;
    const timer = setInterval(() => {
      void api<Submission>(`/api/v1/submissions/${current.id}/`).then(value => {
        if (stopped) return;
        setCurrent(value); setSubmissions(previous => [value, ...previous.filter(row => row.id !== value.id)]);
      }).catch(error => { if (!stopped) { setError(error.message); clearInterval(timer); } });
    }, 1500);
    return () => { stopped = true; clearInterval(timer); };
  }, [current?.id, current?.status]);
  useEffect(() => {
    if (!hint || !['queued', 'running'].includes(hint.status)) return;
    let stopped = false;
    const timer = setInterval(() => { void api<Hint>(`/api/v1/hints/${hint.id}/`).then(value => { if (!stopped) setHint(value); }).catch(error => { if (!stopped) { setError(error.message); clearInterval(timer); } }); }, 1800);
    return () => { stopped = true; clearInterval(timer); };
  }, [hint?.id, hint?.status]);

  function choose(id: number, work: number | null = null) {
    const value = problems.find(p => p.id === id);
    setProblemId(id); setAssignmentId(work); setCurrent(null); setHint(null); setError('');
    try { setCode(localStorage.getItem(`gzist.draft.${user.id}.${id}`) ?? value?.starter ?? ''); }
    catch { setCode(value?.starter ?? ''); }
  }
  async function action(operation: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await operation(); } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <>
    <div className="school-heading"><div><p className="school-eyebrow">{teacher ? '教师工作台' : '学生工作台'}</p><h1>{user.first_name || user.username}，开始今天的教学与练习</h1></div><button onClick={() => void action(refresh)} disabled={busy}>刷新数据</button></div>
    {error && <p className="school-error" role="alert">{error}</p>}{notice && <p className="school-notice" role="status">{notice}</p>}
    <div className="school-overview"><div><strong>{classrooms.length}</strong><span>我的班级</span></div><div><strong>{assignments.length}</strong><span>可见作业</span></div><div><strong>{submissions.length}</strong><span>最近提交</span></div></div>
    <section className="school-section"><h2>班级与作业</h2><div className="school-columns"><div>
      {classrooms.map(item => <p className="school-list-row" key={item.id}><span>{item.name} <small>{item.student_count} 人</small></span>{item.join_code && <code>班级码：{item.join_code}</code>}</p>)}
      {ready && !classrooms.length && <p>暂未加入班级。</p>}
      {teacher ? <form className="school-inline-form" onSubmit={event => { event.preventDefault(); void action(async () => { await api('/api/v1/classrooms/', { method: 'POST', body: JSON.stringify({ name: className }) }); setClassName(''); await refresh(); }); }}><input aria-label="新班级名称" placeholder="新班级名称" required value={className} onChange={e => setClassName(e.target.value)} /><button disabled={busy}>创建班级</button></form> : <form className="school-inline-form" onSubmit={event => { event.preventDefault(); void action(async () => { await api('/api/v1/classrooms/join/', { method: 'POST', body: JSON.stringify({ join_code: joinCode }) }); setJoinCode(''); await refresh(); }); }}><input aria-label="班级码" placeholder="输入老师提供的班级码" required value={joinCode} onChange={e => setJoinCode(e.target.value)} /><button disabled={busy}>加入班级</button></form>}
    </div><div>{assignments.map(item => <article className="school-assignment" key={item.id}><h3>{item.title}</h3><p>{item.classroom_name}{item.due_at ? ` · 截止 ${new Date(item.due_at).toLocaleString('zh-CN')}` : ''}</p><div className="school-problem-links">{item.problems.map(id => <button key={id} onClick={() => choose(id, item.id)}>{problems.find(p => p.id === id)?.title || `题目 ${id}`}</button>)}</div></article>)}{ready && !assignments.length && <p>暂时没有作业。</p>}</div></div></section>
    <section className="school-section"><h2>在线练习</h2><div className="school-inline-form"><select aria-label="选择在线题目" value={problemId ?? ''} onChange={e => choose(Number(e.target.value))}><option value="" disabled>选择一道支持在线评测的题</option>{problems.filter(p => p.online_judge_available).map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</select><a href="/">浏览 PaperLeet 论文练习 →</a></div>
      {problem && <div className="school-workspace"><div><h3>{problem.title}</h3>{assignment && <p className="school-help">当前作业：{assignment.title}</p>}<pre className="school-statement">{problem.statement}</pre>{!problem.online_judge_available && <p className="school-notice">该论文练习暂未接入可信在线评测，请使用原版本地练习模式。</p>}</div><div><label htmlFor="school-code">Python 代码</label><textarea id="school-code" spellCheck={false} className="school-code" value={code} onChange={e => { setCode(e.target.value); try { localStorage.setItem(`gzist.draft.${user.id}.${problem.id}`, e.target.value); } catch { setError('浏览器未能保存草稿，请及时复制代码。'); } }} /><div className="school-submit-row"><button className="school-primary" disabled={busy || !!active || !problem.online_judge_available} onClick={() => void action(async () => { const value = await api<Submission>('/api/v1/submissions/', { method: 'POST', body: JSON.stringify({ id: crypto.randomUUID(), problem: problem.id, assignment: assignmentId, code, language: 'python' }) }); setCurrent(value); setHint(null); setSubmissions(previous => [value, ...previous]); })}>{active ? '评测处理中…' : '提交到服务端评测'}</button><span className="school-help">代码快照与结果保存在服务端</span></div></div></div>}
      {current && <div className="school-result" aria-live="polite"><h3>评测结果：{current.verdict || statusText[current.status]}</h3><p>提交编号：<code>{current.id}</code></p>{current.error && <p className="school-error">{current.error}</p>}{current.report && <ul>{current.report.tests.map(test => <li key={test.id}>{test.id}：{test.passed ? '通过' : test.message || '未通过'}</li>)}</ul>}</div>}
    </section>
    {current && current.owner === user.id && <section className="school-section"><h2>AI 助教</h2><p className="school-help">助教按级别给提示。模型未配置时会明确显示失败，不生成演示答案。</p><div className="school-inline-form"><input aria-label="向助教提问" value={question} onChange={e => setQuestion(e.target.value)} maxLength={2000} /><select aria-label="提示级别" value={level} onChange={e => setLevel(Number(e.target.value))}><option value={1}>一级：知识点提示</option><option value={2}>二级：排查思路</option><option value={3}>三级：局部定位</option></select><button disabled={busy || !!(hint && ['queued', 'running'].includes(hint.status))} onClick={() => void action(async () => { setHint(await api<Hint>('/api/v1/hints/', { method: 'POST', body: JSON.stringify({ submission: current.id, question, level }) })); })}>请求提示</button></div>{hint && <div aria-live="polite"><p>{statusText[hint.status]}</p>{hint.error && <p className="school-error">{hint.error}</p>}{hint.answer && <p className="school-statement">{hint.answer}</p>}</div>}</section>}
    {teacher && <section className="school-section"><h2>发布作业</h2><p className="school-help">先选择上方的在线题目，再填写作业名称与班级。请确认所选题目和班级无误后发布。</p><form className="school-inline-form" onSubmit={event => { event.preventDefault(); void action(async () => { if (!problemId) throw Error('请先选择一道在线题目。'); await api('/api/v1/assignments/', { method: 'POST', body: JSON.stringify({ title: assignmentTitle, classroom: Number(selectedClass), problems: [problemId], published: true }) }); setAssignmentTitle(''); setNotice('作业已发布。'); await refresh(); }); }}><input aria-label="作业名称" required placeholder="作业名称" value={assignmentTitle} onChange={e => setAssignmentTitle(e.target.value)} /><select aria-label="作业所属班级" required value={selectedClass} onChange={e => setSelectedClass(e.target.value)}><option value="" disabled>选择班级</option>{classrooms.filter(c => c.teacher === user.id || user.is_staff).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button disabled={busy}>发布作业</button></form></section>}
    <section className="school-section"><h2>{teacher ? '可查看的提交' : '我的提交记录'}</h2><p className="school-help">这里显示你有权限查看的最近 50 条提交记录。</p><div className="school-history">{submissions.map(item => <button className="school-history-row" key={item.id} onClick={() => { choose(item.problem, item.assignment); setCurrent(item); setCode(item.code); }}><span>{item.problem_title}</span><span>{item.verdict || statusText[item.status]}</span><time>{new Date(item.created_at).toLocaleString('zh-CN')}</time></button>)}{ready && !submissions.length && <p>尚无提交记录。</p>}</div></section>
  </>;
}
