import { useEffect, useState } from 'react';
import type { AssignmentResults } from './api';
import { api } from './api';
import { emptyHistory, navigate } from './router';
import { cell } from './status';

export default function AssignmentOverview({ assignmentId }: { assignmentId: number }) {
  const [data, setData] = useState<AssignmentResults | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    api<AssignmentResults>(`/api/v1/assignments/${assignmentId}/results/`)
      .then(value => { if (active) setData(value); })
      .catch(failure => { if (active) setError((failure as Error).message); });
    return () => { active = false; };
  }, [assignmentId]);

  return <section className="school-subsection">
    <h2>本作业提交情况</h2>
    {error && <p className="school-error" role="alert">{error}</p>}
    {!data && !error && <p role="status">正在加载提交情况…</p>}
    {data && (data.rows.length ? <div className="school-table-wrap"><table className="school-table">
      <thead><tr><th scope="col">学生</th>{data.problems.map(problem => <th scope="col" key={problem.id}>#{problem.id} {problem.title}</th>)}<th scope="col">通过</th><th scope="col">提交</th></tr></thead>
      <tbody>{data.rows.map(row => <tr key={row.student_id}>
        <th scope="row">{row.first_name || row.username}<span className="res-username">{row.username}</span></th>
        {row.results.map(result => { const value = cell(result.status, result.verdict); return <td key={result.problem_id}><span className={`res-cell res-${value.tone}`}>{value.text}{value.code ? ` ${value.code}` : ''}</span></td>; })}
        <td>{row.passed}/{row.total}{row.needs_review && <span className="res-review"> 待核查</span>}</td>
        <td><button onClick={() => navigate({ view: 'history', filters: { ...emptyHistory, assignment: assignmentId, student: row.username } })}>查看记录</button></td>
      </tr>)}</tbody>
    </table></div> : <p className="school-empty">本班还没有学生。</p>)}
  </section>;
}
