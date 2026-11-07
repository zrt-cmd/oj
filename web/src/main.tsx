import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import SchoolShell from "./school/SchoolShell";
import { schoolMode } from "./school/api";
import "./style.css";
import "katex/dist/katex.min.css";
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {schoolMode ? <SchoolShell /> : <App />}
  </React.StrictMode>,
);
