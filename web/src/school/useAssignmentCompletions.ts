import { useEffect, useState } from 'react';
import type { Assignment, Page, Submission, User } from './api';
import { api, query } from './api';

// 只有归属于这份作业的正式 AC 提交才算完成；题库中的自由练习不计入。
export default function useAssignmentCompletions(assignments: Assignment[], user: User) {
  const [completed, setCompleted] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const ids = assignments.map(item => item.id).join(',');

  useEffect(() => {
    if (user.role !== 'student' || !ids) {
      setCompleted(new Set());
      setError('');
      return;
    }
    let active = true;
    setCompleted(new Set());
    setError('');
    void Promise.all(ids.split(',').map(async value => {
      const assignment = Number(value);
      const found: string[] = [];
      let page = 1;
      while (true) {
        const data = await api<Page<Submission>>(`/api/v1/submissions/${query({ assignment, verdict: 'AC', page })}`);
        for (const item of data.results) {
          if (item.status === 'succeeded' && item.assignment === assignment) found.push(`${assignment}:${item.problem}`);
        }
        if (!data.next) break;
        page += 1;
      }
      return found;
    })).then(groups => {
      if (active) setCompleted(new Set(groups.flat()));
    }).catch(failure => {
      if (active) setError((failure as Error).message);
    });
    return () => { active = false; };
  }, [ids, user.id, user.role]);

  return { completed, error };
}
