import { useState } from 'react';
import type { Classroom, User } from './api';
import { api } from './api';
import { navigate } from './router';

type Props = { user: User; classrooms: Classroom[]; onReload: () => Promise<void> };

// 班级：教师建班、查看班级码、按用户名加人；学生用班级码入班。
export default function Classrooms({ user, classrooms, onReload }: Props) {
  const teacher = user.role === 'teacher';
  const [name, setName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function act(operation: () => Promise<void>, done: string) {
    setBusy(true); setError(''); setNotice('');
    try { await operation(); await onReload(); setNotice(done); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  return <section className="school-section">
    <div className="school-heading">
      <div>
        <p className="school-eyebrow">班级</p>
        <h1>{teacher ? '我的班级' : '我加入的班级'}</h1>
      </div>
      <span className="school-help">{classrooms.length} 个班级</span>
    </div>

    {error && <p className="school-error" role="alert">{error}</p>}
    {notice && <p className="school-notice" role="status">{notice}</p>}

    {teacher
      ? <form className="school-inline-form" onSubmit={event => {
          event.preventDefault();
          void act(async () => {
            await api('/api/v1/classrooms/', { method: 'POST', body: JSON.stringify({ name }) });
            setName('');
          }, '班级已创建。');
        }}>
          <label>新班级名称<input required value={name} onChange={event => setName(event.target.value)} placeholder="例如：2025 级软件工程 1 班" /></label>
          <button className="school-primary" disabled={busy}>创建班级</button>
        </form>
      : <form className="school-inline-form" onSubmit={event => {
          event.preventDefault();
          void act(async () => {
            await api('/api/v1/classrooms/join/', { method: 'POST', body: JSON.stringify({ join_code: joinCode }) });
            setJoinCode('');
          }, '已加入班级。');
        }}>
          <label>班级码<input required value={joinCode} onChange={event => setJoinCode(event.target.value)} placeholder="向任课教师索取" /></label>
          <button className="school-primary" disabled={busy}>加入班级</button>
        </form>}

    <div className="school-classrooms">
      {classrooms.map(item => <article className="school-classroom" key={item.id}>
        <h2><button className="school-link-button" onClick={() => navigate({ view: 'classroom', id: item.id })}>{item.name}</button></h2>
        <p className="school-help">{item.student_count} 名学生</p>
        {teacher && item.join_code && <p className="school-meta"><span>班级码</span><code>{item.join_code}</code></p>}
        {teacher && <form className="school-inline-form" onSubmit={event => {
          event.preventDefault();
          void act(async () => {
            await api(`/api/v1/classrooms/${item.id}/enroll/`, { method: 'POST', body: JSON.stringify({ username }) });
            setUsername('');
          }, '学生已加入班级。');
        }}>
          <label>按用户名加学生<input value={username} onChange={event => setUsername(event.target.value)} placeholder="学生用户名" /></label>
          <button disabled={busy || !username}>加入</button>
        </form>}
      </article>)}
      {!classrooms.length && <p className="school-empty">
        {teacher ? '还没有班级。创建一个班级后把班级码发给学生。' : '还没有加入班级。请向任课教师索取班级码。'}
      </p>}
    </div>
  </section>;
}
