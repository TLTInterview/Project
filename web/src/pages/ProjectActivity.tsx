import { useInfiniteQuery } from '@tanstack/react-query';
import { Avatar, Empty, Spinner } from '../components/ui';
import { get } from '../lib/api';
import { fmtDateTime, hours, STATUS_LABEL } from '../lib/format';
import type { Activity, ProjectStatus } from '../lib/types';
import { projectPeople } from './Board';
import { useProject } from './ProjectLayout';
import { describeChange } from './TaskDrawer';

export function ProjectActivityPage() {
  const project = useProject();
  const people = projectPeople(project);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? 'a former member';
  const { data, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['activity', project.id],
    queryFn: ({ pageParam }) => get<Activity[]>(`/projects/${project.id}/activity${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => (last.length === 50 ? last[last.length - 1].createdAt : undefined),
  });
  const items = data?.pages.flat() ?? [];

  const describe = (a: Activity) => {
    const d = a.details as Record<string, unknown>;
    if (a.entityType === 'task') return `${describeChange(a, nameOf)}${d.title ? ` (“${d.title}”)` : ''}`;
    if (a.entityType === 'member') return a.action === 'added' ? `added ${d.name} to the project` : `removed ${d.name}${d.unassignedTasks ? ` (${d.unassignedTasks} task(s) unassigned)` : ''}`;
    if (a.entityType === 'column') return a.action === 'reordered' ? 'reordered the board columns' : `${a.action} column ${d.name ?? ''}`;
    if (a.entityType === 'comment') return a.action === 'created' ? 'commented on a task' : 'deleted a comment';
    if (a.entityType === 'time_entry') return a.action === 'created' ? `logged ${hours(Number(d.minutes))}` : a.action === 'timer_corrected' ? 'corrected a long-running timer' : `${a.action} a time entry`;
    if (a.entityType === 'project') {
      if (a.action === 'lead_changed') return `changed the Team Lead from ${nameOf(String(d.from))} to ${nameOf(String(d.to))}`;
      if (a.action === 'updated') {
        const status = (d.status as { to?: ProjectStatus } | undefined)?.to;
        return status ? `set the status to ${STATUS_LABEL[status]}` : `updated ${Object.keys(d).join(', ')}`;
      }
      return `${a.action} the project`;
    }
    return a.action;
  };

  return (
    <div className="page" style={{ paddingTop: 0 }}>
      <section className="card">
        <div className="card-head">
          <div className="section-title">Activity log</div>
          <span className="small muted">Who changed what, and when</span>
        </div>
        <div className="card-body">
          {isLoading ? (
            <Spinner />
          ) : !items.length ? (
            <Empty title="No activity yet" />
          ) : (
            <div className="timeline">
              {items.map((a) => (
                <div key={a.id} className="timeline-item">
                  <Avatar person={a.actor} />
                  <div className="grow">
                    <b>{a.actor.name}</b> {describe(a)}
                    <div className="small muted">{fmtDateTime(a.createdAt)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {hasNextPage && (
            <button className="btn sm" style={{ marginTop: 12 }} onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
              Load older activity
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
