import { useEffect, useState } from 'react';
import type { Progress } from './api';
import { api } from './api';
import { emptyBank, navigate } from './router';

// A-04 个人进度：数字全部来自服务端的正式评测聚合，页面不自行统计。
export default function ProgressPanel() {
  const [value, setValue] = useState<Progress | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api<Progress>('/api/v1/progress/')
      .then(data => { if (active) setValue(data); })
      .catch(failure => { if (active) setError((failure as Error).message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const percent = value && value.total > 0 ? Math.round((value.solved / value.total) * 100) : 0;

  return <section className="school-section">
    <div className="school-heading">
      <div>
        <p className="school-eyebrow">个人进度</p>
        <h1>我的通过情况</h1>
      </div>
      <button onClick={() => navigate({ view: 'bank', filters: emptyBank })}>去题库练习</button>
    </div>

    {loading && <p role="status">正在加载进度…</p>}
    {error && <p className="school-error" role="alert">{error}</p>}
    {value && <>
      <div className="school-progress" role="img" aria-label={`已通过 ${value.solved} 道，共 ${value.total} 道`}>
        <div className="school-progress-bar"><span style={{ width: `${percent}%` }} /></div>
        <span className="school-help">已通过 {percent}%</span>
      </div>
      <div className="school-stats">
        <div><strong>{value.solved}</strong><span>已通过</span><button onClick={() => navigate({ view: 'bank', filters: { ...emptyBank, status: 'solved' } })}>查看</button></div>
        <div><strong>{value.attempted}</strong><span>已尝试</span><button onClick={() => navigate({ view: 'bank', filters: { ...emptyBank, status: 'attempted' } })}>查看</button></div>
        <div><strong>{value.unsolved}</strong><span>未解决</span><button onClick={() => navigate({ view: 'bank', filters: { ...emptyBank, status: 'untried' } })}>去练习</button></div>
        <div><strong>{value.total}</strong><span>题库总题数</span></div>
      </div>
      <p className="school-help">
        只统计正式提交产生的评测结论；样例运行、自定义运行、服务失败和取消的提交都不计入通过。
      </p>
    </>}
  </section>;
}
