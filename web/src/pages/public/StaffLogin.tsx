import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Field } from '../../components/ui';
import { tr } from '../../lib/i18n';

/** Authority sign in: work email, password, then the authenticator code. Rendered inside SignIn. */
export function StaffSignInForm() {
  const { setUser, refresh, mfaPending } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next') && params.get('next')!.startsWith('/staff') ? params.get('next')! : '/staff';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'password' | 'mfa'>(mfaPending ? 'mfa' : 'password');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (step === 'password') {
        const r = await api.post('/auth/staff/login', { email, password });
        if (r.mfaRequired) setStep('mfa');
        else {
          setUser(r.user);
          nav(r.user.mfaRequired ? '/staff/settings?enrolMfa=1' : landing(r.user.roles, next));
        }
      } else {
        const r = await api.post('/auth/staff/mfa', { code });
        setUser(r.user);
        await refresh();
        nav(landing(r.user.roles, next));
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1 style={{ margin: '0 0 16px' }}>{step === 'password' ? tr("Authority sign in") : tr("Two step verification")}</h1>
      <form className="stack" onSubmit={submit}>
        {step === 'password' ? (
          <>
            <Field label={tr("Work email")}><input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label={tr("Password")}><input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          </>
        ) : (
          <Field label={tr("6-digit code from your authenticator app")}>
            <input className="input mono" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </Field>
        )}
        {error && <div className="alert-box error" role="alert">{error}</div>}
        <button className="btn primary lg block" disabled={busy}>{busy ? tr("Please wait…") : step === 'password' ? tr("Continue") : tr("Verify")}</button>
      </form>
      <p className="faint" style={{ marginTop: 16 }}>
        {tr("Accounts are created only by invitation from your hospital administrator or the State authority. Five failed attempts lock the account for 15 minutes. All sign ins are audited.")}
      </p>
    </>
  );
}

/** Where a staff member lands after signing in: blood centre officers go to their own workspace. */
export function landing(roles: string[], next = '/staff') {
  return next === '/staff' && roles.length > 0 && roles.every((r) => r === 'BLOOD_BANK_OFFICER') ? '/staff/blood' : next;
}
