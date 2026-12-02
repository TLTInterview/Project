import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock } from 'lucide-react';
import { useState } from 'react';
import { useRunningTimer } from '../components/TimerChip';
import { Empty, Spinner } from '../components/ui';
import { currentWeek, RangePicker } from '../components/WeekPicker';
import { get, qs } from '../lib/api';
import { dateOnly, fmtDate, hours } from '../lib/format';
import type { TimeEntry } from '../lib/types';
import { EntryRow } from './TaskDrawer';

export function MyTimePage() {
  const qc = useQueryClient();
  const [range, setRange] = useState(currentWeek);
  const { data, isLoading } = useQuery({ queryKey: ['time', 'mine', range], queryFn: () => get<TimeEntry[]>(`/time/mine${qs(range)}`) });
  const { data: running } = useRunningTimer();

  const days = new Map<string, TimeEntry[]>();
  for (const e of data ?? []) {
    const k = dateOnly(e.workDate);
    days.set(k, [...(days.get(k) ?? []), e]);
  }
  const total = (data ?? []).reduce((n, e) => n + e.minutes, 0);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['time'] });
    qc.invalidateQueries({ queryKey: ['task-time'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Time tracking</div>
          <h1 className="page-title">My timesheet</h1>
          <p className="page-sub">Start a timer or log time manually from any task. You can edit or delete your own entries here.</p>
        </div>
        <div className="card stat" style={{ minWidth: 180 }}>
          <div className="stat-label"><Clock size={14} /> Total in range</div>
          <div className="stat-value">{hours(total)}</div>
        </div>
      </div>
      <div style={{ marginBottom: 16 }}>
        <RangePicker from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
      </div>
      {running?.task && (
        <div className="alert info" style={{ marginBottom: 16 }}>
          <Clock size={16} /> Timer running on {running.task.project.code}-{running.task.number} · {running.task.title}
        </div>
      )}
      {isLoading ? (
        <Spinner />
      ) : !days.size ? (
        <div className="card"><Empty icon={<Clock size={20} />} title="No time logged in this range">Open a task and use Start timer or Log time.</Empty></div>
      ) : (
        <div className="stack">
          {[...days.entries()].map(([day, entries]) => (
            <section key={day} className="card">
              <div className="card-head">
                <div className="section-title">{fmtDate(day, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
                <b className="mono">{hours(entries.reduce((n, e) => n + e.minutes, 0))}</b>
              </div>
              <table className="table">
                <tbody>
                  {entries.map((e) => (
                    <EntryRow key={e.id} entry={{ ...e, user: undefined }} showTask onChanged={refresh} />
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
