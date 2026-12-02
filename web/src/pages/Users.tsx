import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock, Pencil, Plus, Search, UserCheck, UserX } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { Avatar, Empty, Modal, Spinner, useToast } from '../components/ui';
import { errorMessage, get, patch, post, qs } from '../lib/api';
import { useMe } from '../lib/auth';
import { fmtDate, ROLE_LABEL, timeAgo } from '../lib/format';
import type { AdminUser, Role } from '../lib/types';

const ROLES: Role[] = ['ADMIN', 'TEAM_LEAD', 'EMPLOYEE'];

function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%';
  const bytes = crypto.getRandomValues(new Uint32Array(14));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

export function UsersPage() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [modal, setModal] = useState<{ kind: 'create' } | { kind: 'edit' | 'reset'; user: AdminUser } | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['users', q, role], queryFn: () => get<AdminUser[]>(`/users${qs({ q, role })}`), placeholderData: (p) => p });
  const refresh = () => qc.invalidateQueries({ queryKey: ['users'] });
  const onError = (e: unknown) => toast(errorMessage(e), 'bad');

  const setActive = useMutation({
    mutationFn: (v: { id: string; isActive: boolean }) => patch(`/users/${v.id}`, { isActive: v.isActive }),
    onSuccess: (_d, v) => {
      refresh();
      toast(v.isActive ? 'User reactivated.' : 'User deactivated and signed out. Their history is kept.');
    },
    onError,
  });
  const unlock = useMutation({ mutationFn: (id: string) => post(`/users/${id}/unlock`), onSuccess: () => { refresh(); toast('Account unlocked.'); }, onError });

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Administration</div>
          <h1 className="page-title">Users & roles</h1>
          <p className="page-sub">Each person has exactly one role. Deactivated users can’t sign in, but their tasks, comments and time stay in history.</p>
        </div>
        <button className="btn primary" onClick={() => setModal({ kind: 'create' })}><Plus size={16} /> New user</button>
      </div>
      <div className="row row-wrap" style={{ marginBottom: 16 }}>
        <div style={{ position: 'relative', width: 280 }}>
          <Search size={15} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--ink-4)' }} />
          <input className="input" style={{ paddingLeft: 34 }} placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="select" style={{ width: 180 }} value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role">
          <option value="">All roles</option>
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select>
      </div>
      <section className="card">
        {isLoading ? (
          <Spinner />
        ) : !data?.length ? (
          <Empty title="No users found" />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Status</th>
                <th>Projects</th>
                <th>Last sign-in</th>
                <th className="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.map((u) => {
                const locked = u.lockedUntil && new Date(u.lockedUntil) > new Date();
                return (
                  <tr key={u.id} style={u.isActive ? undefined : { opacity: 0.6 }}>
                    <td>
                      <div className="row">
                        <Avatar person={u} />
                        <div>
                          <div style={{ fontWeight: 600 }}>{u.name}{u.id === me.id && <span className="muted small"> (you)</span>}</div>
                          <div className="small muted">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td><span className={`badge ${u.role === 'ADMIN' ? 'dark' : u.role === 'TEAM_LEAD' ? 'info' : ''}`}>{ROLE_LABEL[u.role]}</span></td>
                    <td>
                      <div className="row row-wrap" style={{ gap: 4 }}>
                        {u.isActive ? <span className="badge good"><UserCheck size={10} /> Active</span> : <span className="badge bad"><UserX size={10} /> Deactivated</span>}
                        {locked && <span className="badge warn"><Lock size={10} /> Locked</span>}
                        {u.mustChangePassword && <span className="badge">Temp password</span>}
                      </div>
                    </td>
                    <td className="small">
                      {u.role === 'TEAM_LEAD' ? `Leads ${u._count.ledProjects}` : u.role === 'EMPLOYEE' ? `Member of ${u._count.memberships}` : 'All'}
                    </td>
                    <td className="small muted" title={u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : undefined}>
                      {u.lastLoginAt ? timeAgo(u.lastLoginAt) : `Never (created ${fmtDate(u.createdAt)})`}
                    </td>
                    <td className="num nowrap">
                      {locked && <button className="btn ghost sm" onClick={() => unlock.mutate(u.id)}><Lock size={13} /> Unlock</button>}
                      <button className="icon-btn" title="Edit" aria-label={`Edit ${u.name}`} onClick={() => setModal({ kind: 'edit', user: u })}><Pencil size={15} /></button>
                      <button className="icon-btn" title="Reset password" aria-label={`Reset password for ${u.name}`} onClick={() => setModal({ kind: 'reset', user: u })}><KeyRound size={15} /></button>
                      {u.id !== me.id && (
                        <button
                          className="icon-btn"
                          title={u.isActive ? 'Deactivate' : 'Reactivate'}
                          aria-label={u.isActive ? `Deactivate ${u.name}` : `Reactivate ${u.name}`}
                          onClick={() => (!u.isActive || confirm(`Deactivate ${u.name}? They will be signed out immediately.`)) && setActive.mutate({ id: u.id, isActive: !u.isActive })}
                        >
                          {u.isActive ? <UserX size={15} /> : <UserCheck size={15} />}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {modal?.kind === 'create' && <UserModal onClose={() => setModal(null)} onSaved={refresh} />}
      {modal?.kind === 'edit' && <UserModal user={modal.user} onClose={() => setModal(null)} onSaved={refresh} />}
      {modal?.kind === 'reset' && <ResetModal user={modal.user} onClose={() => setModal(null)} onSaved={refresh} />}
    </div>
  );
}

function UserModal({ user, onClose, onSaved }: { user?: AdminUser; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: user?.name ?? '', email: user?.email ?? '', role: (user?.role ?? 'EMPLOYEE') as Role, password: user ? '' : tempPassword() });
  const save = useMutation({
    mutationFn: () => (user ? patch(`/users/${user.id}`, { name: form.name, email: form.email, role: form.role }) : post('/users', form)),
    onSuccess: () => {
      toast(user ? 'User updated.' : 'User created. Share the temporary password with them securely.');
      onSaved();
      if (user) onClose();
    },
  });
  const created = !user && save.isSuccess;
  return (
    <Modal
      title={user ? `Edit ${user.name}` : 'New user'}
      eyebrow="Users"
      onClose={onClose}
      footer={
        created ? (
          <button className="btn primary" onClick={onClose}>Done</button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" form="user-form" disabled={save.isPending}>{user ? 'Save' : 'Create user'}</button>
          </>
        )
      }
    >
      {created ? (
        <div className="stack">
          <div className="alert info">Account created for <b>{form.email}</b>. They will be asked to choose a new password at first sign-in.</div>
          <label className="field">
            <span className="label">Temporary password</span>
            <input className="input mono" readOnly value={form.password} onFocus={(e) => e.target.select()} />
          </label>
        </div>
      ) : (
        <form id="user-form" className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
          {save.error && <div className="alert bad">{errorMessage(save.error)}</div>}
          <label className="field"><span className="label">Full name</span><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={120} autoFocus /></label>
          <label className="field"><span className="label">Email</span><input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
          <div className="field">
            <span className="label">Role</span>
            <div className="stack" style={{ gap: 8 }}>
              {ROLES.map((r) => (
                <label key={r} className="option" style={{ padding: '10px 14px', cursor: 'pointer', alignItems: 'center', borderColor: form.role === r ? 'var(--link)' : undefined }}>
                  <input type="radio" name="role" checked={form.role === r} onChange={() => setForm({ ...form, role: r })} />
                  <div>
                    <div className="option-title" style={{ fontSize: 14 }}>{ROLE_LABEL[r]}</div>
                    <div className="option-desc">
                      {r === 'ADMIN' ? 'Full access: users, all projects, assignments.' : r === 'TEAM_LEAD' ? 'Manages the projects they are assigned to lead.' : 'Works on tasks in projects they are a member of.'}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          </div>
          {!user && (
            <label className="field">
              <span className="label">Temporary password</span>
              <div className="row">
                <input className="input mono" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={10} />
                <button type="button" className="btn" onClick={() => setForm({ ...form, password: tempPassword() })}>Generate</button>
              </div>
            </label>
          )}
        </form>
      )}
    </Modal>
  );
}

function ResetModal({ user, onClose, onSaved }: { user: AdminUser; onClose: () => void; onSaved: () => void }) {
  const [password, setPassword] = useState(tempPassword);
  const reset = useMutation({ mutationFn: () => post(`/users/${user.id}/reset-password`, { password }), onSuccess: onSaved });
  return (
    <Modal
      title="Reset password"
      eyebrow={user.name}
      onClose={onClose}
      footer={
        reset.isSuccess ? (
          <button className="btn primary" onClick={onClose}>Done</button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" onClick={() => reset.mutate()} disabled={password.length < 10 || reset.isPending}>Reset password</button>
          </>
        )
      }
    >
      <div className="stack">
        {reset.error && <div className="alert bad">{errorMessage(reset.error)}</div>}
        {reset.isSuccess ? (
          <div className="alert info">Password reset. {user.name} has been signed out and must choose a new password at next sign-in.</div>
        ) : (
          <div className="help">Sets a temporary password, unlocks the account and signs the user out everywhere.</div>
        )}
        <label className="field">
          <span className="label">Temporary password</span>
          <div className="row">
            <input className="input mono" value={password} readOnly={reset.isSuccess} onChange={(e) => setPassword(e.target.value)} onFocus={(e) => e.target.select()} />
            {!reset.isSuccess && <button type="button" className="btn" onClick={() => setPassword(tempPassword())}>Generate</button>}
          </div>
        </label>
      </div>
    </Modal>
  );
}
