// 加载占位：只在首次加载时出现，避免每次筛选都闪白。
export default function Skeleton({ rows = 4 }: { rows?: number }) {
  return <div className="school-skeleton" role="status" aria-label="正在加载">
    {Array.from({ length: rows }, (_, index) => <div className="school-skeleton-row" key={index} />)}
  </div>;
}
