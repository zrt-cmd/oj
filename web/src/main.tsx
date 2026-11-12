import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import SchoolShell from "./school/SchoolShell";
import { schoolMode } from "./school/api";
import "./style.css";
// 原版 PaperLeet 学习界面按需加载：学校门户不需要它，也就不该为它下载几百 KB。
const App = lazy(() => import("./App"));
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {schoolMode
      ? <SchoolShell />
      : <Suspense fallback={<p style={{ padding: 24 }}>正在加载学习界面…</p>}><App /></Suspense>}
  </React.StrictMode>,
);
