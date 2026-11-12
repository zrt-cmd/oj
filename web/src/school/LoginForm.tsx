import { useState } from 'react';
import type { User } from './api';
import { signIn } from './api';

// 登录表单本身：两套视觉方案共用，只由外层决定布局。
// 注意：登录接口有 10 次/分钟限流，这里不做任何自动重试。
export default function LoginForm({ onLogin, variant }: { onLogin: (user: User) => void; variant: 'a' | 'b' }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const user = await signIn(username, password);
      setPassword('');
      // 成功后会立刻切到工作台，这里不再复位 busy，避免按钮闪回可点状态。
      onLogin(user);
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
    }
  }

  return <form className={`login-form login-form-${variant}`} onSubmit={submit} noValidate>
    <label className="login-field">
      <span>用户名</span>
      <input
        autoFocus
        autoComplete="username"
        inputMode="text"
        required
        value={username}
        onChange={event => setUsername(event.target.value)}
      />
    </label>

    <label className="login-field">
      <span>密码</span>
      <span className="login-password">
        <input
          type={visible ? 'text' : 'password'}
          autoComplete="current-password"
          required
          value={password}
          onChange={event => setPassword(event.target.value)}
        />
        <button
          type="button"
          className="login-eye"
          aria-label={visible ? '隐藏密码' : '显示密码'}
          aria-pressed={visible}
          onClick={() => setVisible(value => !value)}
        >{visible ? '隐藏' : '显示'}</button>
      </span>
    </label>

    {/* 固定高度：报错时按钮不会往下跳。 */}
    <p className={error ? 'login-error' : 'login-error login-error-empty'} role={error ? 'alert' : undefined}>
      {error || '\u00a0'}
    </p>

    <button className="login-submit" type="submit" disabled={busy || !username || !password}>
      {busy ? '正在登录…' : '登录'}
    </button>

    <p className="login-help">账号由任课教师或管理员发放；忘记密码请联系他们重置，没有公开注册入口。</p>
    {import.meta.env.DEV && <p className="login-demo">演示账号 student / teacher，密码见仓库外的 .env</p>}
  </form>;
}
