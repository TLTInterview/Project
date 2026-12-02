import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { Clock, History, MessageSquare, Pencil, Play, Plus, Reply, Square, Trash2, X } from 'lucide-react';
import { FormEvent, KeyboardEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useRunningTimer, useStopTimer } from '../components/TimerChip';
import { Avatar, Empty, Spinner, useEscape, useToast } from '../components/ui';
import { ApiError, del, errorMessage, get, patch, post } from '../lib/api';
import { useMe } from '../lib/auth';
import { dateOnly, fmtDate, fmtDateTime, hours, PRIORITIES, PRIORITY_LABEL, timeAgo, todayIso } from '../lib/format';
import type { Activity, Comment, Person, ProjectDetail, TaskDetail, TaskTime, TimeEntry } from '../lib/types';
import { projectPeople } from './Board';

type Tab = 'comments' | 'time' | 'history';

export function TaskDrawer({ taskId, project, onClose }: { taskId: string; project: ProjectDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('comments');
  useEscape(onClose);
  const { data: task, error } = useQuery({ queryKey: ['task', taskId], queryFn: () => get<TaskDetail>(`/tasks/${taskId}`) });
  const people = useMemo(() => projectPeople(project), [project]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['task', taskId] });
    qc.invalidateQueries({ queryKey: ['tasks', project.id] });
    qc.invalidateQueries({ queryKey: ['task-history', taskId] });
  };
  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) => patch(`/tasks/${taskId}`, body),
    onSuccess: invalidate,
    onError: (e) => toast(errorMessage(e), 'bad'),
  });
  const move = useMutation({
    mutationFn: (columnId: string) => post(`/tasks/${taskId}/move`, { columnId }),
    onSuccess: invalidate,
    onError: (e) => toast(errorMessage(e), 'bad'),
  });
  const remove = useMutation({
    mutationFn: () => del(`/tasks/${taskId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks', project.id] });
      qc.invalidateQueries({ queryKey: ['project', project.id] });
      toast('Task deleted');
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'bad'),
  });

  return (
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Task details">
        {error ? (
          <div className="drawer-body">
            <div className="row between">
              <span />
              <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
            </div>
            <Empty title={error instanceof ApiError && error.status === 404 ? 'Task not found' : 'Could not load task'}>
              {error instanceof ApiError && error.status === 404 ? 'It may have been deleted.' : errorMessage(error)}
            </Empty>
          </div>
        ) : !task ? (
          <Spinner />
        ) : (
          <>
            <div className="drawer-head">
              <div className="grow">
                <div className="task-ref" style={{ marginBottom: 4 }}>
                  {task.project.code}-{task.number} · created by {task.reporter.name} {timeAgo(task.createdAt)}
                </div>
                <TitleEditor key={task.updatedAt} value={task.title} onSave={(title) => update.mutate({ title })} />
              </div>
              {task.permissions.canDelete && (
                <button className="icon-btn" title="Delete task" aria-label="Delete task" onClick={() => confirm('Delete this task?') && remove.mutate()}>
                  <Trash2 size={17} />
                </button>
              )}
              <button className="icon-btn" onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="drawer-body">
              {task.needsAssignee && <div className="alert warn" style={{ marginBottom: 16 }}>The previous assignee was removed from the project. Assign someone new.</div>}
              <div className="props">
                <span className="label">Status</span>
                <select className="select sm" value={task.columnId} onChange={(e) => move.mutate(e.target.value)}>
                  {project.columns.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <span className="label">Assignee</span>
                <div className="row">
                  <Avatar person={task.assignee} />
                  <select className="select sm" value={task.assigneeId ?? ''} onChange={(e) => update.mutate({ assigneeId: e.target.value || null })}>
                    <option value="">Unassigned</option>
                    {people
                      .filter((p) => p.isActive !== false || p.id === task.assigneeId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>{p.name}{p.id === project.leadId ? ' (Lead)' : ''}</option>
                      ))}
                  </select>
                </div>
                <span className="label">Priority</span>
                <select className="select sm" value={task.priority} onChange={(e) => update.mutate({ priority: e.target.value })}>
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
                  ))}
                </select>
                <span className="label">Due date</span>
                <input className="input sm" type="date" value={dateOnly(task.dueDate)} onChange={(e) => update.mutate({ dueDate: e.target.value || null })} />
                <span className="label">Estimate (hours)</span>
                <EstimateInput key={`${task.id}-${task.estimateMinutes}`} minutes={task.estimateMinutes} onSave={(h) => update.mutate({ estimateHours: h })} />
                <span className="label">Labels</span>
                <LabelsEditor labels={task.labels} onSave={(labels) => update.mutate({ labels })} />
              </div>

              <div className="section-title" style={{ marginBottom: 8 }}>Description</div>
              <DescriptionEditor key={`${task.id}-${task.updatedAt}`} value={task.description} onSave={(description) => update.mutate({ description })} />

              <div className="tabs" style={{ marginTop: 24 }}>
                <button className={`tab ${tab === 'comments' ? 'active' : ''}`} onClick={() => setTab('comments')}><MessageSquare size={15} /> Comments</button>
                <button className={`tab ${tab === 'time' ? 'active' : ''}`} onClick={() => setTab('time')}><Clock size={15} /> Time</button>
                <button className={`tab ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}><History size={15} /> History</button>
              </div>
              {tab === 'comments' && <Comments taskId={taskId} people={people} />}
              {tab === 'time' && <TimePanel task={task} />}
              {tab === 'history' && <TaskHistory taskId={taskId} project={project} />}
            </div>
          </>
        )}
      </aside>
    </>
  );
}

