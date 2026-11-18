import { useCallback, useEffect, useState } from 'react';
import type { ClassroomMember } from './api';
import { api } from './api';
import { dateTime } from './format';

export default function ClassroomMembers({ classroomId, onReload }: { classroomId: number; onReload: () => Promise<void> }) {
  const [members, setMembers] = useState<ClassroomMember[]>([]);
  const [username, setUsername] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    setMembers(await api<ClassroomMember[]>(`/api/v1/classrooms/${classroomId}/members/`));
  }, [classroomId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setMembers([]);
    setError('');
    api<ClassroomMember[]>(`/api/v1/classrooms/${classroomId}/members/`)
      .then(value => { if (active) setMembers(value); })
      .catch(failure => { if (active) setError((failure as Error).message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [classroomId]);

  async function change(path: string, name: string, done: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(path, { method: 'POST', body: JSON.stringify({ username: name }) });
      await Promise.all([load(), onReload()]);
      setNotice(done);
      setUsername('');
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  return <section className="school-subsection">
    <h2>班级成员</h2>
    <form className="school-inline-form" onSubmit={event => { event.preventDefault(); void change(`/api/v1/classrooms/${classroomId}/enroll/`, username.trim(), '学生已加入班级。'); }}>
      <label>按用户名加学生<input required value={username} onChange={event => setUsername(event.target.value)} placeholder="学生用户名" /></label>
      <button disabled={busy || !username.trim()}>加入班级</button>
    </form>
    {error && <p className="school-error" role="alert">{error}</p>}
    {notice && <p className="school-notice" role="status">{notice}</p>}
    {loading ? <p role="status">正在加载成员…</p> : members.length ? <div className="school-table-wrap"><table className="school-table"><thead><tr><th scope="col">学生</th><th scope="col">状态</th><th scope="col">加入时间</th><th scope="col">操作</th></tr></thead><tbody>{members.map(member => <tr key={member.id}><th scope="row">{member.first_name || member.username}<span className="res-username">{member.username}</span></th><td>{member.is_active ? '正常' : '账号已停用'}</td><td>{dateTime(member.joined_at)}</td><td><button disabled={busy} onClick={() => { if (window.confirm(`从本班移除 ${member.username}？`)) void change(`/api/v1/classrooms/${classroomId}/remove-member/`, member.username, '学生已移出班级。'); }}>移出班级</button></td></tr>)}</tbody></table></div> : <p className="school-empty">还没有学生加入这个班级。</p>}
  </section>;
}
