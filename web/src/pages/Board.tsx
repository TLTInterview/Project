import {
  closestCorners,
  DndContext,
  DragEndEvent,
  DragOverEvent,
  DragOverlay,
  DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Clock, MessageSquare, MoreHorizontal, Pencil, Plus, Search, Trash2, UserX, X } from 'lucide-react';
import { FormEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Avatar, PriorityTag, Spinner, useClickOutside, useToast } from '../components/ui';
import { del, errorMessage, get, patch, post, put, qs } from '../lib/api';
import { fmtDate, hours, isOverdue, PRIORITIES, PRIORITY_LABEL } from '../lib/format';
import { useProjectRoom } from '../lib/socket';
import type { Column, Person, ProjectDetail, Task } from '../lib/types';
import { useProject } from './ProjectLayout';
import { TaskDrawer } from './TaskDrawer';

const FILTER_KEYS = ['q', 'assignee', 'priority', 'due', 'label', 'needsAssignee'] as const;

export function projectPeople(project: ProjectDetail): Person[] {
  return [project.lead, ...project.members].filter((p, i, arr) => arr.findIndex((x) => x.id === p.id) === i);
}

function buildContainers(columns: Column[], tasks: Task[]) {
  const out: Record<string, string[]> = {};
  for (const c of columns) out[c.id] = [];
  for (const t of [...tasks].sort((a, b) => a.position - b.position)) out[t.columnId]?.push(t.id);
  return out;
}

