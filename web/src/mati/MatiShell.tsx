import { useCallback, useEffect, useRef, useState } from "react";
import Home from "./Home";
import CampusSpace from "./CampusSpace";
import CloudSpace, { type Attachment } from "./CloudSpace";
import GlobalAssistant from "./GlobalAssistant";
import AuthPage, { type AuthTab } from "./AuthPage";
import { getSession, signIn, signOut, type DemoUser } from "./mockApi";
import "./mati.css";

/** 知环外壳：纯前端演示阶段，会话走 mockApi 且全站一致；接真后端时换数据层。 */
export default function MatiShell() {
  const [route, setRoute] = useState(() => window.location.hash);
  const isCampus = route.startsWith("#/campus");
  const isCode = route === "#/code";
  const isAuth = route.startsWith("#/login") || route.startsWith("#/register");
  const authTab: AuthTab = route.startsWith("#/register") ? "register" : "login";
  const returnTo = useRef("#/");
  const [user, setUser] = useState<DemoUser | null>(() => getSession());
  const [accountNotice, setAccountNotice] = useState("");
  const [assistantSession, setAssistantSession] = useState(0);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [userMenu, setUserMenu] = useState(false);
  const userBox = useRef<HTMLDivElement>(null);

  // 用户菜单：外点/Esc 关闭，关闭后焦点归还芯片
  useEffect(() => {
    if (!userMenu) return;
    const onDown = (e: MouseEvent) => { if (!userBox.current?.contains(e.target as Node)) setUserMenu(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setUserMenu(false); userBox.current?.querySelector<HTMLButtonElement>(".mt-user-chip")?.focus(); } };
    // 点进 iframe 时 mousedown 不跨文档，靠父窗口 blur 兜底关闭
    const onBlur = () => setUserMenu(false);
    addEventListener("mousedown", onDown);
    addEventListener("keydown", onKey);
    addEventListener("blur", onBlur);
    return () => { removeEventListener("mousedown", onDown); removeEventListener("keydown", onKey); removeEventListener("blur", onBlur); };
  }, [userMenu]);

  useEffect(() => {
    const onHash = () => {
      setRoute(window.location.hash);
      if (window.location.hash !== "#/code") setAttachment(null);
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  // 空间页回首页时顶端对齐；首页内锚点在挂载后补滚动
  useEffect(() => {
    if (isCampus || isCode || route === "#/") { window.scrollTo({ top: 0 }); return; }
    const id = route.startsWith("#/") ? "" : route.slice(1);
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
  }, [route, isCampus, isCode]);

  // 登录/注册为独立路由页（华为式）；记录来源路由，登录成功后回到原处
  const openAuth = useCallback((t: AuthTab) => {
    if (!route.startsWith("#/login") && !route.startsWith("#/register")) returnTo.current = route || "#/";
    window.location.hash = t === "login" ? "#/login" : "#/register";
  }, [route]);

  const doLogin = useCallback(async (username: string, password: string) => {
    const u = await signIn(username, password);
    setUser(u);
    setAccountNotice("");
    window.location.hash = returnTo.current || "#/";
  }, []);

  const doLogout = useCallback(async () => {
    try {
      await signOut();
      setUser(null);
      setAttachment(null);
      setAssistantOpen(false);
      setAssistantSession((v) => v + 1);
      setAccountNotice("");
    } catch {
      setAccountNotice("退出失败，请重试。");
    }
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = "light";
    document.documentElement.style.colorScheme = "light";
    document.title = "知环 · 广州理工编程教学平台";
    document.querySelector('meta[name="application-name"]')?.setAttribute("content", "知环");
    document.querySelector('meta[name="description"]')?.setAttribute("content",
      "知环：广州理工程序设计教学平台——真实隔离判题、AI 助教引导、班级作业与成绩。");
    const icon = document.querySelector('link[rel="icon"]');
    icon?.setAttribute("href", "/brand/zhihuan-mark.svg?v=2"); // 缓存破坏：旧 png favicon 曾被浏览器强缓存
    icon?.setAttribute("type", "image/svg+xml");
  }, []);

  return (
    <div className="mati">
      <div>
        <nav className={(isCampus || isCode) && !user ? "mt-nav mt-nav-space-entry" : "mt-nav"}>
          <a
            className="mt-brand" href="#/" aria-label="知环首页"
            onClick={() => window.scrollTo({ top: 0 })}
          >
            <img className="mt-brand-mark" src="/brand/zhihuan-mark.svg" alt="" width={904} height={328} />
            <img className="mt-brand-word" src="/brand/zhihuan-wordmark-wave.svg" alt="ZHIHUAN 知环" width={527} height={96} />
          </a>
          <div className="links" hidden={isAuth}>
            <a href="#/campus">高校空间</a>
            <a href="#/code">云码空间</a>
            <a href="#preview">题库</a>
            <a href="#papers">论文学习</a>
            <a href="#about">校园 AI 服务</a>
          </div>
          <div className="auth">
            {isAuth ? <a className="mt-nav-login" href="#/">首页</a> : user ? (
              <div className="mt-user" ref={userBox}>
                <button
                  type="button" className="mt-user-chip" aria-haspopup="menu" aria-expanded={userMenu}
                  onClick={() => setUserMenu(v => !v)}
                >
                  <span className="mt-user-name">{user.username}<small>{user.role === "teacher" ? "教师" : "学生"}</small></span>
                  <svg className={`mt-user-chev${userMenu ? " open" : ""}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                </button>
                {userMenu && (
                  <div className="mt-user-menu" role="menu" aria-label="账号菜单">
                    <div className="mt-menu-id">
                      <span>{user.username}</span>
                      <span className="mt-menu-badge">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-1.2 14.4-4-4 1.4-1.4 2.6 2.6 5.6-5.6 1.4 1.4-7 7Z" /></svg>
                        演示会话
                      </span>
                    </div>
                    <div className="mt-menu-group">
                      <a role="menuitem" href={user.role === "teacher" || user.is_staff ? "#/campus" : "#/code"} onClick={() => setUserMenu(false)}>我的空间</a>
                    </div>
                    <div className="mt-menu-group">
                      <a role="menuitem" href="#/campus" onClick={() => setUserMenu(false)}>高校空间</a>
                      <a role="menuitem" href="#/code" onClick={() => setUserMenu(false)}>云码空间</a>
                      <a role="menuitem" href="#papers" onClick={() => setUserMenu(false)}>论文学习</a>
                    </div>
                    <div className="mt-menu-group">
                      <button type="button" role="menuitem" onClick={() => { setUserMenu(false); void doLogout(); }}>退出登录</button>
                    </div>
                  </div>
                )}
                {accountNotice && <span role="status">{accountNotice}</span>}
              </div>
            ) : <>
              <button className="mt-nav-login" onClick={() => openAuth("login")}>登录</button>
              <button className="mt-btn mt-btn-solid" onClick={() => openAuth("register")}>注册</button>
            </>}
          </div>
        </nav>
        {isAuth ? <AuthPage tab={authTab} onLogin={doLogin} onSwitch={openAuth} />
          : isCampus ? <CampusSpace user={user} onLogin={() => openAuth("login")} /> : isCode
          ? <CloudSpace user={user} onLogin={() => openAuth("login")}
              onAttach={item => { setAttachment(item); setAssistantOpen(true); }} />
          : <Home />}
        {!isAuth && <GlobalAssistant key={assistantSession} page={isCampus ? "高校空间" : isCode ? "云码空间" : "首页"}
          open={assistantOpen} setOpen={setAssistantOpen} blocked={false}
          attachment={attachment} clearAttachment={() => setAttachment(null)} />}
      </div>
    </div>
  );
}
