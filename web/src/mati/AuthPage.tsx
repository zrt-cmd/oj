import { useEffect, useRef, useState } from "react";
import "./auth.css";

export type AuthTab = "login" | "register";
export default function AuthPage({ tab, onLogin, onSwitch }: {
  tab: AuthTab;
  onLogin: (username: string, password: string) => Promise<void>;
  onSwitch: (t: AuthTab) => void;
}) {
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => { first.current?.focus(); }, [tab]);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setNotice("");
    try {
      await onLogin(username.trim(), password);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "登录失败，请稍后再试。");
    } finally {
      setSubmitting(false);
    }
  };


  return (
    <div className="mt-auth-page">
      <div className="mt-auth-card">
        <div className="mt-auth-inner">
          <div className="mt-auth-head">
            <h2>欢迎使用知环</h2>
            <button type="button" className="mt-auth-switch" onClick={() => { onSwitch(tab === "login" ? "register" : "login"); setNotice(""); }}>
              {tab === "login" ? "去注册" : "去登录"}
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
          <h3 className="mt-auth-mode">{tab === "login" ? "密码登录" : "注册账号"}</h3>
          {tab === "register" ? <p>请联系学校管理员开通账号。</p> : <form onSubmit={submit}>
            <label className="sr-only" htmlFor="mt-u">用户名</label>
            <input id="mt-u" ref={first} value={username} onChange={e => setUsername(e.target.value)}
              placeholder="用户名" autoComplete="username" required />
            <div className="mt-auth-pw">
              <label className="sr-only" htmlFor="mt-p">密码</label>
              <input id="mt-p" type={showPw ? "text" : "password"} value={password} onChange={e => setPassword(e.target.value)}
                placeholder="密码" autoComplete="current-password" required />
              <button type="button" className="mt-auth-eye" aria-label={showPw ? "隐藏密码" : "显示密码"} aria-pressed={showPw} onClick={() => setShowPw(v => !v)}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  {showPw
                    ? <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.6" /></>
                    : <><path d="M4 4l16 16" /><path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.9M6.1 6.7A16 16 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 4-.8" /></>}
                </svg>
              </button>
            </div>
            <button className="mt-btn mt-btn-solid mt-auth-submit" type="submit" disabled={submitting}>
              {submitting ? "登录中…" : "登录"}
            </button>
          </form>}
          <div className="mt-auth-help">
            <button type="button" onClick={() => setNotice("请联系任课教师或管理员重置密码。")}>忘记密码</button>
            <i aria-hidden="true" />
            <button type="button" onClick={() => setNotice("登录失败时，请核对学校账号或联系管理员。")}>遇到问题</button>
          </div>
          {notice && <div className="mt-notice" role="status">{notice}</div>}
        </div>
      </div>
      <p className="mt-auth-foot">请使用学校分配的账号登录。</p>
    </div>
  );
}
