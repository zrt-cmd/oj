import { useEffect, useState } from 'react';
import type { Page, Problem, Progress } from './api';
import { api } from './api';
import { emptyBank, emptyHistory, navigate } from './router';
import { difficultyLabel } from './format';

// A-04 个人进度：数字全部来自服务端的正式评测聚合，页面不自行统计。
export default function ProgressPanel() {
  const [value, setValue] = useState<Progress | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [listError, setListError] = useState('');

  useEffect(() => {
    let active = true;
    api<Progress>('/api/v1/progress/')
      .then(data => { if (active) setValue(data); })
      .catch(failure => { if (active) setError((failure as Error).message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadProblems() {
      const all: Problem[] = [];
      let page = 1;
      while (true) {
        const data = await api<Page<Problem>>(`/api/v1/problems/?page=${page}`);
        all.push(...data.results);
        if (!data.next) break;
        page += 1;
      }
      if (active) setProblems(all);
    }
    void loadProblems().catch(failure => { if (active) setListError((failure as Error).message); });
    return () => { active = false; };
  }, []);

  const percent = value && value.total > 0 ? Math.round((value.solved / value.total) * 100) : 0;
  const solved = problems.filter(problem => problem.user_status === 'solved');
  const remaining = problems.filter(problem => problem.user_status !== 'solved');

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
        <div><strong>{value.attempted}</strong><span>已尝试（含通过）</span><button onClick={() => navigate({ view: 'history', filters: emptyHistory })}>查看提交</button></div>
        <div><strong>{value.unsolved}</strong><span>未尝试</span><button onClick={() => navigate({ view: 'bank', filters: { ...emptyBank, status: 'untried' } })}>去练习</button></div>
        <div><strong>{value.total}</strong><span>题库总题数</span></div>
      </div>
      <p className="school-help">
        只统计正式提交产生的评测结论；样例运行、自定义运行、服务失败和取消的提交都不计入通过。
      </p>
      <div className={`school-progress-groups ${solved.length === 0 || remaining.length === 0 ? 'school-progress-groups-single' : ''}`}>
        <section>
          <div className="school-heading"><h2>已通过的题目</h2><span className="school-help">{value.solved} 道</span></div>
          {solved.length ? <div className="school-progress-items">{solved.map(problem => <a key={problem.id} href={`#/problems/${problem.id}`}><span className="school-mono">#{problem.id}</span><strong>{problem.title}</strong><span>{difficultyLabel(problem.difficulty)}</span><span className="school-state school-state-solved">已通过</span></a>)}</div> : <p className="school-empty">还没有已通过的题目。</p>}
        </section>
        <section>
          <div className="school-heading"><h2>接下来练习</h2><span className="school-help">{Math.max(value.total - value.solved, 0)} 道尚未通过</span></div>
          {remaining.length ? <div className="school-progress-items">{remaining.map(problem => <a key={problem.id} href={`#/problems/${problem.id}`}><span className="school-mono">#{problem.id}</span><strong>{problem.title}</strong><span>{difficultyLabel(problem.difficulty)}</span><span className={`school-state school-state-${problem.user_status}`}>{problem.user_status === 'attempted' ? '已尝试' : '未尝试'}</span></a>)}</div> : <p className="school-empty">{problems.length ? '题库中的题目已全部通过，可以回顾提交记录或再次练习。' : '正在加载题目…'}</p>}
        </section>
      </div>
      {listError && <p className="school-error" role="alert">题目明细读取失败：{listError}</p>}
    </>}
  </section>;
}
