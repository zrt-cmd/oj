import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import SchoolShell from "./school/SchoolShell";
import { schoolMode } from "./school/api";
import "./style.css";
// 原版 PaperLeet 学习界面按需加载：学校门户不需要它，也就不该为它下载几百 KB。
const App = lazy(() => import("./App"));
// 码梯重做版（公开预览层优先），与旧 school 并存，验收后替换。
const MatiShell = lazy(() => import("./mati/MatiShell"));
const matiMode = import.meta.env.VITE_API_MODE === "mati";
const legacySchool = location.pathname === "/school" || location.pathname === "/school/";
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {matiMode && !legacySchool
      ? <Suspense fallback={<p style={{ padding: 24 }}>正在加载知环…</p>}><MatiShell /></Suspense>
      : schoolMode || (matiMode && legacySchool)
        ? <SchoolShell />
        : <Suspense fallback={<p style={{ padding: 24 }}>正在加载学习界面…</p>}><App /></Suspense>}
  </React.StrictMode>,
);
