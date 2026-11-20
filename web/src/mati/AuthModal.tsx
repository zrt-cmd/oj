import { useEffect, useRef, useState } from "react";

export type AuthTab = "login" | "register";

const FOCUSABLE = 'button, input, [href], select, textarea, [tabindex]:not([tabindex="-1"])';

/** 登录/注册模态。mock 阶段不伪造成功：提交只给显式不可用状态。 */
export default function AuthModal({ tab, onTab, onClose, onLogin }: {
  tab: AuthTab;
  onTab: (t: AuthTab) => void;
  onClose: () => void;
  onLogin?: (username: string, password: string) => Promise<void>;
}) {
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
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
    };
  }, [onClose]);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (tab === "login" && onLogin) {
      if (submitting) return;
      const data = new FormData(e.currentTarget);
      setSubmitting(true);
      setNotice("");
      try {
        await onLogin(String(data.get("username")).trim(), String(data.get("password")));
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

  return (
    <div className="mt-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mt-modal" ref={box} role="dialog" aria-modal="true" aria-label={tab === "login" ? "登录" : "注册"} style={{ position: "relative" }}>
        <button className="mt-close" aria-label="关闭" onClick={onClose}>×</button>
        <h2 id="mt-auth-title">{tab === "login" ? "登录知环" : "注册知环"}</h2>
        <div className="mt-tabs" role="tablist" aria-label="登录或注册">
          <button role="tab" id="mt-tab-login" aria-selected={tab === "login"} aria-controls="mt-auth-panel"
            className={tab === "login" ? "on" : ""} onClick={() => { onTab("login"); setNotice(""); }}>登录</button>
          <button role="tab" id="mt-tab-register" aria-selected={tab === "register"} aria-controls="mt-auth-panel"
            className={tab === "register" ? "on" : ""} onClick={() => { onTab("register"); setNotice(""); }}>注册</button>
        </div>
        <form id="mt-auth-panel" role="tabpanel" aria-labelledby={tab === "login" ? "mt-tab-login" : "mt-tab-register"} onSubmit={submit}>
          <div className="mt-field">
            <label htmlFor="mt-u">用户名</label>
            <input id="mt-u" name="username" ref={first} autoComplete="username" required={tab === "login" && !!onLogin} />
          </div>
          <div className="mt-field">
            <label htmlFor="mt-p">密码</label>
            <input id="mt-p" name="password" type="password" required={tab === "login" && !!onLogin} autoComplete={tab === "login" ? "current-password" : "new-password"} />
          </div>
          {tab === "register" && (
            <div className="mt-field">
              <label htmlFor="mt-sid">学号（选填，开放范围待定）</label>
              <input id="mt-sid" inputMode="numeric" />
            </div>
          )}
          <button className="mt-btn mt-btn-primary" type="submit" disabled={submitting}>{submitting ? "登录中…" : tab === "login" ? "登录" : "注册"}</button>
        </form>
        {notice && <div className="mt-notice" role="status">{notice}</div>}
        {tab === "login" && !notice && (
          <div className="mt-notice" style={{ color: "var(--mt-muted)", background: "var(--mt-bg)", borderColor: "var(--mt-blue-100)" }}>
            {onLogin
              ? "纯前端演示账号：student01 / teacher1 / admin，密码 demo1234。正式环境账号由教师或管理员发放。"
              : "账号由任课教师或管理员发放；忘记密码请联系教师重置。"}
          </div>
        )}
      </div>
    </div>
  );
}
