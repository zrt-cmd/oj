import type { User } from './api';
import LoginForm from './LoginForm';

const MARK = <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true" focusable="false">
  <rect x="1.5" y="1.5" width="29" height="29" rx="8" fill="none" stroke="currentColor" strokeWidth="2" />
  <path d="M12 11l-4 5 4 5M20 11l4 5-4 5" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" />
</svg>;

// 登录页两套视觉方案，用 ?login=a / ?login=b 预览；默认仍是原来的整页布局。
// 两套都不做业务逻辑，只决定外壳；表单在 LoginForm 里。
export default function LoginPreview({ variant, onLogin }: { variant: 'a' | 'b'; onLogin: (user: User) => void }) {
  if (variant === 'a') return <div className="login-a" data-login="a">
    <aside className="login-a-brand">
      <div className="login-brand">
        <span className="login-mark">{MARK}</span>
        <span>
          <strong>广州理工学院</strong>
          <em>程序设计教学平台</em>
        </span>
      </div>
      <div className="login-a-copy">
        <h2>做题、运行、提交<br />结果都留在这里</h2>
        <p>课堂练习与作业在同一处完成，提交后由服务端逐例评测。</p>
        <ul className="login-a-tags">
          <li>真实判题</li>
          <li>班级作业</li>
          <li>进度可查</li>
        </ul>
      </div>
      <p className="login-a-foot">广州理工 OJ · v0.1.0</p>
    </aside>
    <section className="login-a-form">
      <div className="login-card">
        <h1>登录</h1>
        <p className="login-sub">使用任课教师或管理员发放的账号</p>
        <LoginForm variant="a" onLogin={onLogin} />
      </div>
    </section>
  </div>;

  return <div className="login-b" data-login="b">
    <header className="login-b-bar">
      <span className="login-mark small">{MARK}</span>
      <strong>广州理工 OJ</strong>
      <span className="login-b-note">程序设计教学平台</span>
    </header>
    <main className="login-b-main">
      <div className="login-card">
        <h1>登录教学工作台</h1>
        <p className="login-sub">账号由任课教师或管理员发放</p>
        <LoginForm variant="b" onLogin={onLogin} />
      </div>
    </main>
    <footer className="login-b-foot">广州理工学院 · 程序设计教学平台 · v0.1.0</footer>
  </div>;
}
