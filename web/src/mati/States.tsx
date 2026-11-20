import type { ReactNode } from "react";

/** 状态矩阵四件套 + 演示标注：loading/empty/error/403，全站共用。 */
export function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="mt-skeleton" role="status" aria-label="加载中">
      {Array.from({ length: rows }, (_, i) => <div className="mt-skeleton-row" key={i} />)}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="mt-empty">
      <div className="mt-empty-title">{title}</div>
      {hint && <p>{hint}</p>}
      {action && <div className="cta">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="mt-error" role="alert">
      <div className="mt-empty-title">加载失败</div>
      <p>{message}</p>
      {onRetry && <div className="cta"><button className="mt-btn mt-btn-pill" onClick={onRetry}>重试</button></div>}
    </div>
  );
}

export function Forbidden({ hint }: { hint?: string }) {
  return (
    <div className="mt-error" role="alert">
      <div className="mt-empty-title">没有访问权限</div>
      <p>{hint ?? "该内容仅对相应角色开放。请确认账号角色，或联系任课教师。"}</p>
    </div>
  );
}

/** 纯前端演示标注：mock 数据/演示判题脚本必须显式告知，不冒充真实服务。 */
export function DemoBadge({ text = "纯前端演示 · 数据为 mock" }: { text?: string }) {
  return <span className="mt-demo-badge" role="note">{text}</span>;
}
