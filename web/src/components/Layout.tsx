import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Clock, FolderKanban, KeyRound, LayoutDashboard, LogOut, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { get } from '../lib/api';
import { useAuth, useMe } from '../lib/auth';
import { ROLE_LABEL } from '../lib/format';
import type { ProjectSummary } from '../lib/types';
import { NotificationBell } from './NotificationBell';
import { TimerChip } from './TimerChip';
import { Avatar, useClickOutside } from './ui';

export const APP_NAME = 'ProjectHub';
export const COMPANY_NAME = 'Thoughtline Digital';

/** Company logo + product name lockup. */
export function Logo({ size = 'md' }: { size?: 'md' | 'lg' }) {
  return (
    <span className={`brand-lockup ${size}`}>
      <img src="/thoughtline-logo.png" alt={COMPANY_NAME} className="brand-logo" />
      <span className="brand-divider" aria-hidden />
      <span className="brand-product">{APP_NAME}</span>
    </span>
  );
}

function UserMenu() {
  const me = useMe();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(open, () => setOpen(false));
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="row" style={{ background: 'none', border: 0, color: 'var(--ink)', cursor: 'pointer', padding: 4 }} onClick={() => setOpen((o) => !o)}>
        <Avatar person={me} />
        <span style={{ textAlign: 'left', lineHeight: 1.2 }}>
          <div style={{ fontWeight: 600, fontSize: 13 }}>{me.name}</div>
          <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>{ROLE_LABEL[me.role]}</div>
        </span>
        <ChevronDown size={14} color="var(--ink-3)" />
      </button>
      {open && (
        <div className="popover menu">
          <div style={{ padding: '6px 10px 8px' }} className="small muted">
            {me.email}
          </div>
          <Link className="menu-item" to="/account" onClick={() => setOpen(false)}>
            <KeyRound size={15} /> Change password
          </Link>
          <div className="menu-sep" />
          <button
            className="menu-item danger"
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
          >
            <LogOut size={15} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function Layout() {
  const me = useMe();
  const { data: projects } = useQuery({ queryKey: ['projects', 'nav'], queryFn: () => get<ProjectSummary[]>('/projects') });

  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand" aria-label={`${APP_NAME} home`}>
          <Logo />
        </Link>
        <div className="topbar-spacer" />
        <TimerChip />
        <NotificationBell />
        <UserMenu />
      </header>
      <div className="body">
        <nav className="rail" aria-label="Main">
          <div className="rail-group">
            <NavLink to="/" end className="rail-link">
              <LayoutDashboard size={17} /> Dashboard
            </NavLink>
            <NavLink to="/projects" end className="rail-link">
              <FolderKanban size={17} /> Projects
            </NavLink>
            <NavLink to="/time" className="rail-link">
              <Clock size={17} /> My time
            </NavLink>
            {me.role === 'ADMIN' && (
              <NavLink to="/users" className="rail-link">
                <Users size={17} /> Users
              </NavLink>
            )}
          </div>
          {!!projects?.length && (
            <div className="rail-group">
              <div className="rail-label">{me.role === 'ADMIN' ? 'Recent projects' : 'Your projects'}</div>
              {projects.slice(0, 12).map((p) => (
                <NavLink key={p.id} to={`/projects/${p.id}`} className="rail-link sub">
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                  <span className="badge code">{p.code}</span>
                </NavLink>
              ))}
            </div>
          )}
        </nav>
        <main className="main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
