import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { tr, trn, getLang, setLang, type Lang } from '../../../lib/i18n';
import { fmtDateTime, fmtRelative, ROLE_LABELS } from '../../../lib/format';
import { Badge, Card, ErrorBox, Field, KV, Loading, PageHeader, useAction, useAsync } from '../../../components/ui';

export default function Settings() {
  const { user, refresh } = useAuth();
  const [params] = useSearchParams();
  const forced = params.get('enrolMfa') === '1' || !!user?.mfaRequired;
  return (
    <>
      <PageHeader eyebrow={tr("Account")} title={tr("Security & settings")} />
      {forced && !user?.mfa_enabled && (
        <div className="alert-box warn" style={{ marginBottom: 16 }}>
          {trn("{0} before you can use the platform. Enrol an authenticator app below.", { 0: <strong>{tr("Multifactor authentication is required")}</strong> })}
        </div>
      )}
      <div className="grid cols-2">
        <div className="stack" style={{ '--gap': '16px' } as React.CSSProperties}>
          <Mfa onDone={refresh} />
          <Password />
          <Preferences />
        </div>
        <div className="stack" style={{ '--gap': '16px' } as React.CSSProperties}>
          <Card title={tr("Profile")}>
            {user && (
              <KV items={[
                [tr("Name"), user.name],
                ['E-mail', user.email],
                [tr("Mobile"), user.phone],
                [tr("Organisation"), user.org_name],
                [tr("Designation"), user.designation],
                [tr("Roles"), user.roles.map((r) => ROLE_LABELS[r] ?? r).join(', ')],
                ['HPR ID', user.hpr_id ? <>{user.hpr_id} {user.hpr_verified ? <Badge tone="ok">{tr("Verified")}</Badge> : <Badge tone="warn">{tr("Unverified")}</Badge>}</> : '—'],
                ['MFA', user.mfa_enabled ? <Badge tone="ok">{tr("Enabled")}</Badge> : <Badge tone="warn">{tr("Not enabled")}</Badge>],
              ]} />
            )}
            <p className="faint" style={{ marginTop: 8 }}>{tr("Roles are managed by your hospital administrator or the State authority.")}</p>
          </Card>
          <Sessions />
        </div>
      </div>
    </>
  );
}

function Mfa({ onDone }: { onDone: () => Promise<void> }) {
  const { user } = useAuth();
  const { busy, run } = useAction();
  const [enrol, setEnrol] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  if (!user) return null;
  const start = async () => {
    const r = await run(() => api.post('/auth/mfa/enroll/start'));
    if (r) setEnrol(r);
  };
  const confirm = async () => {
    const r = await run(() => api.post('/auth/mfa/enroll/confirm', { code }), tr("Multifactor authentication enabled"));
    if (r) { setEnrol(null); setCode(''); await onDone(); }
  };
  return (
    <Card title={tr("Multifactor authentication")}>
      {user.mfa_enabled ? (
        <div className="stack">
          <div className="row"><Badge tone="ok">{tr("Enabled")}</Badge><span className="muted">{tr("Your account requires a 6-digit authenticator code at every sign in.")}</span></div>
          <p className="faint">{tr("Lost your phone? Ask your hospital administrator to reset MFA, then enrol again.")}</p>
        </div>
      ) : enrol ? (
        <div className="stack">
          <p>{tr("1. Scan this code with an authenticator app (Google Authenticator, Microsoft Authenticator, FreeOTP…).")}</p>
          <img className="qr" src={enrol.qr} alt={tr("Authenticator enrolment QR code")} style={{ width: 200, height: 200 }} />
          <p className="small">{tr("Or enter this key manually:")}{" "}<code className="mono">{enrol.secret.match(/.{1,4}/g)?.join(' ')}</code></p>
          <Field label={tr("2. Enter the 6-digit code shown in the app")}>
            <input className="input mono" inputMode="numeric" autoComplete="one-time-code" maxLength={6} style={{ maxWidth: 160, fontSize: 20, letterSpacing: 4 }} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <div className="row"><button className="btn primary" disabled={busy || code.length !== 6} onClick={confirm}>{tr("Verify & enable")}</button><button className="btn" onClick={() => setEnrol(null)}>{tr("Cancel")}</button></div>
        </div>
      ) : (
        <div className="stack">
          <p className="muted">{tr("Protect your account with a time based code from an authenticator app. Phishing-resistant and works offline.")}</p>
          <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={start}>{tr("Set up authenticator")}</button>
        </div>
      )}
    </Card>
  );
}

