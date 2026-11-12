import type { User } from './api';
import LoginForm from './LoginForm';

// 登录页：校徽居中放在表单上方，下面是校名、平台名和登录框。
export default function LoginPage({ onLogin }: { onLogin: (user: User) => void }) {
  return <div className="login-page" data-login="plain">
    <main className="login-main">
      <div className="login-brand">
        <img
          className="login-logo"
          src="/school-logo.jpg"
          alt="广州理工学院校徽"
          width={128}
          height={125}
          decoding="async"
        />
        <strong>广州理工学院</strong>
        <span>程序设计教学平台</span>
      </div>

      <div className="login-box">
        <h1>用户登录</h1>
        <LoginForm onLogin={onLogin} />
      </div>
    </main>
    <footer className="login-foot">
      © 2026 广州理工学院 · 程序设计教学平台　建议使用 Chrome 或 Edge 最新版本
    </footer>
  </div>;
}
