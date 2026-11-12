import { useEffect, useState } from 'react';
import type { Assignment, AssignmentResults } from './api';
import { api, download } from './api';
import { dateTime } from './format';
import { navigate } from './router';
import Skeleton from './Skeleton';
import { cell } from './status';

type Props = { assignments: Assignment[]; selected: number | null };

// A-04 教师成绩页：学生 × 题目矩阵 + CSV。
// 分数、通过题数、待核查标记全部由服务端给出，页面不做任何二次计算。
export default function TeacherResults({ assignments, selected }: Props) {
  const [data, setData] = useState<AssignmentResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (selected) return;
    if (!assignments.length) return;
    navigate({ view: 'results', assignment: assignments[0].id });
  }, [assignments.length, selected]);

  useEffect(() => {
    if (!selected) { setData(null); return; }
    let active = true;
    setLoading(true);
    setError('');
    api<AssignmentResults>(`/api/v1/assignments/${selected}/results/`)
      .then(value => { if (active) setData(value); })
      .catch(failure => { if (active) { setError((failure as Error).message); setData(null); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [selected]);

  async function exportCsv() {
    if (!selected) return;
    setDownloading(true);
    setError('');
    try {
      await download(`/api/v1/assignments/${selected}/results/?export=csv`, `assignment-${selected}-results.csv`);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setDownloading(false);
    }
  }

  // 没有任何学生需要核查时，状态列整列都是“—”，占地方也没信息量，直接不显示。
  const showReview = !!data && data.rows.some(row => row.needs_review);

  return <section className="school-section school-results">
    <div className="res-head">
      <h1>作业成绩</h1>
      <button className="res-button" onClick={() => void exportCsv()} disabled={!selected || downloading || !data}>
        {downloading ? '正在导出…' : '导出 CSV'}
      </button>
    </div>

    <form className="res-filters" onSubmit={event => event.preventDefault()}>
      <label>选择作业
        <select value={selected ?? ''} onChange={event => navigate({ view: 'results', assignment: Number(event.target.value) })}>
          <option value="" disabled>请选择作业</option>
          {assignments.map(item => <option key={item.id} value={item.id}>{item.title}（{item.classroom_name}）</option>)}
        </select>
      </label>
    </form>

    {!assignments.length && <p className="school-empty">还没有作业。先到“布置新作业”创建一份。</p>}
    {error && <p className="school-error" role="alert">{error}</p>}
    {loading && <Skeleton rows={4} />}

    {data && <>
      <p className="res-meta">
        <span>{data.assignment.classroom_name}</span>
        <span>{data.assignment.problem_count} 道题</span>
        <span>{data.rows.length} 名学生</span>
        <span>生成于 {dateTime(data.generated_at)}</span>
      </p>
      <p className="res-note">
        每题至少一次“通过”计 1 分，分数 = 通过题数 ÷ 题数 × 100；“待核查”表示存在排队中或服务失败的提交。
      </p>

      {data.rows.length === 0
        ? <p className="school-empty">本班还没有学生入班。</p>
        : <div className="school-table-wrap">
            <table className="school-table">
              <thead>
                <tr>
                  <th scope="col" className="res-name">学生</th>
                  {data.problems.map(problem => <th scope="col" key={problem.id} className="res-problem">#{problem.id} {problem.title}</th>)}
                  <th scope="col" className="res-num">通过题数</th>
                  <th scope="col" className="res-num">分数</th>
                  {showReview && <th scope="col" className="res-review-col">状态</th>}
                </tr>
              </thead>
              <tbody>
                {data.rows.map(row => <tr key={row.student_id}>
                  <th scope="row" className="res-name">
                    {row.first_name || row.username}
                    {row.first_name && <span className="res-username">{row.username}</span>}
                  </th>
                  {row.results.map(item => {
                    const value = cell(item.status, item.verdict);
                    return <td key={item.problem_id} className="res-problem">
                      <span className={`res-cell res-${value.tone}`} title={value.code}>
                        <i aria-hidden="true" />{value.text}{value.code ? ` ${value.code}` : ''}
                      </span>
                    </td>;
                  })}
                  <td className="res-num">{row.passed} / {row.total}</td>
                  <td className="res-num school-mono">{row.score}</td>
                  {showReview && <td className="res-review-col">{row.needs_review
                    ? <span className="res-review">待核查</span>
                    : <span className="res-ok">—</span>}</td>}
                </tr>)}
              </tbody>
            </table>
          </div>}
    </>}
  </section>;
}
