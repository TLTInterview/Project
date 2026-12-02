import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderKanban, Plus, Search, Users } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar, Empty, HealthBadge, Modal, Progress, Spinner, useToast } from '../components/ui';
import { errorMessage, get, post, qs } from '../lib/api';
import { useMe } from '../lib/auth';
import { fmtDate, PRIORITIES, PRIORITY_LABEL, STATUS_LABEL, STATUSES } from '../lib/format';
import type { Person, Priority, ProjectStatus, ProjectSummary } from '../lib/types';

export function ProjectsPage() {
  const me = useMe();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const { data, isLoading } = useQuery({
    queryKey: ['projects', { q, status }],
    queryFn: () => get<ProjectSummary[]>(`/projects${qs({ q, status })}`),
    placeholderData: (prev) => prev,
  });

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Projects</div>
          <h1 className="page-title">{me.role === 'ADMIN' ? 'All projects' : me.role === 'TEAM_LEAD' ? 'Projects you lead' : 'Your projects'}</h1>
          <p className="page-sub">
            {me.role === 'EMPLOYEE'
              ? 'Projects you have been added to. You’ll see new ones here as soon as a Team Lead adds you.'
              : 'Open a project to manage its board, team and details.'}
          </p>
        </div>
        {me.role === 'ADMIN' && (
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Plus size={16} /> New project
          </button>
        )}
      </div>

      <div className="row row-wrap" style={{ marginBottom: 16 }}>
        <div style={{ position: 'relative', width: 280 }}>
          <Search size={15} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--ink-4)' }} />
          <input className="input" style={{ paddingLeft: 34 }} placeholder="Search name, code or client" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="select" style={{ width: 180 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">All except archived</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
          <option value="ALL">Everything</option>
        </select>
      </div>

      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <div className="card">
          <Empty icon={<FolderKanban size={20} />} title="No projects found">
            {me.role === 'ADMIN' ? 'Create a project and assign a Team Lead to get started.' : 'Nothing matches the current filters.'}
          </Empty>
        </div>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          {data.map((p) => (
            <Link key={p.id} to={`/projects/${p.id}`} className="option">
              <span className="option-icon">
                <FolderKanban size={18} />
              </span>
              <div className="grow">
                <div className="option-title">
                  {p.name} <span className="badge">{p.code}</span>
                  <span className="badge info">{STATUS_LABEL[p.status]}</span>
                  <HealthBadge health={p.health} />
                </div>
                <div className="option-desc">{p.description || p.client || 'No description'}</div>
                <div className="row row-wrap small muted" style={{ marginTop: 10, gap: 16 }}>
                  <span className="row">
                    <Avatar person={p.lead} /> {p.lead.name}
                  </span>
                  <span className="row">
                    <Users size={14} /> {p._count.members} member{p._count.members === 1 ? '' : 's'}
                  </span>
                  {p.targetEndDate && <span>Target {fmtDate(p.targetEndDate, { day: 'numeric', month: 'short', year: 'numeric' })}</span>}
                  <span>{PRIORITY_LABEL[p.priority]} priority</span>
                </div>
              </div>
              <div style={{ width: 160, flex: 'none' }}>
                <div className="row between small" style={{ marginBottom: 6 }}>
                  <span className="muted">
                    {p.stats.done}/{p.stats.total} tasks
                  </span>
                  <b className="mono">{p.stats.progress}%</b>
                </div>
                <Progress value={p.stats.progress} />
              </div>
            </Link>
          ))}
        </div>
      )}
      {creating && <CreateProjectModal onClose={() => setCreating(false)} />}
    </div>
  );
}

function CreateProjectModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const leads = useQuery({ queryKey: ['directory', 'TEAM_LEAD'], queryFn: () => get<Person[]>('/users/directory?role=TEAM_LEAD') });
  const [form, setForm] = useState({
    name: '',
    code: '',
    leadId: '',
    client: '',
    description: '',
    priority: 'MEDIUM' as Priority,
    status: 'PLANNING' as ProjectStatus,
    startDate: '',
    targetEndDate: '',
    tags: '',
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const create = useMutation({
    mutationFn: () =>
      post<{ id: string }>('/projects', {
        ...form,
        startDate: form.startDate || null,
        targetEndDate: form.targetEndDate || null,
        tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      }),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ['projects'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast('Project created. The Team Lead has been notified.');
      navigate(`/projects/${p.id}/overview`);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <Modal
      title="New project"
      eyebrow="Step 1 · Create and assign"
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" form="create-project" disabled={create.isPending}>
            {create.isPending ? 'Creating…' : 'Create project'}
          </button>
        </>
      }
    >
      <form id="create-project" className="form-grid" onSubmit={submit}>
        {create.error && <div className="alert bad full">{errorMessage(create.error)}</div>}
        <label className="field">
          <span className="label">Project name</span>
          <input className="input" value={form.name} onChange={set('name')} required maxLength={160} autoFocus />
        </label>
        <label className="field">
          <span className="label">Code</span>
          <input className="input" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') }))} required maxLength={10} placeholder="e.g. PORTAL" />
          <span className="help">Prefix for task IDs, e.g. PORTAL-12.</span>
        </label>
        <label className="field">
          <span className="label">Team Lead</span>
          <select className="select" value={form.leadId} onChange={set('leadId')} required>
            <option value="">Select a Team Lead…</option>
            {leads.data?.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          {leads.data && !leads.data.length && <span className="help">No active Team Leads yet. Create one under Users.</span>}
        </label>
        <label className="field">
          <span className="label">Client or stakeholder</span>
          <input className="input" value={form.client} onChange={set('client')} maxLength={160} />
        </label>
        <label className="field">
          <span className="label">Priority</span>
          <select className="select" value={form.priority} onChange={set('priority')}>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">Status</span>
          <select className="select" value={form.status} onChange={set('status')}>
            {STATUSES.filter((s) => s !== 'ARCHIVED').map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">Start date</span>
          <input className="input" type="date" value={form.startDate} onChange={set('startDate')} />
        </label>
        <label className="field">
          <span className="label">Target end date</span>
          <input className="input" type="date" value={form.targetEndDate} onChange={set('targetEndDate')} min={form.startDate || undefined} />
        </label>
        <label className="field full">
          <span className="label">Description</span>
          <textarea className="textarea" value={form.description} onChange={set('description')} />
        </label>
        <label className="field full">
          <span className="label">Tags</span>
          <input className="input" value={form.tags} onChange={set('tags')} placeholder="Comma separated" />
        </label>
      </form>
    </Modal>
  );
}