function TitleEditor({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  const commit = () => {
    const t = v.trim();
    if (t && t !== value) onSave(t);
    else setV(value);
  };
  return (
    <input
      className="title-input"
      value={v}
      maxLength={300}
      aria-label="Task title"
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function EstimateInput({ minutes, onSave }: { minutes: number | null; onSave: (h: number | null) => void }) {
  const [v, setV] = useState(minutes == null ? '' : String(+(minutes / 60).toFixed(2)));
  return (
    <input
      className="input sm"
      type="number"
      min={0}
      step={0.25}
      value={v}
      placeholder="—"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        const next = v === '' ? null : Number(v);
        const current = minutes == null ? null : minutes / 60;
        if (next !== current && (next === null || Number.isFinite(next))) onSave(next);
      }}
    />
  );
}

function LabelsEditor({ labels, onSave }: { labels: string[]; onSave: (l: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const l = draft.trim();
    if (l && !labels.includes(l)) onSave([...labels, l]);
    setDraft('');
  };
  return (
    <div className="row row-wrap" style={{ gap: 4 }}>
      {labels.map((l) => (
        <span key={l} className="chip">
          {l}
          <button className="icon-btn sm" style={{ width: 16, height: 16 }} aria-label={`Remove ${l}`} onClick={() => onSave(labels.filter((x) => x !== l))}>
            <X size={11} />
          </button>
        </span>
      ))}
      <input
        className="input sm"
        style={{ width: 140 }}
        placeholder="Add label"
        value={draft}
        maxLength={40}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            add();
          }
        }}
        onBlur={add}
      />
    </div>
  );
}

function Markdown({ source }: { source: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(source, { async: false, breaks: true, gfm: true }) as string), [source]);
  return <div className="markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}

function DescriptionEditor({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value);
  if (!editing) {
    return value ? (
      <div onDoubleClick={() => setEditing(true)} style={{ position: 'relative' }}>
        <Markdown source={value} />
        <button className="btn ghost sm" onClick={() => setEditing(true)}><Pencil size={13} /> Edit</button>
      </div>
    ) : (
      <div className="empty-desc" onClick={() => setEditing(true)}>Add a description… (Markdown supported)</div>
    );
  }
  return (
    <div className="stack" style={{ gap: 8 }}>
      <textarea className="textarea" style={{ minHeight: 160 }} value={v} onChange={(e) => setV(e.target.value)} autoFocus placeholder="Supports **bold**, _italic_, lists, `code` and links." />
      <div className="row">
        <button className="btn primary sm" onClick={() => { onSave(v); setEditing(false); }}>Save</button>
        <button className="btn ghost sm" onClick={() => { setV(value); setEditing(false); }}>Cancel</button>
      </div>
    </div>
  );
}

