import type { User } from './api';
import LoginForm from './LoginForm';

// 登录页：左侧校徽 + 校名，右侧登录框。
// 左栏只放学校标识，不放宣传语；右栏只放表单和一句账号说明。
export default function LoginPage({ onLogin }: { onLogin: (user: User) => void }) {
  return <div className="login-page" data-login="plain">
    <div className="login-split">
      <aside className="login-brand-col">
        <img
          className="login-logo"
          src="/school-logo.jpg"
          alt="广州理工学院校徽"
          width={200}
          height={195}
          decoding="async"
        />
        <strong>广州理工学院</strong>
        <span>程序设计教学平台</span>
      </aside>
      <main className="login-form-col">
        <div className="login-box">
          <h1>用户登录</h1>
          <LoginForm onLogin={onLogin} />
        </div>
      </main>
    </div>
    <footer className="login-foot">
      © 2026 广州理工学院 · 程序设计教学平台　建议使用 Chrome 或 Edge 最新版本
    </footer>
  </div>;
}
