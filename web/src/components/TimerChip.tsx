import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage, get, post } from '../lib/api';
import { useMe } from '../lib/auth';
import { clock } from '../lib/format';
import type { TimeEntry } from '../lib/types';
import { Modal, useToast } from './ui';

export function useRunningTimer() {
  return useQuery({ queryKey: ['timer'], queryFn: () => get<TimeEntry | null>('/time/timer'), refetchInterval: 60_000 });
}

export function useStopTimer() {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (endedAt?: string) => post<TimeEntry>('/time/timer/stop', endedAt ? { endedAt } : {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['timer'] });
      qc.invalidateQueries({ queryKey: ['task-time'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['time'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (e) => toast(errorMessage(e), 'bad'),
  });
}

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Live clock for the running timer; flags timers left running too long so they can be corrected. */
export function TimerChip() {
  const me = useMe();
  const { data: timer } = useRunningTimer();
  const stop = useStopTimer();
  const [now, setNow] = useState(Date.now());
  const [correcting, setCorrecting] = useState(false);
  const [endAt, setEndAt] = useState('');

  useEffect(() => {
    if (!timer) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [timer]);

  if (!timer?.startedAt || !timer.task) return null;
  const elapsed = now - new Date(timer.startedAt).getTime();
  const flagged = elapsed > (me.timerFlagHours ?? 10) * 3_600_000;
  const ref = `${timer.task.project.code}-${timer.task.number}`;

  return (
    <>
      <div className={`timer-chip ${flagged ? 'flagged' : ''}`} title={timer.task.title}>
        <span className="timer-dot" />
        <Link to={`/projects/${timer.task.projectId}/board?task=${timer.task.id}`}>{ref}</Link>
        <span className="mono">{clock(elapsed)}</span>
        {flagged && (
          <button
            className="icon-btn sm"
            style={{ color: 'var(--warn)' }}
            title="This timer has been running a long time. Correct the stop time."
            onClick={() => {
              setEndAt(toLocalInput(new Date(new Date(timer.startedAt!).getTime() + 8 * 3_600_000)));
              setCorrecting(true);
            }}
          >
            <AlertTriangle size={15} />
          </button>
        )}
        <button className="icon-btn sm" title="Stop timer" aria-label="Stop timer" disabled={stop.isPending} onClick={() => stop.mutate(undefined)}>
          <Square size={13} fill="currentColor" />
        </button>
      </div>
      {correcting && (
        <Modal
          title="Correct a long-running timer"
          eyebrow="Time tracking"
          onClose={() => setCorrecting(false)}
          footer={
            <>
              <button className="btn" onClick={() => setCorrecting(false)}>Cancel</button>
              <button
                className="btn primary"
                disabled={!endAt || stop.isPending}
                onClick={() => stop.mutate(new Date(endAt).toISOString(), { onSuccess: () => setCorrecting(false) })}
              >
                Stop at this time
              </button>
            </>
          }
        >
          <div className="stack">
            <div className="alert warn">
              <AlertTriangle size={16} />
              <span>
                The timer on <b>{ref}</b> started {new Date(timer.startedAt).toLocaleString()} and is still running. Set when you actually stopped
                working.
              </span>
            </div>
            <label className="field">
              <span className="label">Stopped at</span>
              <input className="input" type="datetime-local" value={endAt} min={toLocalInput(new Date(timer.startedAt))} max={toLocalInput(new Date())} onChange={(e) => setEndAt(e.target.value)} />
            </label>
          </div>
        </Modal>
      )}
    </>
  );
}