// ---------------- comments ----------------

const MENTION = /@\[([^\]]{1,120})\]\(([0-9a-fA-F-]{36})\)/g;

function CommentText({ body }: { body: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of body.matchAll(MENTION)) {
    if (m.index! > last) parts.push(body.slice(last, m.index));
    parts.push(<span key={m.index} className="mention">@{m[1]}</span>);
    last = m.index! + m[0].length;
  }
  parts.push(body.slice(last));
  return <div className="comment-text">{parts}</div>;
}

/** Textarea with an @-mention picker limited to project members. */
function MentionInput({ people, onSubmit, initial = '', placeholder, autoFocus, busy, onCancel, submitLabel = 'Comment' }: {
  people: Person[];
  onSubmit: (body: string) => void;
  initial?: string;
  placeholder?: string;
  autoFocus?: boolean;
  busy?: boolean;
  onCancel?: () => void;
  submitLabel?: string;
}) {
  const [text, setText] = useState(initial);
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const matches = query === null ? [] : people.filter((p) => p.isActive !== false && p.name.toLowerCase().includes(query.toLowerCase())).slice(0, 6);

  const detect = (value: string, caret: number) => {
    const m = /(^|\s)@([\w .'-]{0,30})$/.exec(value.slice(0, caret));
    setQuery(m ? m[2] : null);
    setHighlight(0);
  };
  const pick = (p: Person) => {
    const el = ref.current!;
    const caret = el.selectionStart;
    const before = text.slice(0, caret).replace(/@([\w .'-]{0,30})$/, `@[${p.name}](${p.id}) `);
    const next = before + text.slice(caret);
    setText(next);
    setQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(before.length, before.length);
    });
  };
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (text.trim()) {
      onSubmit(text.trim());
      if (!initial) setText('');
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (matches.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setHighlight((h) => (h + 1) % matches.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight((h) => (h - 1 + matches.length) % matches.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(matches[highlight]); return; }
      if (e.key === 'Escape') { e.stopPropagation(); setQuery(null); return; }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit();
  };

  return (
    <form onSubmit={submit} className="stack" style={{ gap: 8 }}>
      <div className="mention-box">
        {matches.length > 0 && (
          <div className="popover menu mention-list" role="listbox">
            {matches.map((p, i) => (
              <button type="button" key={p.id} className="menu-item" style={i === highlight ? { background: 'var(--canvas)' } : undefined} onMouseDown={(e) => { e.preventDefault(); pick(p); }}>
                <Avatar person={p} /> {p.name}
              </button>
            ))}
          </div>
        )}
        <textarea
          ref={ref}
          className="textarea"
          value={text}
          placeholder={placeholder ?? 'Write a comment… Type @ to mention someone. Ctrl+Enter to send.'}
          autoFocus={autoFocus}
          maxLength={10_000}
          onChange={(e) => { setText(e.target.value); detect(e.target.value, e.target.selectionStart); }}
          onKeyDown={onKeyDown}
          onClick={(e) => detect(text, e.currentTarget.selectionStart)}
        />
      </div>
      <div className="row">
        <button className="btn primary sm" disabled={!text.trim() || busy}>{submitLabel}</button>
        {onCancel && <button type="button" className="btn ghost sm" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

function Comments({ taskId, people }: { taskId: string; people: Person[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['comments', taskId], queryFn: () => get<Comment[]>(`/tasks/${taskId}/comments`) });
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['comments', taskId] });
    qc.invalidateQueries({ queryKey: ['tasks'] });
  };
  const create = useMutation({
    mutationFn: (v: { body: string; parentId?: string }) => post(`/tasks/${taskId}/comments`, v),
    onSuccess: () => { setReplyTo(null); refresh(); },
    onError: (e) => toast(errorMessage(e), 'bad'),
  });

  if (isLoading) return <Spinner />;
  const top = (data ?? []).filter((c) => !c.parentId);
  const replies = (id: string) => (data ?? []).filter((c) => c.parentId === id);

  return (
    <div className="stack">
      {!top.length && <div className="muted small">No comments yet. Start the conversation.</div>}
      {top.map((c) => (
        <div key={c.id}>
          <CommentItem comment={c} people={people} onReply={() => setReplyTo(c.id)} onChanged={refresh} />
          {(replies(c.id).length > 0 || replyTo === c.id) && (
            <div className="replies">
              {replies(c.id).map((r) => (
                <CommentItem key={r.id} comment={r} people={people} onChanged={refresh} />
              ))}
              {replyTo === c.id && (
                <MentionInput people={people} autoFocus busy={create.isPending} placeholder="Write a reply…" submitLabel="Reply" onCancel={() => setReplyTo(null)} onSubmit={(body) => create.mutate({ body, parentId: c.id })} />
              )}
            </div>
          )}
        </div>
      ))}
      <MentionInput people={people} busy={create.isPending} onSubmit={(body) => create.mutate({ body })} />
    </div>
  );
}

function CommentItem({ comment, people, onReply, onChanged }: { comment: Comment; people: Person[]; onReply?: () => void; onChanged: () => void }) {
  const me = useMe();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const edit = useMutation({
    mutationFn: (body: string) => patch(`/comments/${comment.id}`, { body }),
    onSuccess: () => { setEditing(false); onChanged(); },
    onError: (e) => toast(errorMessage(e), 'bad'),
  });
  const remove = useMutation({ mutationFn: () => del(`/comments/${comment.id}`), onSuccess: onChanged, onError: (e) => toast(errorMessage(e), 'bad') });
  const mine = comment.authorId === me.id;

  if (comment.deletedAt) {
    return <div className="small muted" style={{ fontStyle: 'italic' }}>This comment was deleted.</div>;
  }
  return (
    <div className="comment">
      <Avatar person={comment.author} />
      <div className="comment-body">
        <div className="row small">
          <b>{comment.author.name}</b>
          <span className="muted" title={new Date(comment.createdAt).toLocaleString()}>{timeAgo(comment.createdAt)}</span>
          {comment.editedAt && <span className="muted">(edited)</span>}
        </div>
        {editing ? (
          <MentionInput people={people} initial={comment.body} autoFocus busy={edit.isPending} submitLabel="Save" onCancel={() => setEditing(false)} onSubmit={(b) => edit.mutate(b)} />
        ) : (
          <CommentText body={comment.body} />
        )}
        {!editing && (
          <div className="row" style={{ gap: 2, marginTop: 2 }}>
            {onReply && <button className="btn ghost sm" onClick={onReply}><Reply size={13} /> Reply</button>}
            {mine && <button className="btn ghost sm" onClick={() => setEditing(true)}><Pencil size={13} /> Edit</button>}
            {mine && <button className="btn ghost sm" onClick={() => confirm('Delete this comment?') && remove.mutate()}><Trash2 size={13} /> Delete</button>}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- time ----------------

function TimePanel({ task }: { task: TaskDetail }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['task-time', task.id], queryFn: () => get<TaskTime>(`/tasks/${task.id}/time`) });
  const { data: running } = useRunningTimer();
  const stop = useStopTimer();
  const [adding, setAdding] = useState(false);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['task-time', task.id] });
    qc.invalidateQueries({ queryKey: ['tasks', task.projectId] });
    qc.invalidateQueries({ queryKey: ['timer'] });
    qc.invalidateQueries({ queryKey: ['time'] });
  };
  const start = useMutation({
    mutationFn: (stopCurrent: boolean) => post(`/tasks/${task.id}/timer`, { stopCurrent }),
    onSuccess: refresh,
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'TIMER_RUNNING') {
        if (confirm(`${e.message} Stop it and start timing this task?`)) start.mutate(true);
      } else toast(errorMessage(e), 'bad');
    },
  });

  if (isLoading || !data) return <Spinner />;
  const runningHere = running?.taskId === task.id;
  const pct = data.estimateMinutes ? Math.round((data.loggedMinutes / data.estimateMinutes) * 100) : 0;

  return (
    <div className="stack">
      <div className="card card-pad">
        <div className="row between" style={{ marginBottom: 8 }}>
          <div>
            <div className="small muted">Logged vs estimate</div>
            <div style={{ fontSize: 22, fontWeight: 800 }} className="mono">
              {hours(data.loggedMinutes)} <span className="muted" style={{ fontSize: 14, fontWeight: 600 }}>/ {data.estimateMinutes ? hours(data.estimateMinutes) : 'no estimate'}</span>
            </div>
          </div>
          <div className="row">
            {runningHere ? (
              <button className="btn danger" onClick={() => stop.mutate(undefined, { onSuccess: refresh })} disabled={stop.isPending}><Square size={13} fill="currentColor" /> Stop timer</button>
            ) : (
              <button className="btn success" onClick={() => start.mutate(false)} disabled={start.isPending}><Play size={14} fill="currentColor" /> Start timer</button>
            )}
            <button className="btn" onClick={() => setAdding((a) => !a)}><Plus size={14} /> Log time</button>
          </div>
        </div>
        {data.estimateMinutes ? (
          <div className={`progress ${pct > 100 ? 'over' : ''}`} title={`${pct}% of estimate`}>
            <span style={{ width: `${Math.min(100, pct)}%` }} />
          </div>
        ) : null}
        {data.byUser.length > 0 && (
          <div className="stack" style={{ gap: 6, marginTop: 14 }}>
            {data.byUser.map((b) => (
              <div key={b.user.id} className="row small">
                <Avatar person={b.user} />
                <span className="grow">{b.user.name}</span>
                <b className="mono">{hours(b.minutes)}</b>
              </div>
            ))}
          </div>
        )}
      </div>
      {adding && <ManualEntry taskId={task.id} onDone={() => { setAdding(false); refresh(); }} />}
      <div>
        <div className="section-title" style={{ marginBottom: 8 }}>Entries</div>
        {!data.entries.length ? (
          <div className="muted small">No time logged{data.loggedMinutes ? ' by you' : ''} yet.</div>
        ) : (
          <div className="card">
            <table className="table">
              <tbody>
                {data.entries.map((e) => (
                  <EntryRow key={e.id} entry={e} onChanged={refresh} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function ManualEntry({ taskId, onDone }: { taskId: string; onDone: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(todayIso());
  const [h, setH] = useState('1');
  const [m, setM] = useState('0');
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () => post(`/tasks/${taskId}/time`, { workDate: date, minutes: Number(h || 0) * 60 + Number(m || 0), note }),
    onSuccess: () => { toast('Time logged'); onDone(); },
    onError: (e) => toast(errorMessage(e), 'bad'),
  });
  const total = Number(h || 0) * 60 + Number(m || 0);
  return (
    <form className="card card-pad form-grid" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <label className="field"><span className="label">Date</span><input className="input sm" type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} required /></label>
      <div className="field">
        <span className="label">Duration</span>
        <div className="row">
          <input className="input sm" type="number" min={0} max={24} value={h} onChange={(e) => setH(e.target.value)} aria-label="Hours" /> h
          <input className="input sm" type="number" min={0} max={59} step={5} value={m} onChange={(e) => setM(e.target.value)} aria-label="Minutes" /> m
        </div>
      </div>
      <label className="field full"><span className="label">Note</span><input className="input sm" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="What did you work on?" /></label>
      <div className="full row">
        <button className="btn primary sm" disabled={total < 1 || total > 1440 || save.isPending}>Save entry</button>
        <button type="button" className="btn ghost sm" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

export function EntryRow({ entry, onChanged, showTask }: { entry: TimeEntry; onChanged: () => void; showTask?: boolean }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(dateOnly(entry.workDate));
  const [mins, setMins] = useState(String(entry.minutes));
  const [note, setNote] = useState(entry.note);
  useEffect(() => {
    setDate(dateOnly(entry.workDate));
    setMins(String(entry.minutes));
    setNote(entry.note);
  }, [entry]);
  const save = useMutation({
    mutationFn: () => patch(`/time/${entry.id}`, { workDate: date, minutes: Number(mins), note }),
    onSuccess: () => { setEditing(false); onChanged(); },
    onError: (e) => toast(errorMessage(e), 'bad'),
  });
  const remove = useMutation({ mutationFn: () => del(`/time/${entry.id}`), onSuccess: onChanged, onError: (e) => toast(errorMessage(e), 'bad') });
  const canEdit = entry.canEdit !== false;

  if (editing) {
    return (
      <tr>
        <td colSpan={showTask ? 6 : 5}>
          <form className="row row-wrap" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <input className="input sm" style={{ width: 150 }} type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} />
            <input className="input sm" style={{ width: 100 }} type="number" min={1} max={1440} value={mins} onChange={(e) => setMins(e.target.value)} aria-label="Minutes" /> min
            <input className="input sm grow" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="Note" />
            <button className="btn primary sm" disabled={save.isPending}>Save</button>
            <button type="button" className="btn ghost sm" onClick={() => setEditing(false)}>Cancel</button>
          </form>
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <td className="nowrap small">{fmtDate(entry.workDate, { weekday: 'short', day: 'numeric', month: 'short' })}</td>
      {showTask && entry.task && (
        <td className="small">
          <a href={`/projects/${entry.task.projectId}/board?task=${entry.task.id}`}>{entry.task.project.code}-{entry.task.number}</a> {entry.task.title}
        </td>
      )}
      <td className="small">{entry.user && <span className="row"><Avatar person={entry.user} /> {entry.user.name}</span>}</td>
      <td className="small muted">
        {entry.note || (entry.startedAt ? `Timer ${fmtDateTime(entry.startedAt)}` : '')}
      </td>
      <td className="num nowrap">{entry.isRunning ? <span className="badge good">Running</span> : <b>{hours(entry.minutes)}</b>}</td>
      <td className="num nowrap" style={{ width: 70 }}>
        {canEdit && !entry.isRunning && (
          <>
            <button className="icon-btn sm" aria-label="Edit entry" onClick={() => setEditing(true)}><Pencil size={13} /></button>
            <button className="icon-btn sm" aria-label="Delete entry" onClick={() => confirm('Delete this time entry?') && remove.mutate()}><Trash2 size={13} /></button>
          </>
        )}
      </td>
    </tr>
  );
}

// ---------------- history ----------------

const FIELD_LABEL: Record<string, string> = {
  title: 'title', description: 'description', assigneeId: 'assignee', priority: 'priority', labels: 'labels', dueDate: 'due date', estimateMinutes: 'estimate',
};

export function describeChange(a: Activity, nameOf: (id: string) => string): string {
  const d = a.details as Record<string, unknown>;
  switch (a.action) {
    case 'created':
      return a.entityType === 'task' ? `created this task in ${d.column ?? 'the board'}` : `created ${a.entityType.replace('_', ' ')}`;
    case 'moved':
      return `moved it from ${d.from ?? '?'} to ${d.to}`;
    case 'deleted':
      return 'deleted it';
    case 'reassigned':
    case 'updated': {
      const parts = Object.entries(d).map(([k, v]) => {
        const change = v as { from: unknown; to: unknown };
        if (k === 'assigneeId') return change.to ? `assigned it to ${nameOf(String(change.to))}` : 'unassigned it';
        if (k === 'description') return 'edited the description';
        if (k === 'estimateMinutes') return `set the estimate to ${change.to ? hours(Number(change.to)) : 'none'}`;
        const fmt = (x: unknown) => (Array.isArray(x) ? x.join(', ') || 'none' : x ?? 'none');
        return `changed ${FIELD_LABEL[k] ?? k} to ${fmt(change.to)}`;
      });
      return parts.join(', ') || 'updated it';
    }
    default:
      return a.action.replace('_', ' ');
  }
}

function TaskHistory({ taskId, project }: { taskId: string; project: ProjectDetail }) {
  const { data, isLoading } = useQuery({ queryKey: ['task-history', taskId], queryFn: () => get<Activity[]>(`/tasks/${taskId}/history`) });
  const people = projectPeople(project);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? 'a former member';
  if (isLoading) return <Spinner />;
  if (!data?.length) return <div className="muted small">No history yet.</div>;
  return (
    <div className="timeline">
      {data.map((a) => (
        <div key={a.id} className="timeline-item">
          <Avatar person={a.actor} />
          <div className="grow">
            <b>{a.actor.name}</b> {describeChange(a, nameOf)}
            <div className="small muted">{fmtDateTime(a.createdAt)}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

