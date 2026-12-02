import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AtSign, Bell, Briefcase, CalendarClock, MessageSquare, UserPlus, UserX } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, post } from '../lib/api';
import { timeAgo } from '../lib/format';
import type { Notification } from '../lib/types';
import { Empty, useClickOutside } from './ui';

const ICON: Record<string, typeof Bell> = {
  PROJECT_ASSIGNED: Briefcase,
  TASK_ASSIGNED: UserPlus,
  TASK_UNASSIGNED: UserX,
  MENTION: AtSign,
  COMMENT: MessageSquare,
  DUE_SOON: CalendarClock,
  OVERDUE: CalendarClock,
};

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useClickOutside<HTMLDivElement>(open, () => setOpen(false));
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => get<{ items: Notification[]; unreadCount: number }>('/notifications'),
    refetchInterval: 120_000,
  });
  const readAll = useMutation({
    mutationFn: () => post('/notifications/read-all'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const openItem = async (n: Notification) => {
    setOpen(false);
    if (!n.readAt) {
      await post(`/notifications/${n.id}/read`).catch(() => undefined);
      qc.invalidateQueries({ queryKey: ['notifications'] });
    }
    if (n.link) navigate(n.link);
  };

  const unread = data?.unreadCount ?? 0;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="icon-btn" onClick={() => setOpen((o) => !o)} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
        <Bell size={18} />
        {unread > 0 && <span className="count-badge">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="popover notif-panel">
          <div className="card-head" style={{ padding: '12px 16px' }}>
            <div className="section-title">Notifications</div>
            <button className="btn ghost sm" disabled={!unread || readAll.isPending} onClick={() => readAll.mutate()}>
              Mark all read
            </button>
          </div>
          <div className="notif-list">
            {!data?.items.length && <Empty icon={<Bell size={20} />} title="You're all caught up" />}
            {data?.items.map((n) => {
              const Icon = ICON[n.type] ?? Bell;
              return (
                <button key={n.id} className={`notif ${n.readAt ? '' : 'unread'}`} onClick={() => openItem(n)}>
                  <span className={`notif-dot ${n.readAt ? 'read' : ''}`} />
                  <span className="option-icon" style={{ width: 30, height: 30 }}>
                    <Icon size={15} />
                  </span>
                  <span className="grow">
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{n.title}</div>
                    {n.body && <div className="small muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.body}</div>}
                    <div className="small" style={{ color: 'var(--ink-4)' }}>{timeAgo(n.createdAt)}</div>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
