import { useQuery } from '@tanstack/react-query';
import { Activity, Clock, Info, KanbanSquare } from 'lucide-react';
import { NavLink, Outlet, useOutletContext, useParams } from 'react-router-dom';
import { Empty, HealthBadge, Spinner } from '../components/ui';
import { ApiError, get } from '../lib/api';
import { STATUS_LABEL } from '../lib/format';
import type { ProjectDetail } from '../lib/types';

export function useProjectQuery(projectId: string) {
  return useQuery({ queryKey: ['project', projectId], queryFn: () => get<ProjectDetail>(`/projects/${projectId}`) });
}

export function useProject() {
  return useOutletContext<ProjectDetail>();
}

export function ProjectLayout() {
  const { projectId = '' } = useParams();
  const { data: project, error, isLoading } = useProjectQuery(projectId);

  if (isLoading) return <Spinner />;
  if (error || !project) {
    return (
      <div className="page">
        <div className="card">
          <Empty title={error instanceof ApiError && error.status === 404 ? 'Project not found' : 'Could not load project'}>
            {error instanceof ApiError && error.status === 404 ? 'It may have been deleted, or you no longer have access to it.' : (error as Error | null)?.message}
          </Empty>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="page" style={{ paddingBottom: 0 }}>
        <div className="page-head" style={{ marginBottom: 16 }}>
          <div>
            <div className="eyebrow">
              {project.code} · {project.client || 'Project'}
            </div>
            <h1 className="page-title">{project.name}</h1>
            <div className="row row-wrap" style={{ marginTop: 8 }}>
              <span className="badge info">{STATUS_LABEL[project.status]}</span>
              <HealthBadge health={project.health} />
              <span className="small muted">
                {project.stats.done}/{project.stats.total} tasks done · Lead: {project.lead.name}
              </span>
            </div>
          </div>
        </div>
        <nav className="tabs" style={{ marginBottom: 20 }}>
          <NavLink to="board" className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
            <KanbanSquare size={15} /> Board
          </NavLink>
          <NavLink to="overview" className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
            <Info size={15} /> Overview & team
          </NavLink>
          <NavLink to="activity" className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
            <Activity size={15} /> Activity
          </NavLink>
          {project.permissions.canManage && (
            <NavLink to="time" className={({ isActive }) => `tab ${isActive ? 'active' : ''}`}>
              <Clock size={15} /> Timesheet
            </NavLink>
          )}
        </nav>
      </div>
      <Outlet context={project} />
    </div>
  );
}
