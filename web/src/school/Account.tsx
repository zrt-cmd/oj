import { useState } from 'react';
import type { User } from './api';
import { changePassword } from './api';

// 账号页：只做本人改密与管理信息展示；角色只能由管理员调整。
export default function Account({ user }: { user: User }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function submit() {
    setError('');
    setNotice('');
    if (next !== confirm) { setError('两次输入的新密码不一致。'); return; }
    setBusy(true);
    try {
      await changePassword(current, next);
      setCurrent(''); setNext(''); setConfirm('');
      setNotice('密码已更新，当前会话保持登录。');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="school-section">
    <div className="school-heading">
      <div>
        <p className="school-eyebrow">账号</p>
        <h1>{user.first_name || user.username}</h1>
      </div>
    </div>
    <p className="school-meta">
      <span>用户名 {user.username}</span>
      <span>{user.role === 'teacher' ? '教师' : '学生'}</span>
      {user.is_staff && <span>管理员</span>}
    </p>

    {error && <p className="school-error" role="alert">{error}</p>}
    {notice && <p className="school-notice" role="status">{notice}</p>}

    <form className="school-publish" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <h2>修改密码</h2>
      <label>当前密码<input type="password" autoComplete="current-password" required value={current} onChange={event => setCurrent(event.target.value)} /></label>
      <label>新密码<input type="password" autoComplete="new-password" required value={next} onChange={event => setNext(event.target.value)} /></label>
      <label>确认新密码<input type="password" autoComplete="new-password" required value={confirm} onChange={event => setConfirm(event.target.value)} /></label>
      <div className="school-submit-row">
        <button className="school-primary" disabled={busy || !current || !next}>{busy ? '正在保存…' : '保存新密码'}</button>
        <span className="school-help">新密码需通过系统的强度校验；忘记密码请联系管理员重置。</span>
      </div>
    </form>
  </section>;
}
