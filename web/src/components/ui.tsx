import { AlertTriangle, CheckCircle2, Clock3, X, XCircle } from 'lucide-react';
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { avatarColor, HEALTH, initials, PRIORITY_LABEL } from '../lib/format';
import type { Health, Priority } from '../lib/types';

export function Avatar({ person, size }: { person: { id: string; name: string } | null | undefined; size?: 'lg' }) {
  if (!person) {
    return (
      <span className={`avatar avatar-empty ${size ?? ''}`} title="Unassigned">
        ?
      </span>
    );
  }
  return (
    <span className={`avatar ${size ?? ''}`} style={{ background: avatarColor(person.id) }} title={person.name}>
      {initials(person.name)}
    </span>
  );
}

export function HealthBadge({ health }: { health: Health }) {
  const h = HEALTH[health];
  const Icon = health === 'ON_TRACK' ? CheckCircle2 : health === 'AT_RISK' ? AlertTriangle : health === 'DELAYED' ? XCircle : Clock3;
  return (
    <span className={`badge ${h.tone}`}>
      <Icon size={11} strokeWidth={2.5} aria-hidden /> {h.label}
    </span>
  );
}

export function PriorityTag({ priority }: { priority: Priority }) {
  const bars = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 }[priority];
  return (
    <span className={`prio prio-${priority}`} title={`${PRIORITY_LABEL[priority]} priority`}>
      <svg width="12" height="10" viewBox="0 0 12 10" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <rect key={i} x={i * 3} y={8 - i * 2.4} width="2" height={2 + i * 2.4} rx="0.8" fill="currentColor" opacity={i < bars ? 1 : 0.22} />
        ))}
      </svg>
      {PRIORITY_LABEL[priority]}
    </span>
  );
}

export function Progress({ value, title }: { value: number; title?: string }) {
  return (
    <div className="progress" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} title={title ?? `${value}%`}>
      <span style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

export function Spinner() {
  return (
    <div className="center">
      <div className="spinner" />
    </div>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon">{icon}</div>}
      <div style={{ fontWeight: 700, color: 'var(--ink)' }}>{title}</div>
      {children && <div className="small" style={{ marginTop: 4 }}>{children}</div>}
    </div>
  );
}

export function Modal({
  title,
  eyebrow,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  eyebrow?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEscape(onClose);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head row between" style={{ alignItems: 'flex-start' }}>
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <h2 style={{ fontSize: 20, fontWeight: 800, letterSpacing: '-0.02em' }}>{title}</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function useEscape(fn: () => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && ref.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function useClickOutside<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const ref = useRef<T>(null);
  const cb = useRef(onClose);
  cb.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) cb.current();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);
  return ref;
}

// ---------- toasts ----------
interface Toast {
  id: number;
  text: string;
  tone?: 'bad';
}
const ToastContext = createContext<(text: string, tone?: 'bad') => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone?: 'bad') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toast-wrap" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone ?? ''}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
