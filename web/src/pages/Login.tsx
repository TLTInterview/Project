import { CheckCircle2, Clock, FolderKanban, ShieldCheck } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { COMPANY_NAME, Logo } from '../components/Layout';
import { errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [expired] = useState(() => {
    const flag = sessionStorage.getItem('pm:expired') === '1';
    sessionStorage.removeItem('pm:expired');
    return flag;
  });

  if (user) return <Navigate to="/" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const me = await login(email, password);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(me.mustChangePassword ? '/account' : from && from !== '/login' ? from : '/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <aside className="auth-side">
        <div className="brand" style={{ marginBottom: 48 }}>
          <Logo size="lg" />
        </div>
        <div className="eyebrow">Sign in</div>
        <h1 className="page-title" style={{ fontSize: 32, marginTop: 4 }}>Welcome <span style={{ color: 'var(--accent)' }}>back</span></h1>
        <p className="page-sub">
          Plan projects, move work across the board and log your time, all on your organisation's own <a>network</a>.
        </p>
        <div className="stack" style={{ marginTop: 32, gap: 14 }}>
          {[
            { icon: FolderKanban, text: 'Kanban boards for every project' },
            { icon: Clock, text: 'Timers and timesheets built in' },
            { icon: ShieldCheck, text: 'You only see the projects you belong to' },
          ].map(({ icon: Icon, text }) => (
            <div key={text} className="row" style={{ gap: 12, color: 'var(--ink-2)', fontWeight: 500 }}>
              <span className="option-icon" style={{ background: 'var(--surface)' }}>
                <Icon size={16} />
              </span>
              {text}
            </div>
          ))}
        </div>
      </aside>
      <section className="auth-main">
        <form className="auth-card" onSubmit={submit}>
          <div className="row" style={{ marginBottom: 16 }}>
            <span className="step-num">1</span>
            <span style={{ fontWeight: 700 }}>Sign in with your work account</span>
          </div>
          <div className="card card-pad stack">
            {expired && (
              <div className="alert info">
                <CheckCircle2 size={16} /> Your session ended after a period of inactivity. Please sign in again.
              </div>
            )}
            {error && <div className="alert bad">{error}</div>}
            <label className="field">
              <span className="label">Email</span>
              <input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </label>
            <label className="field">
              <span className="label">Password</span>
              <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
            <button className="btn primary" style={{ height: 42 }} disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </div>
          <p className="help" style={{ marginTop: 12 }}>
            Forgot your password? Ask an administrator to reset it.
          </p>
          <p className="help" style={{ marginTop: 32, color: 'var(--ink-4)' }}>
            © {new Date().getFullYear()} {COMPANY_NAME}
          </p>
        </form>
      </section>
    </div>
  );
}
