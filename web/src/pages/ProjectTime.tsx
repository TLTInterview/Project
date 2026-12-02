import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock } from 'lucide-react';
import { useState } from 'react';
import { Avatar, Empty, Spinner } from '../components/ui';
import { currentWeek, RangePicker } from '../components/WeekPicker';
import { get, qs } from '../lib/api';
import { hours } from '../lib/format';
import type { TimeEntry } from '../lib/types';
import { projectPeople } from './Board';
import { useProject } from './ProjectLayout';
import { EntryRow } from './TaskDrawer';

/** Team Lead / Admin view of the project's timesheet. */
export function ProjectTimePage() {
  const project = useProject();
  const qc = useQueryClient();
  const [range, setRange] = useState(currentWeek);
  const [userId, setUserId] = useState('');
  const key = ['time', 'project', project.id, range, userId];
  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => get<TimeEntry[]>(`/projects/${project.id}/time${qs({ ...range, userId })}`),
    enabled: project.permissions.canManage,
  });
  const people = projectPeople(project);

  if (!project.permissions.canManage) {
    return <div className="page"><Empty title="Only the Team Lead or an Admin can view the project timesheet." /></div>;
  }

  const byUser = new Map<string, { user: { id: string; name: string }; minutes: number }>();
  for (const e of data ?? []) {
    if (!e.user) continue;
    const row = byUser.get(e.userId) ?? { user: e.user, minutes: 0 };
    row.minutes += e.minutes;
    byUser.set(e.userId, row);
  }
  const total = (data ?? []).reduce((n, e) => n + e.minutes, 0);

  return (
    <div className="page" style={{ paddingTop: 0 }}>
      <div className="row row-wrap between" style={{ marginBottom: 16 }}>
        <RangePicker from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
        <select className="select sm" style={{ width: 200 }} value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Person">
          <option value="">Everyone</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <div className="grid grid-3">
        <section className="card span-2">
          <div className="card-head">
            <div className="section-title">Entries</div>
            <b className="mono">{hours(total)}</b>
          </div>
          {isLoading ? (
            <Spinner />
          ) : !data?.length ? (
            <Empty icon={<Clock size={20} />} title="No time logged in this range" />
          ) : (
            <table className="table">
              <tbody>
                {data.map((e) => (
                  <EntryRow key={e.id} entry={e} showTask onChanged={() => qc.invalidateQueries({ queryKey: ['time'] })} />
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="card" style={{ alignSelf: 'start' }}>
          <div className="card-head"><div className="section-title">By person</div></div>
          <div className="card-body stack" style={{ gap: 10 }}>
            {!byUser.size && <div className="muted small">Nothing yet.</div>}
            {[...byUser.values()].sort((a, b) => b.minutes - a.minutes).map((r) => (
              <div key={r.user.id} className="row">
                <Avatar person={r.user} />
                <span className="grow">{r.user.name}</span>
                <b className="mono">{hours(r.minutes)}</b>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
