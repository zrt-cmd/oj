import { useEffect, useState, type FormEvent } from "react";
import {
  createAdminUser, listAdminUsers, resetAdminUserPassword, updateAdminUser,
  type AdminUser, type Page, type Role, type User,
} from "./spacesApi";
import { EmptyState, ErrorState, Skeleton } from "./States";

function fmtDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("zh-CN");
}

export default function AdminUsersPanel({ user }: { user: User }) {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [activeFilter, setActiveFilter] = useState("");
  const [pageNum, setPageNum] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);

  const [data, setData] = useState<Page<AdminUser> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);

  const [creating, setCreating] = useState(false);
  const [resetTarget, setResetTarget] = useState<AdminUser | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => { setQ(qInput.trim()); setPageNum(1); }, 250);
    return () => window.clearTimeout(t);
  }, [qInput]);

  useEffect(() => {
    let alive = true;
    setLoading(true); setError("");
    listAdminUsers({
      q: q || undefined,
      role: roleFilter || undefined,
      is_active: activeFilter || undefined,
      page: pageNum,
    })
      .then(res => { if (alive) setData(res); })
      .catch(err => { if (alive) setError(err instanceof Error ? err.message : "加载账号列表失败。"); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [q, roleFilter, activeFilter, pageNum, reloadKey]);

  const reload = () => setReloadKey(k => k + 1);

  async function toggleActive(target: AdminUser) {
    const next = !target.is_active;
    if (!window.confirm(`确认${next ? "启用" : "停用"}账号 ${target.username}？`)) return;
    setBusyId(target.id); setError(""); setNotice("");
    try {
      await updateAdminUser(target.id, { is_active: next });
      setNotice(`已${next ? "启用" : "停用"} ${target.username}。`);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新账号状态失败。");
    } finally { setBusyId(null); }
  }

  async function changeRole(target: AdminUser, role: Role) {
    setBusyId(target.id); setError(""); setNotice("");
    try {
      await updateAdminUser(target.id, { role });
      setNotice(`已将 ${target.username} 角色调整为${role === "teacher" ? "教师" : "学生"}。`);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "调整角色失败。");
    } finally { setBusyId(null); }
  }

  const rows = data?.results ?? [];

  return (
    <div className="cs-panel-body" aria-label="超管账号管理">
      <div className="cs-panel-bar">
        <div className="cs-mgr-filters">
          <input
            className="cs-input cs-mgr-search"
            value={qInput}
            onChange={e => setQInput(e.target.value)}
            placeholder="搜索用户名或姓名"
            aria-label="搜索账号"
          />
          <select className="cs-input cs-mgr-select" value={roleFilter} onChange={e => { setRoleFilter(e.target.value); setPageNum(1); }} aria-label="角色筛选">
            <option value="">全部角色</option>
            <option value="student">学生</option>
            <option value="teacher">教师</option>
          </select>
          <select className="cs-input cs-mgr-select" value={activeFilter} onChange={e => { setActiveFilter(e.target.value); setPageNum(1); }} aria-label="状态筛选">
            <option value="">全部状态</option>
            <option value="true">已启用</option>
            <option value="false">已停用</option>
          </select>
        </div>
        <div className="cs-mgr-pager-btns">
          <a className="mt-btn mt-btn-pill cs-btn-sm" href="/admin/" target="_blank" rel="noreferrer">Django Admin</a>
          <button type="button" className="mt-btn mt-btn-solid cs-btn-sm" onClick={() => setCreating(true)}>新建账号</button>
        </div>
      </div>

      <div className="cs-form-msgs">
        {error && <p className="cs-msg cs-msg--error" role="alert">{error}</p>}
        {notice && <p className="cs-msg cs-msg--ok" role="status">{notice}</p>}
      </div>

      {loading && !rows.length ? (
        <div className="cs-mgr-pad"><Skeleton rows={4} /></div>
      ) : error && !rows.length ? (
        <div className="cs-mgr-pad"><ErrorState message={error} onRetry={reload} /></div>
      ) : rows.length === 0 ? (
        <div className="cs-mgr-pad"><EmptyState title="没有匹配的账号" hint="调整筛选条件或新建账号。" /></div>
      ) : (
        <div className="cs-scroll">
          <table className="cs-full">
            <caption className="sr-only">平台账号列表</caption>
            <thead>
              <tr>
                <th scope="col">用户名</th>
                <th scope="col">姓名</th>
                <th scope="col">角色</th>
                <th scope="col">状态</th>
                <th scope="col">创建时间</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(u => (
                <tr key={u.id}>
                  <td>
                    <code>{u.username}</code>
                    {u.is_superuser && <span className="cs-badge cs-badge--super">超管</span>}
                  </td>
                  <td>{u.first_name || "—"}</td>
                  <td>
                    {u.is_superuser ? (
                      <span>超级管理员</span>
                    ) : (
                      <select
                        className="cs-input cs-role-select"
                        aria-label={`${u.username} 角色`}
                        value={u.role}
                        disabled={busyId === u.id}
                        onChange={e => void changeRole(u, e.target.value as Role)}
                      >
                        <option value="student">学生</option>
                        <option value="teacher">教师</option>
                      </select>
                    )}
                  </td>
                  <td>
                    <span className="cs-status">
                      <span className={`cs-dot cs-dot--${u.is_active ? "ok" : "bad"}`} aria-hidden="true" />
                      {u.is_active ? "正常" : "已停用"}
                    </span>
                  </td>
                  <td className="num">{fmtDay(u.date_joined)}</td>
                  <td className="cs-mgr-actions">
                    <button type="button" className="mt-linklike" onClick={() => setResetTarget(u)}>重置密码</button>
                    {u.id !== user.id && (
                      <button
                        type="button"
                        className={`mt-linklike${u.is_active ? " cs-danger-link" : ""}`}
                        disabled={busyId === u.id}
                        onClick={() => void toggleActive(u)}
                      >
                        {u.is_active ? "停用" : "启用"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && data.count > 0 && (
        <div className="cs-panel-bar cs-mgr-pager">
          <span className="cs-muted-text">共 <span className="num">{data.count}</span> 个账号 · 第 {pageNum} 页</span>
          <div className="cs-mgr-pager-btns">
            <button type="button" className="mt-btn mt-btn-pill cs-btn-sm" disabled={pageNum <= 1 || loading} onClick={() => setPageNum(n => n - 1)}>上一页</button>
            <button type="button" className="mt-btn mt-btn-pill cs-btn-sm" disabled={!data.next || loading} onClick={() => setPageNum(n => n + 1)}>下一页</button>
          </div>
        </div>
      )}

      {creating && (
        <CreateUserModal
          onClose={() => setCreating(false)}
          onCreated={created => {
            setCreating(false);
            setNotice(`已创建账号 ${created.username}。`);
            reload();
          }}
        />
      )}

      {resetTarget && (
        <ResetPasswordModal
          target={resetTarget}
          onClose={() => setResetTarget(null)}
          onDone={() => {
            setNotice(`已重置 ${resetTarget.username} 的密码。`);
            setResetTarget(null);
          }}
        />
      )}
    </div>
  );
}

function CreateUserModal({ onClose, onCreated }: { onClose: () => void; onCreated: (u: AdminUser) => void }) {
  const [username, setUsername] = useState("");
  const [firstName, setFirstName] = useState("");
  const [role, setRole] = useState<Role>("student");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      const created = await createAdminUser({
        username: username.trim(), first_name: firstName.trim(), role, password,
      });
      onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建账号失败。");
      setBusy(false);
    }
  }

  return (
    <div className="mt-mask" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mt-modal cs-modal" role="dialog" aria-modal="true" aria-label="新建账号" style={{ position: "relative" }}>
        <button className="mt-close" aria-label="关闭" onClick={onClose}>×</button>
        <h2>新建账号</h2>
        <form onSubmit={e => void submit(e)}>
          <div className="cs-field">
            <label htmlFor="au-user">用户名</label>
            <input id="au-user" className="cs-input" value={username} onChange={e => setUsername(e.target.value)} required autoComplete="off" />
          </div>
          <div className="cs-field">
            <label htmlFor="au-name">姓名（可选）</label>
            <input id="au-name" className="cs-input" value={firstName} onChange={e => setFirstName(e.target.value)} />
          </div>
          <div className="cs-field">
            <label htmlFor="au-role">角色</label>
            <select id="au-role" className="cs-input" value={role} onChange={e => setRole(e.target.value as Role)}>
              <option value="student">学生</option>
              <option value="teacher">教师</option>
            </select>
          </div>
          <div className="cs-field">
            <label htmlFor="au-pass">初始密码</label>
            <input id="au-pass" className="cs-input" type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="new-password" />
          </div>
          {error && <p className="cs-msg cs-msg--error" role="alert">{error}</p>}
          <button className="mt-btn mt-btn-solid" type="submit" disabled={busy}>{busy ? "创建中…" : "创建账号"}</button>
        </form>
      </div>
    </div>
  );
}

function ResetPasswordModal({ target, onClose, onDone }: { target: AdminUser; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      await resetAdminUserPassword(target.id, password);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置密码失败。");
      setBusy(false);
    }
  }

  return (
    <div className="mt-mask" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mt-modal cs-modal" role="dialog" aria-modal="true" aria-label="重置密码" style={{ position: "relative" }}>
        <button className="mt-close" aria-label="关闭" onClick={onClose}>×</button>
        <h2>重置密码 · {target.username}</h2>
        <form onSubmit={e => void submit(e)}>
          <div className="cs-field">
            <label htmlFor="au-reset-pw">新密码</label>
            <input id="au-reset-pw" className="cs-input" type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="new-password" />
          </div>
          {error && <p className="cs-msg cs-msg--error" role="alert">{error}</p>}
          <button className="mt-btn mt-btn-solid" type="submit" disabled={busy}>{busy ? "提交中…" : "确认重置"}</button>
        </form>
      </div>
    </div>
  );
}
