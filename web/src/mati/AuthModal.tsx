import { useEffect, useRef, useState } from "react";
import { DEMO_PASSWORD } from "./mockApi";
import "./auth.css";

export type AuthTab = "login" | "register";

const FOCUSABLE = 'button, input, [href], select, textarea, [tabindex]:not([tabindex="-1"])';
const DEMO_ACCOUNTS = ["student01", "teacher1", "admin"];

/** 登录/注册模态：华为式黑白主体，提交键用品牌蓝；mock 阶段不伪造成功。 */
export default function AuthModal({ tab, onTab, onClose, onLogin }: {
  tab: AuthTab;
  onTab: (t: AuthTab) => void;
  onClose: () => void;
  onLogin?: (username: string, password: string) => Promise<void>;
}) {
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    first.current?.focus();
    // 背景滚动锁：body fixed 位移法（overflow hidden/clip 都挡不住程序化 scrollTo）
    const y = window.scrollY;
    const prev = { pos: document.body.style.position, top: document.body.style.top, w: document.body.style.width };
    document.body.style.position = "fixed";
    document.body.style.top = `-${y}px`;
    document.body.style.width = "100%";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { onClose(); return; }
      if (e.key !== "Tab" || !box.current) return;
      // 焦点圈：Tab/Shift+Tab 在模态内循环，不漏到背景
      const items = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter((el) => !el.hasAttribute("disabled"));
      if (!items.length) return;
      const head = items[0], tail = items[items.length - 1];
      if (e.shiftKey && document.activeElement === head) { e.preventDefault(); tail.focus(); }
      else if (!e.shiftKey && document.activeElement === tail) { e.preventDefault(); head.focus(); }
    };
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("keydown", onKey);
      document.body.style.position = prev.pos;
      document.body.style.top = prev.top;
      document.body.style.width = prev.w;
      window.scrollTo(0, y);
      requestAnimationFrame(() => opener?.focus?.());
    };
  }, [onClose]);

  const switchTab = (t: AuthTab) => { onTab(t); setNotice(""); };

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (tab === "login" && onLogin) {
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
      return;
    }
    setNotice(tab === "login"
      ? "演示环境未连接后端，登录暂不可用；正式环境开放后在此登录。"
      : "注册开放范围待学校确认；当前为演示界面，不创建账号。");
  };

  const fillDemo = (u: string) => {
    setUsername(u);
    setPassword(DEMO_PASSWORD);
    setNotice(`已填入演示账号 ${u}，点登录即可进入。`);
  };

  return (
    <div className="mt-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mt-modal mt-auth" ref={box} role="dialog" aria-modal="true" aria-label={tab === "login" ? "登录" : "注册"} style={{ position: "relative" }}>
        <button className="mt-close" aria-label="关闭" onClick={onClose}>×</button>
        <div className="mt-auth-head">
          <h2>欢迎使用知环</h2>
          <button type="button" className="mt-auth-switch" onClick={() => switchTab(tab === "login" ? "register" : "login")}>
            {tab === "login" ? "去注册" : "去登录"}
          </button>
        </div>
        <h3 className="mt-auth-mode">{tab === "login" ? "密码登录" : "注册账号"}</h3>
        <form onSubmit={submit}>
          <label className="sr-only" htmlFor="mt-u">用户名</label>
          <input id="mt-u" ref={first} value={username} onChange={e => setUsername(e.target.value)}
            placeholder="用户名" autoComplete="username" required={tab === "login" && !!onLogin} />
          <div className="mt-auth-pw">
            <label className="sr-only" htmlFor="mt-p">密码</label>
            <input id="mt-p" type={showPw ? "text" : "password"} value={password} onChange={e => setPassword(e.target.value)}
              placeholder="密码" autoComplete={tab === "login" ? "current-password" : "new-password"} required={tab === "login" && !!onLogin} />
            <button type="button" className="mt-auth-eye" aria-label={showPw ? "隐藏密码" : "显示密码"} aria-pressed={showPw} onClick={() => setShowPw(v => !v)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                {showPw
                  ? <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.6" /></>
                  : <><path d="M4 4l16 16" /><path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.9M6.1 6.7A16 16 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 4-.8" /></>}
              </svg>
            </button>
          </div>
          {tab === "register" && (
            <>
              <label className="sr-only" htmlFor="mt-sid">学号（选填）</label>
              <input id="mt-sid" inputMode="numeric" placeholder="学号（选填，开放范围待定）" />
            </>
          )}
          <button className="mt-btn mt-btn-solid mt-auth-submit" type="submit" disabled={submitting}>
            {submitting ? "登录中…" : tab === "login" ? "登录" : "注册"}
          </button>
        </form>
        <div className="mt-auth-help">
          <button type="button" onClick={() => setNotice("演示环境密码统一为 demo1234；正式环境忘记密码请联系任课教师或管理员重置。")}>忘记密码</button>
          <i aria-hidden="true" />
          <button type="button" onClick={() => setNotice("当前为纯前端演示：数据与判题均为 mock，不连接真实服务。")}>遇到问题</button>
        </div>
        {notice && <div className="mt-notice" role="status">{notice}</div>}
        <div className="mt-auth-divider" aria-hidden="true" />
        <div className="mt-auth-accounts">
          <span>演示账号</span>
          {DEMO_ACCOUNTS.map((u, i) => (
            <span key={u} style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
              {i > 0 && <i aria-hidden="true" />}
              <button type="button" onClick={() => fillDemo(u)}>{u}</button>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
