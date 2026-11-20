import { useCallback, useEffect, useRef, useState } from "react";
import Home from "./Home";
import AuthModal, { type AuthTab } from "./AuthModal";
import "./mati.css";

/** 码梯外壳：公开层优先，登录/注册入口在顶栏右上。应用层后续步骤接入。 */
export default function MatiShell() {
  const [auth, setAuth] = useState<AuthTab | null>(null);
  // inert 会立刻 blur 背景焦点，故在点击时记录 opener，关闭后归还
  const opener = useRef<HTMLElement | null>(null);
  const openAuth = useCallback((t: AuthTab) => {
    opener.current = document.activeElement as HTMLElement | null;
    setAuth(t);
  }, []);
  const closeAuth = useCallback(() => {
    setAuth(null);
    const back = opener.current;
    requestAnimationFrame(() => back?.focus?.());
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = "light";
    document.documentElement.style.colorScheme = "light";
    document.title = "码梯 · 广州理工编程教学平台";
  }, []);

  return (
    <div className="mati">
      {/* 模态打开时背景 inert：焦点与读屏都不漏出去 */}
      <div inert={auth !== null}>
        <nav className="mt-nav">
          <a
            className="mt-brand" href="#/" aria-label="码梯首页"
            onClick={() => window.scrollTo({ top: 0 })}
          >
            <svg width="26" height="26" viewBox="0 0 52 52" fill="none" aria-hidden="true">
              <rect x="4" y="4" width="44" height="44" rx="10" stroke="currentColor" strokeWidth="3" />
              <path d="M16 36V16M36 36V16M16 22h20M16 30h20" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </svg>
            码梯 <small>广州理工</small>
          </a>
          <div className="links">
            <a href="#preview">题库</a>
            <a href="#papers">论文学习</a>
            <a href="#about">平台介绍</a>
          </div>
          <div className="auth">
            <button className="mt-btn mt-btn-ghost" onClick={() => openAuth("login")}>登录</button>
            <button className="mt-btn mt-btn-primary" onClick={() => openAuth("register")}>注册</button>
          </div>
        </nav>
        <Home onAuth={openAuth} />
      </div>
      {auth && <AuthModal tab={auth} onTab={setAuth} onClose={closeAuth} />}
    </div>
  );
}
