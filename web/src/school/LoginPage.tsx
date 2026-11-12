import type { User } from './api';
import LoginForm from './LoginForm';

// 登录页：一块带校徽色边框的面板，上半部分是校徽与校名，下半部分是登录表单。
export default function LoginPage({ onLogin }: { onLogin: (user: User) => void }) {
  return <div className="login-page" data-login="plain">
    <main className="login-main">
      <div className="login-panel">
        <div className="login-brand">
          <picture>
            <source srcSet="/school-logo.webp" type="image/webp" />
            <img
              className="login-logo"
              src="/school-logo.png"
              alt="广州理工学院校徽"
              width={132}
              height={132}
              decoding="async"
            />
          </picture>
          <strong>广州理工学院</strong>
          <span>程序设计教学平台</span>
        </div>
        <div className="login-box">
          <h1>用户登录</h1>
          <LoginForm onLogin={onLogin} />
        </div>
      </div>
    </main>
    <footer className="login-foot">
      © 2026 广州理工学院 · 程序设计教学平台　建议使用 Chrome 或 Edge 最新版本
    </footer>
  </div>;
}
