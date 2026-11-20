import { useCallback, useEffect, useRef, useState } from "react";
import Home from "./Home";
import CampusSpace from "./CampusSpace";
import CloudSpace, { type Attachment } from "./CloudSpace";
import GlobalAssistant from "./GlobalAssistant";
import AuthModal, { type AuthTab } from "./AuthModal";
import { session, signIn, signOut, type User } from "../school/api";
import "./mati.css";

/** 知环外壳：公开层优先，登录/注册入口在顶栏右上。空间路由逐步接入。 */
export default function MatiShell() {
  const [auth, setAuth] = useState<AuthTab | null>(null);
  const [route, setRoute] = useState(() => window.location.hash);
  const isCampus = route.startsWith("#/campus");
  const isCode = route === "#/code";
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [accountNotice, setAccountNotice] = useState("");
  const [assistantSession, setAssistantSession] = useState(0);
  const checkVersion = useRef(0);
  useEffect(() => {
    if (!isCode) return;
    const version = ++checkVersion.current;
    session().then(({ user }) => {
      if (version === checkVersion.current) setCloudUser(user);
    }).catch(() => { if (version === checkVersion.current) setCloudUser(null); });
    return () => { checkVersion.current++; setCloudUser(null); setAccountNotice(""); };
  }, [isCode]);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [attachment, setAttachment] = useState<Attachment | null>(null);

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
    document.title = "知环 · 广州理工编程教学平台";
    document.querySelector('meta[name="application-name"]')?.setAttribute("content", "知环");
    document.querySelector('meta[name="description"]')?.setAttribute("content",
      "知环：广州理工程序设计教学平台——真实隔离判题、AI 助教引导、班级作业与成绩。");
    const icon = document.querySelector('link[rel="icon"]');
    icon?.setAttribute("href", "/brand/zhihuan-mark-64.png");
    icon?.setAttribute("type", "image/png");
  }, []);

  return (
    <div className="mati">
      {/* 模态打开时背景 inert：焦点与读屏都不漏出去 */}
      <div inert={auth !== null}>
        <nav className="mt-nav">
          <a
            className="mt-brand" href="#/" aria-label="知环首页"
            onClick={() => window.scrollTo({ top: 0 })}
          >
            <img src="/brand/zhihuan-logo.webp" alt="知环" width={800} height={400} />
            <small>广州理工</small>
          </a>
          <div className="links">
            <a href="#/campus">高校空间</a>
            <a href="#/code">云码空间</a>
            <a href="#preview">题库</a>
            <a href="#papers">论文学习</a>
            <a href="#about">平台介绍</a>
          </div>
          <div className="auth">
            {isCode && cloudUser ? <>
              <span>{cloudUser.username}</span>
              <button className="mt-btn mt-btn-ghost" onClick={async () => {
                try {
                  await signOut();
                  setCloudUser(null);
                  setAttachment(null);
                  setAssistantOpen(false);
                  setAssistantSession(value => value + 1);
                  setAccountNotice("");
                }
                catch { setAccountNotice("退出失败，请重试。"); }
              }}>退出登录</button>
              {accountNotice && <span role="status">{accountNotice}</span>}
            </> : <>
            <button className="mt-btn mt-btn-ghost" onClick={() => openAuth("login")}>登录</button>
            <button className="mt-btn mt-btn-primary" onClick={() => openAuth("register")}>注册</button>
            </>}
          </div>
        </nav>
        {isCampus ? <CampusSpace onAuth={openAuth} /> : isCode
          ? <CloudSpace authenticated={!!cloudUser} onLogin={() => openAuth("login")}
              onAttach={item => { setAttachment(item); setAssistantOpen(true); }} />
          : <Home onAuth={openAuth} />}
        <GlobalAssistant key={assistantSession} page={isCampus ? "高校空间" : isCode ? "云码空间" : "首页"}
          open={assistantOpen} setOpen={setAssistantOpen} blocked={auth !== null}
          attachment={attachment} clearAttachment={() => setAttachment(null)} />
      </div>
      {auth && <AuthModal tab={auth} onTab={setAuth} onClose={closeAuth} onLogin={isCode ? async (username, password) => {
        ++checkVersion.current;
        const user = await signIn(username, password);
        setCloudUser(user);
        closeAuth();
      } : undefined} />}
    </div>
  );
}