export function BoardPage() {
  const project = useProject();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const filters = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ''])) as Record<(typeof FILTER_KEYS)[number], string>;
  const [search, setSearch] = useState(filters.q);
  const openTaskId = params.get('task');
  const tasksKey = ['tasks', project.id, filters];

  const setParam = useCallback(
    (key: string, value: string | null) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value) next.set(key, value);
          else next.delete(key);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  // Debounced title search.
  useEffect(() => {
    const id = setTimeout(() => search !== filters.q && setParam('q', search), 250);
    return () => clearTimeout(id);
  }, [search, filters.q, setParam]);

  const { data: tasks, isLoading } = useQuery({
    queryKey: tasksKey,
    queryFn: () => get<Task[]>(`/projects/${project.id}/tasks${qs(filters)}`),
    placeholderData: (prev) => prev,
  });

  useProjectRoom(project.id, (event, payload) => {
    if (event === 'board:changed') {
      qc.invalidateQueries({ queryKey: ['tasks', project.id] });
      qc.invalidateQueries({ queryKey: ['project', project.id] });
      qc.invalidateQueries({ queryKey: ['task'] });
      qc.invalidateQueries({ queryKey: ['task-time'] });
      qc.invalidateQueries({ queryKey: ['task-history'] });
    } else if (event === 'comments:changed' && payload.taskId) {
      qc.invalidateQueries({ queryKey: ['comments', payload.taskId] });
    }
  });

  const people = useMemo(() => projectPeople(project), [project]);
  const columns = project.columns;
  const taskMap = useMemo(() => new Map((tasks ?? []).map((t) => [t.id, t])), [tasks]);
  const labels = useMemo(() => [...new Set((tasks ?? []).flatMap((t) => t.labels))].sort(), [tasks]);
  const hasFilters = FILTER_KEYS.some((k) => filters[k]);

  // ----- drag & drop -----
  const [containers, setContainers] = useState<Record<string, string[]>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const dragOrigin = useRef<string | null>(null);

  useEffect(() => {
    if (!activeId) setContainers(buildContainers(columns, tasks ?? []));
  }, [columns, tasks, activeId]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const findContainer = (id: string) => (id in containers ? id : Object.keys(containers).find((c) => containers[c].includes(id)));

  const move = useMutation({
    mutationFn: (v: { taskId: string; columnId: string; prevId: string | null; nextId: string | null }) =>
      post(`/tasks/${v.taskId}/move`, { columnId: v.columnId, prevId: v.nextId, nextId: v.prevId }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: tasksKey });
      const previous = qc.getQueryData<Task[]>(tasksKey);
      // Optimistic: place between neighbours locally so the card stays where it was dropped.
      const prev = v.prevId ? taskMap.get(v.prevId) : undefined;
      const next = v.nextId ? taskMap.get(v.nextId) : undefined;
      const position = prev && next ? (prev.position + next.position) / 2 : prev ? prev.position + 1024 : next ? next.position - 1024 : 1024;
      qc.setQueryData<Task[]>(tasksKey, (old) => old?.map((t) => (t.id === v.taskId ? { ...t, columnId: v.columnId, position } : t)));
      return { previous };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.previous) qc.setQueryData(tasksKey, ctx.previous);
      toast(errorMessage(e), 'bad');
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['tasks', project.id] }),
  });

  const onDragStart = (e: DragStartEvent) => {
    setActiveId(String(e.active.id));
    dragOrigin.current = findContainer(String(e.active.id)) ?? null;
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    const from = findContainer(String(active.id));
    const to = findContainer(String(over.id));
    if (!from || !to || from === to) return;
    setContainers((prev) => {
      const fromItems = prev[from].filter((x) => x !== active.id);
      const toItems = [...prev[to]];
      const overIndex = toItems.indexOf(String(over.id));
      toItems.splice(overIndex >= 0 ? overIndex : toItems.length, 0, String(active.id));
      return { ...prev, [from]: fromItems, [to]: toItems };
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const id = String(active.id);
    const col = findContainer(id);
    setActiveId(null);
    if (!over || !col) return;
    let list = containers[col];
    const overCol = findContainer(String(over.id));
    if (overCol === col) {
      const oldIndex = list.indexOf(id);
      const newIndex = list.indexOf(String(over.id));
      if (newIndex >= 0 && oldIndex !== newIndex) list = arrayMove(list, oldIndex, newIndex);
    }
    const idx = list.indexOf(id);
    const prevId = list[idx - 1] ?? null;
    const nextId = list[idx + 1] ?? null;
    const original = buildContainers(columns, tasks ?? [])[dragOrigin.current ?? ''] ?? [];
    const origIdx = original.indexOf(id);
    const unchanged = dragOrigin.current === col && original[origIdx - 1] === (prevId ?? undefined) && original[origIdx + 1] === (nextId ?? undefined);
    setContainers((prev) => ({ ...prev, [col]: list }));
    if (!unchanged) move.mutate({ taskId: id, columnId: col, prevId, nextId });
  };

  const activeTask = activeId ? taskMap.get(activeId) : undefined;
  const openTask = (id: string | null) => setParam('task', id);

  return (
    <div className="board-wrap">
      <div className="board-filters">
        <div style={{ position: 'relative' }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: 9, color: 'var(--ink-4)' }} />
          <input className="input sm" style={{ paddingLeft: 30, width: 220 }} placeholder="Search titles" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="select sm" value={filters.assignee} onChange={(e) => setParam('assignee', e.target.value)} aria-label="Assignee">
          <option value="">Any assignee</option>
          <option value="me">Assigned to me</option>
          <option value="none">Unassigned</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select className="select sm" value={filters.priority} onChange={(e) => setParam('priority', e.target.value)} aria-label="Priority">
          <option value="">Any priority</option>
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]}
            </option>
          ))}
        </select>
        <select className="select sm" value={filters.due} onChange={(e) => setParam('due', e.target.value)} aria-label="Due date">
          <option value="">Any due date</option>
          <option value="overdue">Overdue</option>
          <option value="week">Due in 7 days</option>
          <option value="none">No due date</option>
        </select>
        {labels.length > 0 && (
          <select className="select sm" value={filters.label} onChange={(e) => setParam('label', e.target.value)} aria-label="Label">
            <option value="">Any label</option>
            {labels.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        )}
        <label className="checkbox small">
          <input type="checkbox" checked={filters.needsAssignee === '1'} onChange={(e) => setParam('needsAssignee', e.target.checked ? '1' : null)} />
          Needs reassignment
        </label>
        {hasFilters && (
          <button
            className="btn ghost sm"
            onClick={() => {
              setParams((prev) => {
                const next = new URLSearchParams(prev);
                FILTER_KEYS.forEach((k) => next.delete(k));
                return next;
              });
            }}
          >
            <X size={14} /> Clear filters
          </button>
        )}
      </div>

      {isLoading ? (
        <Spinner />
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={() => setActiveId(null)}>
          <div className="board">
            {columns.map((col, i) => (
              <BoardColumn
                key={col.id}
                column={col}
                index={i}
                columns={columns}
                taskIds={containers[col.id] ?? []}
                taskMap={taskMap}
                project={project}
                onOpen={openTask}
              />
            ))}
            {project.permissions.canManage && <AddColumn projectId={project.id} />}
          </div>
          <DragOverlay>{activeTask ? <TaskCardView task={activeTask} code={project.code} overlay /> : null}</DragOverlay>
        </DndContext>
      )}
      {openTaskId && <TaskDrawer taskId={openTaskId} project={project} onClose={() => openTask(null)} />}
    </div>
  );
}

