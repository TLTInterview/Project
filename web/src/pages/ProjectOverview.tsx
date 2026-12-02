import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Crown, Pencil, Trash2, UserMinus, UserPlus } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar, Modal, Progress, useToast } from '../components/ui';
import { del, errorMessage, get, patch, post, put } from '../lib/api';
import { dateOnly, fmtDate, PRIORITIES, PRIORITY_LABEL, STATUS_LABEL, STATUSES } from '../lib/format';
import type { Person, Priority, ProjectDetail, ProjectStatus } from '../lib/types';
import { useProject } from './ProjectLayout';

export function ProjectOverviewPage() {
  const project = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [changingLead, setChangingLead] = useState(false);
  const { canManage, isAdmin } = project.permissions;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['project', project.id] });
    qc.invalidateQueries({ queryKey: ['projects'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const onError = (e: unknown) => toast(errorMessage(e), 'bad');

  const removeMember = useMutation({
    mutationFn: (userId: string) => del<{ unassignedTasks: number }>(`/projects/${project.id}/members/${userId}`),
    onSuccess: (r) => {
      refresh();
      qc.invalidateQueries({ queryKey: ['tasks', project.id] });
      toast(r.unassignedTasks ? `Member removed. ${r.unassignedTasks} open task(s) are now flagged for reassignment.` : 'Member removed.');
    },
    onError,
  });
  const setArchived = useMutation({
    mutationFn: (archived: boolean) => patch(`/projects/${project.id}`, { status: archived ? 'ARCHIVED' : 'ACTIVE' }),
    onSuccess: refresh,
    onError,
  });
  const remove = useMutation({
    mutationFn: () => del(`/projects/${project.id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      toast('Project deleted.');
      navigate('/projects');
    },
    onError,
  });

  const details: [string, string][] = [
    ['Client / stakeholder', project.client || '—'],
    ['Priority', PRIORITY_LABEL[project.priority]],
    ['Status', STATUS_LABEL[project.status]],
    ['Start date', project.startDate ? fmtDate(project.startDate, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'],
    ['Target end date', project.targetEndDate ? fmtDate(project.targetEndDate, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'],
  ];

  return (
    <div className="page" style={{ paddingTop: 0 }}>
      <div className="grid grid-3">
        <div className="span-2 stack">
          <section className="card">
            <div className="card-head">
              <div className="section-title">Project details</div>
              {canManage && (
                <button className="btn sm" onClick={() => setEditing(true)}>
                  <Pencil size={14} /> Edit
                </button>
              )}
            </div>
            <div className="card-body stack">
              <p style={{ margin: 0, whiteSpace: 'pre-wrap' }} className={project.description ? '' : 'muted'}>
                {project.description || 'No description yet.'}
              </p>
              <div className="props" style={{ marginBottom: 0 }}>
                {details.map(([k, v]) => (
                  <FragmentRow key={k} label={k} value={v} />
                ))}
                <span className="label">Tags</span>
                <div className="row row-wrap" style={{ gap: 4 }}>
                  {project.tags.length ? project.tags.map((t) => <span key={t} className="badge">{t}</span>) : <span className="muted">—</span>}
                </div>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <div className="section-title">Progress</div>
              <span className="small muted">
                {project.stats.done} of {project.stats.total} tasks in the last column
              </span>
            </div>
            <div className="card-body">
              <div className="row">
                <div className="grow">
                  <Progress value={project.stats.progress} />
                </div>
                <b className="mono">{project.stats.progress}%</b>
              </div>
              <div className="row small muted" style={{ marginTop: 10, gap: 16 }}>
                <span>{project.stats.open} open</span>
                <span style={project.stats.overdue ? { color: 'var(--bad)', fontWeight: 600 } : undefined}>{project.stats.overdue} overdue</span>
              </div>
            </div>
          </section>

          {isAdmin && (
            <section className="card">
              <div className="card-head">
                <div className="section-title">Admin actions</div>
              </div>
              <div className="card-body row row-wrap">
                {project.status === 'ARCHIVED' ? (
                  <button className="btn" onClick={() => setArchived.mutate(false)} disabled={setArchived.isPending}>
                    <ArchiveRestore size={15} /> Restore project
                  </button>
                ) : (
                  <button className="btn" onClick={() => confirm('Archive this project? It will be hidden from default lists.') && setArchived.mutate(true)} disabled={setArchived.isPending}>
                    <Archive size={15} /> Archive project
                  </button>
                )}
                <button className="btn danger" onClick={() => confirm(`Delete ${project.code}? It can be restored from the database by an administrator.`) && remove.mutate()}>
                  <Trash2 size={15} /> Delete project
                </button>
              </div>
            </section>
          )}
        </div>

        <section className="card" style={{ alignSelf: 'start' }}>
          <div className="card-head">
            <div className="section-title">Team</div>
            {canManage && (
              <button className="btn sm" onClick={() => setAdding(true)}>
                <UserPlus size={14} /> Add
              </button>
            )}
          </div>
          <div className="card-body stack" style={{ gap: 12 }}>
            <div className="row">
              <Avatar person={project.lead} size="lg" />
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{project.lead.name}</div>
                <div className="row small muted">
                  <Crown size={12} /> Team Lead {project.lead.isActive === false && <span className="badge bad">Deactivated</span>}
                </div>
              </div>
              {isAdmin && (
                <button className="btn ghost sm" onClick={() => setChangingLead(true)}>
                  Change
                </button>
              )}
            </div>
            <div className="menu-sep" />
            {!project.members.length && <div className="muted small">No members yet. {canManage ? 'Add employees to give them access.' : ''}</div>}
            {project.members.map((m) => (
              <div key={m.id} className="row">
                <Avatar person={m} size="lg" />
                <div className="grow">
                  <div style={{ fontWeight: 600 }}>{m.name}</div>
                  <div className="small muted">
                    Added {fmtDate(m.addedAt)} {m.isActive === false && <span className="badge bad">Deactivated</span>}
                  </div>
                </div>
                {canManage && (
                  <button
                    className="icon-btn"
                    title="Remove from project"
                    aria-label={`Remove ${m.name}`}
                    onClick={() => confirm(`Remove ${m.name}? They lose access immediately and their open tasks become unassigned.`) && removeMember.mutate(m.id)}
                  >
                    <UserMinus size={16} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
      {editing && <EditProjectModal project={project} onClose={() => setEditing(false)} onSaved={refresh} />}
      {adding && <AddMembersModal project={project} onClose={() => setAdding(false)} onSaved={refresh} />}
      {changingLead && <ChangeLeadModal project={project} onClose={() => setChangingLead(false)} onSaved={refresh} />}
    </div>
  );
}

function FragmentRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <span className="label">{label}</span>
      <span>{value}</span>
    </>
  );
}

function EditProjectModal({ project, onClose, onSaved }: { project: ProjectDetail; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: project.name,
    client: project.client,
    description: project.description,
    priority: project.priority as Priority,
    status: project.status as ProjectStatus,
    startDate: dateOnly(project.startDate),
    targetEndDate: dateOnly(project.targetEndDate),
    tags: project.tags.join(', '),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () =>
      patch(`/projects/${project.id}`, {
        ...form,
        startDate: form.startDate || null,
        targetEndDate: form.targetEndDate || null,
        tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });
  const statuses = project.permissions.isAdmin ? STATUSES : STATUSES.filter((s) => s !== 'ARCHIVED' || project.status === 'ARCHIVED');
  return (
    <Modal
      title="Edit project"
      eyebrow={project.code}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" form="edit-project" disabled={save.isPending}>Save changes</button>
        </>
      }
    >
      <form id="edit-project" className="form-grid" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
        {save.error && <div className="alert bad full">{errorMessage(save.error)}</div>}
        <label className="field full"><span className="label">Name</span><input className="input" value={form.name} onChange={set('name')} required maxLength={160} /></label>
        <label className="field"><span className="label">Client or stakeholder</span><input className="input" value={form.client} onChange={set('client')} maxLength={160} /></label>
        <label className="field">
          <span className="label">Priority</span>
          <select className="select" value={form.priority} onChange={set('priority')}>
            {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="label">Status</span>
          <select className="select" value={form.status} onChange={set('status')} disabled={!project.permissions.isAdmin && project.status === 'ARCHIVED'}>
            {statuses.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </label>
        <span />
        <label className="field"><span className="label">Start date</span><input className="input" type="date" value={form.startDate} onChange={set('startDate')} /></label>
        <label className="field"><span className="label">Target end date</span><input className="input" type="date" value={form.targetEndDate} onChange={set('targetEndDate')} /></label>
        <label className="field full"><span className="label">Description</span><textarea className="textarea" value={form.description} onChange={set('description')} /></label>
        <label className="field full"><span className="label">Tags</span><input className="input" value={form.tags} onChange={set('tags')} placeholder="Comma separated" /></label>
      </form>
    </Modal>
  );
}

function AddMembersModal({ project, onClose, onSaved }: { project: ProjectDetail; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { data: employees } = useQuery({ queryKey: ['directory', 'EMPLOYEE'], queryFn: () => get<Person[]>('/users/directory?role=EMPLOYEE') });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  const memberIds = new Set(project.members.map((m) => m.id));
  const candidates = (employees ?? []).filter((e) => !memberIds.has(e.id) && e.name.toLowerCase().includes(filter.toLowerCase()));
  const add = useMutation({
    mutationFn: () => post<{ added: number }>(`/projects/${project.id}/members`, { userIds: [...selected] }),
    onSuccess: (r) => {
      toast(`${r.added} member${r.added === 1 ? '' : 's'} added and notified.`);
      onSaved();
      onClose();
    },
  });
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Modal
      title="Add employees"
      eyebrow="Step 2 · Build the team"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!selected.size || add.isPending} onClick={() => add.mutate()}>
            Add {selected.size || ''} {selected.size === 1 ? 'person' : 'people'}
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        {add.error && <div className="alert bad">{errorMessage(add.error)}</div>}
        <input className="input" placeholder="Filter by name" value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus />
        <div className="stack" style={{ gap: 8, maxHeight: 340, overflowY: 'auto' }}>
          {!candidates.length && <div className="muted small">No more active employees to add.</div>}
          {candidates.map((e) => (
            <label key={e.id} className="option" style={{ padding: '10px 14px', cursor: 'pointer', alignItems: 'center', borderColor: selected.has(e.id) ? 'var(--link)' : undefined }}>
              <input type="checkbox" checked={selected.has(e.id)} onChange={() => toggle(e.id)} />
              <Avatar person={e} />
              <div className="grow">
                <div style={{ fontWeight: 600 }}>{e.name}</div>
                <div className="small muted">{e.email}</div>
              </div>
            </label>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function ChangeLeadModal({ project, onClose, onSaved }: { project: ProjectDetail; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { data: leads } = useQuery({ queryKey: ['directory', 'TEAM_LEAD'], queryFn: () => get<Person[]>('/users/directory?role=TEAM_LEAD') });
  const [leadId, setLeadId] = useState(project.leadId);
  const save = useMutation({
    mutationFn: () => put(`/projects/${project.id}/lead`, { leadId }),
    onSuccess: () => {
      toast('Team Lead changed. The previous lead no longer has access.');
      onSaved();
      onClose();
    },
  });
  return (
    <Modal
      title="Change Team Lead"
      eyebrow={project.code}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={leadId === project.leadId || save.isPending} onClick={() => save.mutate()}>Reassign</button>
        </>
      }
    >
      <div className="stack">
        {save.error && <div className="alert bad">{errorMessage(save.error)}</div>}
        <div className="alert info">The current lead, {project.lead.name}, will lose access to this project. Tasks and history stay as they are.</div>
        <select className="select" value={leadId} onChange={(e) => setLeadId(e.target.value)}>
          {!leads?.some((l) => l.id === project.leadId) && <option value={project.leadId}>{project.lead.name} (current)</option>}
          {leads?.map((l) => (
            <option key={l.id} value={l.id}>{l.name}{l.id === project.leadId ? ' (current)' : ''}</option>
          ))}
        </select>
      </div>
    </Modal>
  );
}
