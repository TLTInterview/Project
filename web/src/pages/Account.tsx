import { AlertTriangle } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../components/ui';
import { errorMessage, post } from '../lib/api';
import { useAuth, useMe } from '../lib/auth';
import { ROLE_LABEL } from '../lib/format';

export function AccountPage() {
  const me = useMe();
  const { refresh } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (next !== confirm) return setError('The new passwords do not match.');
    if (next.length < 10) return setError('Use at least 10 characters.');
    setBusy(true);
    try {
      await post('/auth/change-password', { currentPassword: current, newPassword: next });
      toast('Password updated. Other sessions were signed out.');
      const forced = me.mustChangePassword;
      await refresh();
      setCurrent('');
      setNext('');
      setConfirm('');
      if (forced) navigate('/');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page" style={{ maxWidth: 640 }}>
      <div className="page-head">
        <div>
          <div className="eyebrow">Account</div>
          <h1 className="page-title">{me.name}</h1>
          <p className="page-sub">
            {me.email} · {ROLE_LABEL[me.role]}
          </p>
        </div>
      </div>
      {me.mustChangePassword && (
        <div className="alert warn" style={{ marginBottom: 16 }}>
          <AlertTriangle size={16} /> Your password was set by an administrator. Choose your own password to continue.
        </div>
      )}
      <form className="card" onSubmit={submit}>
        <div className="card-head">
          <div className="section-title">Change password</div>
        </div>
        <div className="card-body stack">
          {error && <div className="alert bad">{error}</div>}
          <label className="field">
            <span className="label">Current password</span>
            <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
          </label>
          <label className="field">
            <span className="label">New password</span>
            <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={10} />
            <span className="help">At least 10 characters.</span>
          </label>
          <label className="field">
            <span className="label">Confirm new password</span>
            <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </label>
          <div>
            <button className="btn primary" disabled={busy}>
              {busy ? 'Saving…' : 'Update password'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