function BoardColumn({
  column,
  index,
  columns,
  taskIds,
  taskMap,
  project,
  onOpen,
}: {
  column: Column;
  index: number;
  columns: Column[];
  taskIds: string[];
  taskMap: Map<string, Task>;
  project: ProjectDetail;
  onOpen: (id: string) => void;
}) {
  const { setNodeRef } = useDroppable({ id: column.id });
  const [adding, setAdding] = useState(false);
  const overLimit = column.wipLimit != null && taskIds.length > column.wipLimit;

  return (
    <section className={`column ${overLimit ? 'over-limit' : ''}`} aria-label={column.name}>
      <ColumnHeader column={column} index={index} columns={columns} count={taskIds.length} overLimit={overLimit} project={project} />
      <SortableContext items={taskIds} strategy={verticalListSortingStrategy}>
        <div ref={setNodeRef} className="column-body">
          {taskIds.map((id) => {
            const t = taskMap.get(id);
            return t ? <SortableTask key={id} task={t} code={project.code} onOpen={onOpen} /> : null;
          })}
          {adding && <QuickAdd projectId={project.id} columnId={column.id} onDone={() => setAdding(false)} />}
        </div>
      </SortableContext>
      {!adding && (
        <div className="column-foot">
          <button className="btn ghost sm add-task-btn" onClick={() => setAdding(true)}>
            <Plus size={14} /> Add task
          </button>
        </div>
      )}
    </section>
  );
}

