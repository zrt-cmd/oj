import type { User } from './api';
import LoginForm from './LoginForm';

// 登录页：单栏、白底、方角，按学校统一身份认证页面的习惯排版。
// 不放宣传语、功能标签、状态点——这类页面只要求学生把账号密码填进去。
export default function LoginPage({ onLogin }: { onLogin: (user: User) => void }) {
  return <div className="login-page" data-login="plain">
    <header className="login-bar">
      <strong>广州理工学院</strong>
      <span>程序设计教学平台</span>
    </header>
    <main className="login-main">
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
