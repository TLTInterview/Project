import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, AtSign, CalendarClock, CheckSquare, Clock, FolderKanban, UserX } from 'lucide-react';
import { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar, Empty, HealthBadge, PriorityTag, Progress, Spinner } from '../components/ui';
import { get } from '../lib/api';
import { useMe } from '../lib/auth';
import { fmtDate, hours, isOverdue, ROLE_LABEL, STATUS_LABEL, STATUSES, timeAgo } from '../lib/format';
import type { Health, Notification, Priority, ProjectStats, ProjectStatus, Role } from '../lib/types';

interface DashProject {
  id: string;
  code: string;
  name: string;
  status: ProjectStatus;
  targetEndDate: string | null;
  lead: { id: string; name: string };
  stats: ProjectStats;
  health: Health;
  estimateMinutes?: number;
  loggedMinutes?: number;
}
interface DashTask {
  id: string;
  number: number;
  title: string;
  dueDate: string | null;
  priority: Priority;
  projectId: string;
  project: { code: string; name: string };
  column: { name: string };
  assignee: { id: string; name: string } | null;
}
interface ManagerDash {
  role: 'ADMIN' | 'TEAM_LEAD';
  totals: { projects: number; openTasks: number; overdueTasks: number; unassignedTasks: number; minutesThisWeek: number };
  health: Record<Health, number>;
  projectsByStatus: Partial<Record<ProjectStatus, number>>;
  overdueProjects: DashProject[];
  projects: DashProject[];
  tasksByStatus: { name: string; count: number }[];
  overdueTasks: DashTask[];
  dueSoonTasks: DashTask[];
  workload: { user: { id: string; name: string; role: Role }; openTasks: number; minutesThisWeek: number }[];
}
interface EmployeeDash {
  role: 'EMPLOYEE';
  totals: { projects: number; openTasks: number; overdueTasks: number };
  projects: DashProject[];
  openTasks: DashTask[];
  overdue: DashTask[];
  dueSoon: DashTask[];
  mentions: Notification[];
  week: { days: { date: string; minutes: number }[]; minutes: number };
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

function Stat({ label, value, foot, icon }: { label: string; value: ReactNode; foot?: ReactNode; icon: ReactNode }) {
  return (
    <div className="card stat">
      <div className="stat-label">
        {icon} {label}
      </div>
      <div className="stat-value">{value}</div>
      {foot && <div className="stat-foot">{foot}</div>}
    </div>
  );
}

function Panel({ title, action, children, pad = true }: { title: string; action?: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <section className="card">
      <div className="card-head">
        <div className="section-title">{title}</div>
        {action}
      </div>
      <div className={pad ? 'card-body' : ''}>{children}</div>
    </section>
  );
}

function TaskList({ tasks, empty }: { tasks: DashTask[]; empty: string }) {
  if (!tasks.length) return <Empty title={empty} />;
  return (
    <div className="timeline">
      {tasks.map((t) => (
        <Link key={t.id} to={`/projects/${t.projectId}/board?task=${t.id}`} className="timeline-item" style={{ color: 'inherit', textDecoration: 'none' }}>
          <div className="grow">
            <div className="task-ref">
              {t.project.code}-{t.number} · {t.column.name}
            </div>
            <div style={{ fontWeight: 600 }}>{t.title}</div>
          </div>
          <div className="row">
            <PriorityTag priority={t.priority} />
            {t.dueDate && <span className={`small nowrap due ${isOverdue(t.dueDate) ? 'overdue' : ''}`}>{fmtDate(t.dueDate)}</span>}
            {t.assignee !== undefined && <Avatar person={t.assignee} />}
          </div>
        </Link>
      ))}
    </div>
  );
}

function TaskGroup({ label, tasks, empty, tone }: { label: string; tasks: DashTask[]; empty: string; tone?: 'bad' }) {
  return (
    <div style={{ marginTop: 12 }}>
      <div className="row small" style={{ fontWeight: 700, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '0.06em', fontSize: 11 }}>
        {label}
        <span className={`badge ${tasks.length && tone ? tone : ''}`}>{tasks.length}</span>
      </div>
      {tasks.length ? <TaskList tasks={tasks} empty="" /> : <div className="small muted" style={{ padding: '8px 0 4px' }}>{empty}</div>}
    </div>
  );
}

/** Single-series horizontal bars (one hue, value in text ink, hover tooltip). */
function HBars({ rows, unit = '' }: { rows: { label: string; value: number }[]; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <Empty title="No data yet" />;
  return (
    <div className="hbars">
      {rows.map((r) => (
        <div key={r.label} className="hbar has-tip">
          <span className="tip">
            {r.label}: {r.value}
            {unit}
          </span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--ink-2)' }}>{r.label}</span>
          <div className="hbar-track">
            <div className="hbar-fill" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
          <span className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
            {r.value}
          </span>
        </div>
      ))}
    </div>
  );
}

function ProjectTable({ projects, showHours }: { projects: DashProject[]; showHours?: boolean }) {
  const navigate = useNavigate();
  if (!projects.length) return <Empty icon={<FolderKanban size={20} />} title="No projects yet" />;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Project</th>
          <th>Lead</th>
          <th style={{ width: 180 }}>Progress</th>
          <th>Health</th>
          {showHours && <th className="num">Logged / est.</th>}
          <th className="num">Target</th>
        </tr>
      </thead>
      <tbody>
        {projects.map((p) => (
          <tr key={p.id} className="clickable" onClick={() => navigate(`/projects/${p.id}`)}>
            <td>
              <div style={{ fontWeight: 600 }}>{p.name}</div>
              <div className="row small muted">
                <span className="badge">{p.code}</span> {STATUS_LABEL[p.status]}
              </div>
            </td>
            <td>
              <div className="row">
                <Avatar person={p.lead} /> <span className="small">{p.lead.name}</span>
              </div>
            </td>
            <td>
              <div className="row">
                <div className="grow">
                  <Progress value={p.stats.progress} title={`${p.stats.done} of ${p.stats.total} tasks done`} />
                </div>
                <span className="small mono" style={{ width: 36, textAlign: 'right' }}>
                  {p.stats.progress}%
                </span>
              </div>
            </td>
            <td>
              <HealthBadge health={p.health} />
            </td>
            {showHours && (
              <td className="num small">
                {hours(p.loggedMinutes)} / {hours(p.estimateMinutes)}
              </td>
            )}
            <td className="num small nowrap">{p.targetEndDate ? fmtDate(p.targetEndDate, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function DashboardPage() {
  const me = useMe();
  const { data, isLoading } = useQuery({ queryKey: ['dashboard'], queryFn: () => get<ManagerDash | EmployeeDash>('/dashboard') });

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">{ROLE_LABEL[me.role]} dashboard</div>
          <h1 className="page-title">
            {greeting()}, {me.name.split(' ')[0]}
          </h1>
          <p className="page-sub">
            {me.role === 'ADMIN'
              ? 'Everything happening across the organisation’s projects.'
              : me.role === 'TEAM_LEAD'
                ? 'How the projects you lead are tracking.'
                : 'Your tasks, deadlines and hours at a glance.'}
          </p>
        </div>
      </div>
      {isLoading || !data ? <Spinner /> : data.role === 'EMPLOYEE' ? <EmployeeView d={data} /> : <ManagerView d={data} isAdmin={data.role === 'ADMIN'} />}
    </div>
  );
}

function ManagerView({ d, isAdmin }: { d: ManagerDash; isAdmin: boolean }) {
  return (
    <div className="stack">
      <div className="grid grid-4">
        <Stat icon={<FolderKanban size={14} />} label="Active projects" value={d.totals.projects} foot={`${d.health.AT_RISK} at risk · ${d.health.DELAYED} delayed`} />
        <Stat icon={<CheckSquare size={14} />} label="Open tasks" value={d.totals.openTasks} foot={d.totals.unassignedTasks ? `${d.totals.unassignedTasks} unassigned` : 'All assigned'} />
        <Stat icon={<AlertTriangle size={14} />} label="Overdue tasks" value={d.totals.overdueTasks} foot="Past due and not done" />
        <Stat icon={<Clock size={14} />} label="Logged this week" value={hours(d.totals.minutesThisWeek)} foot="Since Monday" />
      </div>

      {isAdmin && (
        <div className="card card-pad row row-wrap" style={{ gap: 20 }}>
          <span className="section-title">Projects by status</span>
          {STATUSES.map((s) => (
            <span key={s} className="row small">
              <span className="badge">{STATUS_LABEL[s]}</span>
              <b className="mono">{d.projectsByStatus[s] ?? 0}</b>
            </span>
          ))}
        </div>
      )}

      <Panel title={isAdmin ? 'All projects' : 'Your projects'} pad={false}>
        <ProjectTable projects={d.projects} showHours />
      </Panel>

      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <Panel title="Tasks by status">
          <HBars rows={d.tasksByStatus.map((r) => ({ label: r.name, value: r.count }))} unit=" tasks" />
        </Panel>
        <Panel title="Needs attention" pad={false}>
          {!d.overdueTasks.length && !d.dueSoonTasks.length ? (
            <Empty icon={<CalendarClock size={20} />} title="Nothing overdue or due this week" />
          ) : (
            <div style={{ padding: '4px 20px 8px' }}>
              <TaskGroup label="Overdue" tone="bad" tasks={d.overdueTasks} empty="Nothing overdue" />
              <TaskGroup label="Due in the next 7 days" tasks={d.dueSoonTasks} empty="Nothing due this week" />
            </div>
          )}
        </Panel>
      </div>

      <Panel title={isAdmin ? 'Workload by person' : 'Team workload'} pad={false}>
        {!d.workload.length ? (
          <Empty title="No assigned work yet" />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Role</th>
                <th className="num">Open tasks</th>
                <th className="num">Logged this week</th>
              </tr>
            </thead>
            <tbody>
              {d.workload.map((w) => (
                <tr key={w.user.id}>
                  <td>
                    <div className="row">
                      <Avatar person={w.user} /> {w.user.name}
                    </div>
                  </td>
                  <td>
                    <span className="badge">{ROLE_LABEL[w.user.role]}</span>
                  </td>
                  <td className="num">{w.openTasks}</td>
                  <td className="num">{hours(w.minutesThisWeek)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      {d.totals.unassignedTasks > 0 && (
        <div className="alert warn">
          <UserX size={16} /> {d.totals.unassignedTasks} open task{d.totals.unassignedTasks === 1 ? ' has' : 's have'} no assignee.
        </div>
      )}
    </div>
  );
}

function EmployeeView({ d }: { d: EmployeeDash }) {
  const max = Math.max(60, ...d.week.days.map((x) => x.minutes));
  return (
    <div className="stack">
      <div className="grid grid-4">
        <Stat icon={<CheckSquare size={14} />} label="My open tasks" value={d.openTasks.length} />
        <Stat icon={<CalendarClock size={14} />} label="Due in 7 days" value={d.dueSoon.length} />
        <Stat icon={<AlertTriangle size={14} />} label="Overdue" value={d.overdue.length} />
        <Stat icon={<Clock size={14} />} label="My hours this week" value={hours(d.week.minutes)} />
      </div>
      <div className="grid grid-3">
        <div className="span-2 stack">
          {d.overdue.length > 0 && (
            <Panel title="Overdue" pad={false}>
              <div style={{ padding: '0 20px' }}>
                <TaskList tasks={d.overdue} empty="" />
              </div>
            </Panel>
          )}
          <Panel title="My open tasks" pad={false}>
            <div style={{ padding: '0 20px' }}>
              <TaskList tasks={d.openTasks} empty="No open tasks assigned to you" />
            </div>
          </Panel>
        </div>
        <div className="stack">
          <Panel title="My week" action={<Link to="/time" className="small">Timesheet</Link>}>
            <div className="vbars">
              {d.week.days.map((day) => (
                <div key={day.date} className="vbar has-tip">
                  <span className="tip">
                    {fmtDate(day.date, { weekday: 'short', day: 'numeric', month: 'short' })}: {hours(day.minutes)}
                  </span>
                  <div className="vbar-fill" style={{ height: `${(day.minutes / max) * 100}%` }} />
                </div>
              ))}
            </div>
            <div className="vbar-labels">
              {d.week.days.map((day) => (
                <span key={day.date}>{fmtDate(day.date, { weekday: 'narrow' })}</span>
              ))}
            </div>
          </Panel>
          <Panel title="Mentions & comments" pad={false}>
            {!d.mentions.length ? (
              <Empty icon={<AtSign size={18} />} title="No mentions yet" />
            ) : (
              <div style={{ padding: '0 20px' }} className="timeline">
                {d.mentions.map((m) => (
                  <Link key={m.id} to={m.link} className="timeline-item" style={{ color: 'inherit', textDecoration: 'none', display: 'block' }}>
                    <div style={{ fontWeight: 600 }}>{m.title}</div>
                    <div className="small muted">{m.body}</div>
                    <div className="small" style={{ color: 'var(--ink-4)' }}>{timeAgo(m.createdAt)}</div>
                  </Link>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
      <Panel title="My projects" pad={false}>
        <ProjectTable projects={d.projects} />
      </Panel>
    </div>
  );
}
