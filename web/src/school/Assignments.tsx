import type { Assignment, Problem, User } from './api';
import { dueState } from './format';
import { navigate } from './router';
import Skeleton from './Skeleton';
import useAssignmentCompletions from './useAssignmentCompletions';

type Props = { assignments: Assignment[]; problems: Problem[]; user: User; loading: boolean };

// 作业列表：学生看到本班已发布作业，教师看到自己班级的作业。
export default function Assignments({ assignments, problems, user, loading }: Props) {
  const teacher = user.role === 'teacher';
  const { completed, error } = useAssignmentCompletions(assignments, user);
  return <section className="school-section">
    <div className="school-heading">
      <div>
        <p className="school-eyebrow">班级作业</p>
        <h1>{teacher ? '我布置的作业' : '我的作业'}</h1>
      </div>
      {teacher && <button className="school-primary" onClick={() => navigate({ view: 'publish' })}>布置新作业</button>}
    </div>

    {error && <p className="school-error" role="alert">完成状态读取失败：{error}</p>}

    {loading
      ? <Skeleton rows={3} />
      : assignments.length
        ? <div className="school-assignments">
            {assignments.map(item => {
              const due = dueState(item.due_at);
              return <article className="school-assignment" key={item.id}>
                <header>
                  <h2><button className="school-link-button" onClick={() => navigate({ view: 'assignment', id: item.id })}>{item.title}</button></h2>
                  <p className="school-help">{item.classroom_name} · {item.problem_count} 道题</p>
                  {item.description && <p className="school-assignment-desc">{item.description}</p>}
                  <p className={due.overdue ? 'school-status school-status-warn' : 'school-help'}>{due.text}</p>
                </header>
                <div className="school-problem-links">
                  {item.problems.map(id => {
                    const problem = problems.find(entry => entry.id === id);
                    return <button
                      key={id}
                      onClick={() => navigate({ view: 'problem', id, assignment: item.id })}
                    >
                      #{id} {problem?.title ?? '题目'}
                      {!teacher && completed.has(`${item.id}:${id}`) && <span className="school-completed">已完成</span>}
                    </button>;
                  })}
                </div>
              </article>;
            })}
          </div>
        : <p className="school-empty">
            {teacher ? '还没有布置作业。点击右上角“布置新作业”。' : '当前没有可见作业。先到“班级”用班级码加入任课教师的班级。'}
          </p>}
  </section>;
}
