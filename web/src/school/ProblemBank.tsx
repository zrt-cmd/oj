import { useEffect, useState } from 'react';
import type { Page, Problem } from './api';
import { api, query } from './api';
import { difficultyLabel } from './format';
import type { BankFilters } from './router';
import { emptyBank, navigate } from './router';
import Skeleton from './Skeleton';

type Props = { filters: BankFilters };

const STATES: Array<[Problem['user_status'], string]> = [
  ['untried', '未尝试'], ['attempted', '已尝试'], ['solved', '已通过'],
];

// A-02 在线题库：只列已发布、可正式评测的题；筛选条件全部写在地址栏里。
export default function ProblemBank({ filters }: Props) {
  const [page, setPage] = useState<Page<Problem> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState(filters.q);

  useEffect(() => { setText(filters.q); }, [filters.q]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api<Page<Problem>>(`/api/v1/problems/${query({ ...filters })}`)
      .then(value => { if (active) setPage(value); })
      .catch(failure => { if (active) { setError((failure as Error).message); setPage(null); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filters.q, filters.difficulty, filters.tag, filters.status, filters.page]);

  function update(patch: Partial<BankFilters>) {
    navigate({ view: 'bank', filters: { ...filters, ...patch, page: patch.page ?? 1 } });
  }

  // 输入框停止输入 300ms 后才写地址栏，避免每敲一个字发一次请求。
  useEffect(() => {
    if (text === filters.q) return;
    const timer = window.setTimeout(() => update({ q: text }), 300);
    return () => window.clearTimeout(timer);
  }, [text]);

  const rows = page?.results ?? [];
  const tags = Array.from(new Set(rows.flatMap(item => item.tags))).slice(0, 12);
  const filtered = filters.q || filters.difficulty || filters.tag || filters.status;

  return <section className="school-section">
    <div className="school-heading">
      <div>
        <p className="school-eyebrow">在线题库</p>
        <h1>选择题开始练习</h1>
      </div>
      <span className="school-help">{page ? `共 ${page.count} 道可评测题` : '正在加载…'}</span>
    </div>

    <form className="school-filters" role="search" onSubmit={event => event.preventDefault()}>
      <label>搜索题目
        <input value={text} onChange={event => setText(event.target.value)} placeholder="题名、题号或题面关键词" />
      </label>
      <label>难度
        <select value={filters.difficulty} onChange={event => update({ difficulty: event.target.value as BankFilters['difficulty'] })}>
          <option value="">全部</option>
          <option value="easy">简单</option>
          <option value="medium">中等</option>
          <option value="hard">困难</option>
        </select>
      </label>
      <label>我的状态
        <select value={filters.status} onChange={event => update({ status: event.target.value as BankFilters['status'] })}>
          <option value="">全部</option>
          <option value="untried">未尝试</option>
          <option value="attempted">已尝试</option>
          <option value="solved">已通过</option>
        </select>
      </label>
      {filtered && <button type="button" onClick={() => { setText(''); navigate({ view: 'bank', filters: emptyBank }); }}>清除筛选</button>}
    </form>

    {tags.length > 0 && <div className="school-tags" aria-label="按标签筛选">
      {tags.map(tag => <button
        key={tag}
        type="button"
        className={filters.tag === tag ? 'school-tag active' : 'school-tag'}
        onClick={() => update({ tag: filters.tag === tag ? '' : tag })}
      >{tag}</button>)}
    </div>}

    {error && <p className="school-error" role="alert">{error}</p>}

    {loading && !rows.length
      ? <Skeleton rows={5} />
      : rows.length
        ? <div className="school-bank">
            <div className="school-bank-head"><span>题号</span><span>题目</span><span>难度</span><span>标签</span><span>状态</span></div>
            {rows.map(item => <a className="school-bank-row" key={item.id} href={`#/problems/${item.id}`}>
              <span className="school-mono">#{item.id}</span>
              <span className="school-bank-title">{item.title}</span>
              <span>{difficultyLabel(item.difficulty)}</span>
              <span className="school-bank-tags">{item.tags.join(' · ') || '—'}</span>
              <span className={`school-state school-state-${item.user_status}`}>
                {STATES.find(([key]) => key === item.user_status)?.[1] ?? '未知'}
              </span>
            </a>)}
          </div>
        : <p className="school-empty">没有符合条件的题目。{filtered ? '试试清除筛选。' : '题库尚未发布题目，请联系教师。'}</p>}

    <div className="school-pager">
      <button onClick={() => update({ page: filters.page - 1 })} disabled={filters.page <= 1 || loading}>上一页</button>
      <span>第 {filters.page} 页{page ? ` · 共 ${page.count} 道` : ''}</span>
      <button onClick={() => update({ page: filters.page + 1 })} disabled={!page?.next || loading}>下一页</button>
    </div>
  </section>;
}
