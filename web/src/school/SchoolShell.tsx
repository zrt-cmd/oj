import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { Assignment, Classroom, Page, Problem, User } from './api';
import { api, onSessionExpired, session, signOut } from './api';
import Account from './Account';
import Assignments from './Assignments';
import Classrooms from './Classrooms';
import History from './History';
import LoginPage from './LoginPage';
import ProblemBank from './ProblemBank';
import ProgressPanel from './ProgressPanel';
import Publish from './Publish';
import TeacherResults from './TeacherResults';
import DetailPages from './DetailPages';
import { navigate, parseHash } from './router';
import type { Route } from './router';
import { emptyBank } from './router';
import './school.css';

// 这两个入口很重：App 带着整个 PaperLeet 学习界面，Workspace 带着 CodeMirror 与 KaTeX。
// 都改成按需加载，登录页和题库页就不用为它们下载几百 KB。
const App = lazy(() => import('../App'));
const Workspace = lazy(() => import('./Workspace'));

type NavItem = { view: Route['view']; label: string; teacherOnly?: boolean; studentOnly?: boolean };

const NAV: NavItem[] = [
  { view: 'bank', label: '题库' },
  { view: 'assignments', label: '作业' },
  { view: 'history', label: '提交记录' },
  { view: 'progress', label: '进度', studentOnly: true },
  { view: 'results', label: '成绩', teacherOnly: true },
  { view: 'classrooms', label: '班级' },
  { view: 'publish', label: '布置作业', teacherOnly: true },
];

export default function SchoolShell() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const isPortal = location.pathname.startsWith('/school');
  // 用户与地址栏 hash 一起决定页面；hash 是唯一的路由状态来源。
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));

  useEffect(() => {
    if (!isPortal) return;
    document.documentElement.dataset.theme = 'light';
    document.documentElement.style.colorScheme = 'light';
    document.title = '广州理工 OJ · 教学工作台';
  }, [isPortal]);

  useEffect(() => {
    let active = true;
    session()
      .then(value => { if (active) setUser(value.user); })
      .catch(failure => { if (active) setError((failure as Error).message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const sync = () => setRoute(parseHash(location.hash));
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  // 停用账号或会话超时后回到登录态，并清掉上一账号的页面数据。
  useEffect(() => onSessionExpired(() => {
    setUser(null);
    setError('登录已失效，请重新登录。');
  }), []);

  useEffect(() => {
    document.documentElement.dataset.schoolUser = user ? String(user.id) : 'guest';
  }, [user]);

  if (!isPortal) {
    return <>
      <aside className="school-library-note">
        论文学习题库：草稿保存在当前浏览器。课程作业与在线评测请进入<a href="/school/">教学工作台</a>。
      </aside>
      {!loading && <Suspense fallback={<main className="school-main"><p role="status">正在加载学习界面…</p></main>}>
        <App key={user?.id ?? 'guest'} />
      </Suspense>}
    </>;
  }

  if (loading) return <main className="school-main"><p role="status">正在连接服务…</p></main>;
  if (!user) return <>
    {error && <p className="login-global-error" role="alert">{error}</p>}
    <LoginPage onLogin={value => { setError(''); setUser(value); }} />
  </>;

  return <>
    <header className="school-nav">
      <a className="school-name" href="#/problems">广州理工 OJ<span>程序设计教学平台</span></a>
      <nav aria-label="主要导航">
        {NAV.filter(item => (item.teacherOnly ? user.role === 'teacher' : true) && (item.studentOnly ? user.role === 'student' : true))
          .map(item => <a
            key={item.view}
            href={item.view === 'bank' ? '#/problems' : `#/${item.view}`}
            aria-current={isActive(route, item.view) ? 'page' : undefined}
          >{item.label}</a>)}
        <a href="/" aria-label="打开原版 PaperLeet 论文题库">论文题库</a>
        <a href="#/account" aria-current={route.view === 'account' ? 'page' : undefined}>账号</a>
        {user.is_staff && <a href="/admin/">管理后台</a>}
      </nav>
      <div className="school-account">
        <span>{user.first_name || user.username} · {user.role === 'teacher' ? '教师' : '学生'}</span>
        <button onClick={() => void leave()}>退出</button>
      </div>
    </header>
    <main className="school-main">
      {error && <p className="school-global-error" role="alert">{error}</p>}
      <Dashboard key={user.id} route={route} user={user} />
    </main>
  </>;

  async function leave() {
    try {
      await signOut();
      setUser(null);
      delete document.documentElement.dataset.schoolUser;
      location.assign('/school/');
    } catch (failure) {
      setError((failure as Error).message);
    }
  }
}

function isActive(route: Route, view: Route['view']): boolean {
  if (view === 'bank') return route.view === 'bank' || route.view === 'problem';
  return route.view === view;
}

function Dashboard({ route, user }: { route: Route; user: User }) {
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    const [classes, work, bank] = await Promise.all([
      api<Page<Classroom>>('/api/v1/classrooms/'),
      api<Page<Assignment>>('/api/v1/assignments/'),
      api<Page<Problem>>('/api/v1/problems/'),
    ]);
    setClassrooms(classes.results);
    setAssignments(work.results);
    setProblems(bank.results);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    reload()
      .catch(failure => { if (active) setError((failure as Error).message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload]);

  // 进入工作台但没有 hash 时落到题库，避免空白页。
  useEffect(() => {
    if (!location.hash) navigate({ view: 'bank', filters: emptyBank });
  }, []);

  const teacher = user.role === 'teacher';

  return <>
    {error && <p className="school-error" role="alert">{error}</p>}
    {route.view === 'bank' && <ProblemBank filters={route.filters} />}
    {route.view === 'problem' && <Suspense fallback={<p role="status">正在加载做题页…</p>}>
      <Workspace problemId={route.id} assignmentId={route.assignment} user={user} />
    </Suspense>}
    {route.view === 'assignments' && <Assignments assignments={assignments} problems={problems} user={user} loading={loading} />}
    {(route.view === 'assignment' || route.view === 'classroom' || route.view === 'submission') && <DetailPages route={route} assignments={assignments} classrooms={classrooms} problems={problems} user={user} loading={loading} onReload={reload} />}
    {route.view === 'history' && <History user={user} filters={route.filters} problems={problems} assignments={assignments} />}
    {route.view === 'progress' && (teacher ? <NoAccess text="进度页面向学生展示个人通过情况。" /> : <ProgressPanel />)}
    {route.view === 'results' && (teacher
      ? <TeacherResults assignments={assignments} selected={route.assignment} />
      : <NoAccess text="成绩页只对本班教师开放。" />)}
    {route.view === 'classrooms' && <Classrooms user={user} classrooms={classrooms} onReload={reload} />}
    {route.view === 'publish' && (teacher
      ? <Publish user={user} classrooms={classrooms} problems={problems} onReload={reload} />
      : <NoAccess text="只有教师可以布置作业。" />)}
    {route.view === 'account' && <Account user={user} />}
  </>;
}

function NoAccess({ text }: { text: string }) {
  return <section className="school-section">
    <h1>没有访问权限</h1>
    <p className="school-help">{text}</p>
    <button onClick={() => navigate({ view: 'bank', filters: emptyBank })}>返回题库</button>
  </section>;
}
