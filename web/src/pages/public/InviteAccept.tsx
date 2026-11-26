import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { PublicLayout } from '../../components/PublicLayout';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { ROLE_LABELS } from '../../lib/format';
import { ErrorBox, Field, Loading, useAsync } from '../../components/ui';
import { tr, trn } from '../../lib/i18n';

export default function InviteAccept() {
  const { token } = useParams();
  const { setUser } = useAuth();
  const nav = useNavigate();
  const inv = useAsync(() => api.get(`/auth/invite/${token}`), [token]);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [hprId, setHprId] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError(tr("Passwords do not match"));
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/auth/invite/accept', { token, password, hprId: hprId || undefined, phone: phone || undefined });
      setUser(r.user);
      nav('/staff/settings?enrolMfa=1');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicLayout>
      <div className="auth-card">
        <h1 style={{ marginBottom: 12 }}>{tr("Join the network")}</h1>
        {inv.loading ? <Loading /> : inv.error ? <ErrorBox error={inv.error} /> : (
          <form className="stack" onSubmit={submit}>
            <p className="muted">{trn("{0}, you have been invited to {1} as {2}.", { 0: inv.data.name, 1: <b>{inv.data.org_name}</b>, 2: inv.data.roles.map((r: string) => ROLE_LABELS[r] ?? r).join(', ') })}</p>
            <Field label={tr("Email")}><input className="input" value={inv.data.email} disabled /></Field>
            <Field label={tr("Healthcare Professional Registry (HPR) ID")} hint={tr("Required for doctors. 14 digits, e.g. 71-1000-2000-3000.")}>
              <input className="input mono" value={hprId || inv.data.hpr_id || ''} onChange={(e) => setHprId(e.target.value)} />
            </Field>
            <Field label={tr("Mobile (for critical SMS alerts)")}><input className="input" inputMode="numeric" maxLength={10} value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} /></Field>
            <Field label={tr("Create password")} hint={tr("At least 12 characters with upper case, lower case and a digit.")}><input className="input" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <Field label={tr("Confirm password")}><input className="input" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
            {error && <div className="alert-box error">{error}</div>}
            <button className="btn primary lg block" disabled={busy}>{tr("Create account")}</button>
            <p className="faint">{tr("Next you will set up an authenticator app (two step verification).")}</p>
          </form>
        )}
      </div>
    </PublicLayout>
  );
}