function Password() {
  const { busy, run } = useAction();
  const [f, setF] = useState({ current: '', next: '', confirm: '' });
  const strong = f.next.length >= 12 && /[a-z]/.test(f.next) && /[A-Z]/.test(f.next) && /\d/.test(f.next);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run(() => api.post('/auth/password', { current: f.current, next: f.next }), tr("Password changed — other sessions signed out"));
    if (r) setF({ current: '', next: '', confirm: '' });
  };
  return (
    <Card title={tr("Change password")}>
      <form className="stack" onSubmit={submit}>
        <Field label={tr("Current password")}><input className="input" type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></Field>
        <Field label={tr("New password")} hint={tr("At least 12 characters with upper case, lower case letters and a digit.")} error={f.next && !strong ? tr("Not strong enough yet") : undefined}>
          <input className="input" type="password" autoComplete="new-password" value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} />
        </Field>
        <Field label={tr("Confirm new password")} error={f.confirm && f.confirm !== f.next ? tr("Passwords do not match") : undefined}><input className="input" type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></Field>
        <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy || !strong || f.next !== f.confirm || !f.current}>{tr("Change password")}</button>
      </form>
    </Card>
  );
}

function Preferences() {
  const { user, setUser } = useAuth();
  const { run } = useAction();
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const changeLang = async (l: Lang) => {
    const r = await run(() => api.patch('/auth/me', { preferredLang: l }));
    if (r?.user) setUser(r.user);
    setLang(l); // reloads the page in the new language
  };
  return (
    <Card title={tr("Preferences")}>
      <div className="stack">
        <Field label={tr("Language")}>
          <select className="input" style={{ maxWidth: 220 }} value={getLang()} onChange={(e) => changeLang(e.target.value as Lang)}>
            <option value="en" lang="en">English</option>
            <option value="ta" lang="ta">தமிழ் (Tamil)</option>
          </select>
        </Field>
        <div className="row">
          <span className="label">{tr("Desktop alerts for critical events")}</span>
          {perm === 'granted' ? <Badge tone="ok">{tr("Enabled")}</Badge> : perm === 'denied' ? <Badge tone="danger">{tr("Blocked in browser settings")}</Badge> : perm === 'unsupported' ? <Badge>{tr("Not supported")}</Badge> : (
            <button className="btn sm" onClick={async () => setPerm(await Notification.requestPermission())}>{tr("Enable")}</button>
          )}
        </div>
        <p className="faint">{tr("Organ offers, viability warnings and custody exceptions also arrive by SMS to your registered mobile.")}</p>
      </div>
    </Card>
  );
}

function Sessions() {
  const s = useAsync(() => api.get<any[]>('/auth/sessions'), []);
  const { busy, run } = useAction();
  const revoke = async (id: string) => {
    const r = await run(() => api.del(`/auth/sessions/${id}`), tr("Session signed out"));
    if (r) await s.reload();
  };
  return (
    <Card title={tr("Active sessions")} pad={false}>
      {s.loading ? <Loading /> : s.error ? <div className="card-body"><ErrorBox error={s.error} /></div> : (
        <table className="table">
          <tbody>
            {s.data!.map((x) => (
              <tr key={x.id}>
                <td className="small">
                  <div>{(x.user_agent ?? tr("Unknown device")).slice(0, 70)}</div>
                  <div className="faint">{trn("{0} · signed in {1} · active {2}", { 0: x.ip, 1: fmtDateTime(x.created_at), 2: fmtRelative(x.last_seen_at) })}</div>
                </td>
                <td className="right">{x.current ? <Badge tone="brand">{tr("This device")}</Badge> : <button className="btn sm" disabled={busy} onClick={() => revoke(x.id)}>{tr("Sign out")}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