function ColumnHeader({ column, index, columns, count, overLimit, project }: { column: Column; index: number; columns: Column[]; count: number; overLimit: boolean; project: ProjectDetail }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(column.name);
  const [wip, setWip] = useState(column.wipLimit?.toString() ?? '');
  const ref = useClickOutside<HTMLDivElement>(menu, () => setMenu(false));
  const refresh = () => qc.invalidateQueries({ queryKey: ['project', project.id] });
  const onError = (e: unknown) => toast(errorMessage(e), 'bad');

  const save = useMutation({
    mutationFn: () => patch(`/columns/${column.id}`, { name: name.trim(), wipLimit: wip ? Number(wip) : undefined }),
    onSuccess: () => {
      setEditing(false);
      refresh();
    },
    onError,
  });
  const remove = useMutation({ mutationFn: () => del(`/columns/${column.id}`), onSuccess: refresh, onError });
  const reorder = useMutation({
    mutationFn: (dir: -1 | 1) => {
      const ids = columns.map((c) => c.id);
      [ids[index], ids[index + dir]] = [ids[index + dir], ids[index]];
      return put(`/projects/${project.id}/columns/order`, { columnIds: ids });
    },
    onSuccess: refresh,
    onError,
  });

  if (editing) {
    return (
      <form
        className="column-head"
        style={{ flexDirection: 'column', alignItems: 'stretch' }}
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <input className="input sm" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoFocus aria-label="Column name" />
        <div className="row">
          <input className="input sm" type="number" min={1} max={999} placeholder="WIP limit (optional)" value={wip} onChange={(e) => setWip(e.target.value)} aria-label="WIP limit" />
          <button className="btn primary sm" disabled={save.isPending}>Save</button>
          <button type="button" className="btn ghost sm" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </form>
    );
  }

  return (
    <div className="column-head">
      <span className="column-name">{column.name}</span>
      <span className={`column-count ${overLimit ? 'over' : ''}`} title={column.wipLimit ? `WIP limit ${column.wipLimit}` : undefined}>
        {count}
        {column.wipLimit ? ` / ${column.wipLimit}` : ''}
      </span>
      {index === columns.length - 1 && <span className="badge good" title="Tasks here count as done">Done</span>}
      <span className="grow" />
      {project.permissions.canManage && (
        <div ref={ref} style={{ position: 'relative' }}>
          <button className="icon-btn sm" onClick={() => setMenu((m) => !m)} aria-label={`${column.name} column options`}>
            <MoreHorizontal size={16} />
          </button>
          {menu && (
            <div className="popover menu">
              <button className="menu-item" onClick={() => { setMenu(false); setEditing(true); }}>
                <Pencil size={14} /> Rename / WIP limit
              </button>
              <button className="menu-item" disabled={index === 0} onClick={() => { setMenu(false); reorder.mutate(-1); }}>
                <ArrowLeft size={14} /> Move left
              </button>
              <button className="menu-item" disabled={index >= columns.length - 2} onClick={() => { setMenu(false); reorder.mutate(1); }}>
                <ArrowRight size={14} /> Move right
              </button>
              <div className="menu-sep" />
              <button
                className="menu-item danger"
                onClick={() => {
                  setMenu(false);
                  if (count > 0) toast('Move this column’s tasks elsewhere before removing it.', 'bad');
                  else if (confirm(`Remove the "${column.name}" column?`)) remove.mutate();
                }}
              >
                <Trash2 size={14} /> Remove column
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function QuickAdd({ projectId, columnId, onDone }: { projectId: string; columnId: string; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const create = useMutation({
    mutationFn: () => post<Task>(`/projects/${projectId}/tasks`, { title: title.trim(), columnId }),
    onSuccess: () => {
      setTitle('');
      qc.invalidateQueries({ queryKey: ['tasks', projectId] });
      qc.invalidateQueries({ queryKey: ['project', projectId] });
    },
    onError: (e) => toast(errorMessage(e), 'bad'),
  });
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (title.trim()) create.mutate();
  };
  return (
    <form onSubmit={submit} className="task-card" style={{ cursor: 'default' }}>
      <textarea
        className="textarea"
        style={{ minHeight: 60, border: 0, padding: 0, boxShadow: 'none' }}
        placeholder="Task title… (Enter to add)"
        value={title}
        maxLength={300}
        autoFocus
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
          if (e.key === 'Escape') onDone();
        }}
      />
      <div className="row">
        <button className="btn primary sm" disabled={!title.trim() || create.isPending}>Add</button>
        <button type="button" className="btn ghost sm" onClick={onDone}>Done</button>
      </div>
    </form>
  );
}

function AddColumn({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const add = useMutation({
    mutationFn: () => post(`/projects/${projectId}/columns`, { name: name.trim() }),
    onSuccess: () => {
      setName('');
      setOpen(false);
      qc.invalidateQueries({ queryKey: ['project', projectId] });
    },
    onError: (e) => toast(errorMessage(e), 'bad'),
  });
  if (!open) {
    return (
      <button className="btn ghost add-column" style={{ justifyContent: 'flex-start' }} onClick={() => setOpen(true)}>
        <Plus size={15} /> Add column
      </button>
    );
  }
  return (
    <form
      className="column add-column card-pad stack"
      style={{ padding: 12, gap: 8 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) add.mutate();
      }}
    >
      <input className="input sm" placeholder="Column name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
      <div className="row">
        <button className="btn primary sm" disabled={!name.trim() || add.isPending}>Add column</button>
        <button type="button" className="btn ghost sm" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

function SortableTask({ task, code, onOpen }: { task: Task; code: string; onOpen: (id: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={() => onOpen(task.id)}
      onKeyDown={(e) => {
        listeners?.onKeyDown?.(e);
        if (e.key === 'Enter') onOpen(task.id);
      }}
    >
      <TaskCardView task={task} code={code} dragging={isDragging} />
    </div>
  );
}

const TaskCardView = memo(function TaskCardView({ task, code, dragging, overlay }: { task: Task; code: string; dragging?: boolean; overlay?: boolean }) {
  const overdue = isOverdue(task.dueDate);
  return (
    <div className={`task-card ${dragging ? 'dragging' : ''} ${overlay ? 'overlay' : ''} ${task.needsAssignee ? 'flagged' : ''}`}>
      <div className="row between">
        <span className="task-ref">
          {code}-{task.number}
        </span>
        <PriorityTag priority={task.priority} />
      </div>
      <div className="task-title">{task.title}</div>
      {(task.labels.length > 0 || task.needsAssignee) && (
        <div className="row row-wrap" style={{ gap: 4 }}>
          {task.needsAssignee && (
            <span className="badge warn">
              <UserX size={10} /> Needs assignee
            </span>
          )}
          {task.labels.map((l) => (
            <span key={l} className="badge">
              {l}
            </span>
          ))}
        </div>
      )}
      <div className="task-meta">
        {task.dueDate && <span className={`due ${overdue ? 'overdue' : ''}`}>{overdue ? 'Overdue · ' : ''}{fmtDate(task.dueDate)}</span>}
        {task.commentCount > 0 && (
          <span className="row" style={{ gap: 3 }}>
            <MessageSquare size={12} /> {task.commentCount}
          </span>
        )}
        {(task.loggedMinutes > 0 || task.estimateMinutes) && (
          <span className="row" style={{ gap: 3 }} title="Logged / estimate">
            <Clock size={12} /> {hours(task.loggedMinutes)}
            {task.estimateMinutes ? ` / ${hours(task.estimateMinutes)}` : ''}
          </span>
        )}
        <span className="grow" />
        <Avatar person={task.assignee} />
      </div>
    </div>
  );
}, (a, b) => a.task.id === b.task.id && a.dragging === b.dragging && a.overlay === b.overlay);
