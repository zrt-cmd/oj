import { useState } from 'react';
import type { Assignment, Classroom, Problem, User } from './api';
import { api } from './api';
import { difficultyLabel } from './format';
import { navigate } from './router';

type Props = { user: User; classrooms: Classroom[]; problems: Problem[]; onReload: () => Promise<void> };

// 布置作业：只能选已发布、可正式评测的题；截止时间可选。
export default function Publish({ user, classrooms, problems, onReload }: Props) {
  const mine = classrooms.filter(item => item.teacher === user.id);
  const candidates = problems.filter(item => item.published && item.online_judge_available);
  const [title, setTitle] = useState('');
  const [classroom, setClassroom] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [due, setDue] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function toggle(id: number) {
    setPicked(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
    setNotice('');
  }

  async function submit() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const created = await api<Assignment>('/api/v1/assignments/', {
        method: 'POST',
        body: JSON.stringify({
          title,
          classroom: Number(classroom),
          problems: picked,
          description,
          // 本地时间转 ISO；留空表示不限时。
          due_at: due ? new Date(due).toISOString() : null,
          published: true,
        }),
      });
      await onReload();
      setNotice(`作业已发布到“${created.classroom_name}”。`);
      setTitle('');
      setPicked([]);
      setDue('');
      setDescription('');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!mine.length) {
    return <section className="school-section">
      <div className="school-heading"><div><p className="school-eyebrow">布置作业</p><h1>先创建班级</h1></div></div>
      <p className="school-empty">你还没有负责的班级。到“班级”创建班级后就能布置作业。</p>
      <button className="school-primary" onClick={() => navigate({ view: 'classrooms' })}>去创建班级</button>
    </section>;
  }

  return <section className="school-section">
    <div className="school-heading">
      <div>
        <p className="school-eyebrow">布置作业</p>
        <h1>选择题目与班级</h1>
      </div>
      <button onClick={() => navigate({ view: 'results', assignment: null })}>查看成绩</button>
    </div>

    {error && <p className="school-error" role="alert">{error}</p>}
    {notice && <p className="school-notice" role="status">{notice}</p>}

    <form className="school-publish" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <label>作业名称<input required value={title} onChange={event => setTitle(event.target.value)} placeholder="例如：第 3 周基础练习" /></label>
      <label>作业所属班级
        <select required value={classroom} onChange={event => setClassroom(event.target.value)}>
          <option value="" disabled>选择班级</option>
          {mine.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <label>截止时间（可留空）
        <input type="datetime-local" value={due} onChange={event => setDue(event.target.value)} />
      </label>
      {due && new Date(due).getTime() <= Date.now() && <p className="school-status school-status-warn">
        截止时间已经过去，学生将无法提交这次作业。若非有意，请改到将来的时间。
      </p>}
      <label>说明（可选）
        <textarea rows={2} value={description} onChange={event => setDescription(event.target.value)} />
      </label>

      <fieldset className="school-picker">
        <legend>选择题目（已选 {picked.length} 道）</legend>
        {candidates.length === 0 && <p className="school-help">还没有已发布的题目。请先在管理后台录入题目并发布。</p>}
        {candidates.map(item => <label key={item.id}>
          <input type="checkbox" checked={picked.includes(item.id)} onChange={() => toggle(item.id)} />
          <span>#{item.id} {item.title}</span>
          <span className="school-help">{difficultyLabel(item.difficulty)} · {item.sample_count} 组公开样例</span>
        </label>)}
      </fieldset>

      <div className="school-submit-row">
        <button className="school-primary" disabled={busy || !title || !classroom || !picked.length}>
          {busy ? '正在发布…' : '确认发布'}
        </button>
        <span className="school-help">发布后学生能在“作业”里看到；题目可以只选一道。</span>
      </div>
    </form>
  </section>;
}
