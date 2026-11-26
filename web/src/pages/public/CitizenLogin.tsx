import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { tr, trn } from '../../lib/i18n';
import { Field } from '../../components/ui';

/** Citizen sign in: mobile number and a one time code. Rendered inside SignIn. */
export function CitizenSignInForm() {
  const { setUser } = useAuth();
  const nav = useNavigate();
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/auth/citizen/otp', { phone });
      setSent(true);
      setDevCode(r.devCode ?? null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const verify = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/auth/citizen/verify', { phone, code, name: name || undefined });
      setUser(r.user);
      nav('/me');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    <h1 style={{ marginBottom: 4 }}>{tr("Sign in with your mobile")}</h1>
    <p className="muted" style={{ marginBottom: 16 }}>{tr("For donors, families and patients. We will send a one-time code.")}</p>
    {!sent ? (
      <form className="stack" onSubmit={send}>
        <Field label={tr("Mobile number")}>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <span className="mono muted">+91</span>
            <input className="input" aria-label={tr("Mobile number")} inputMode="numeric" autoComplete="tel-national" pattern="[6-9]\d{9}" maxLength={10} required value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} />
          </div>
        </Field>
        <Field label={tr("Your name (first time only)")}><input className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {error && <div className="alert-box error" role="alert">{error}</div>}
        <button className="btn primary lg block" disabled={busy}>{tr("Send OTP")}</button>
      </form>
    ) : (
      <form className="stack" onSubmit={verify}>
        <Field label={tr("Enter the 6-digit code")} hint={`+91 ${phone}`}>
          <input className="input mono" style={{ fontSize: 20, letterSpacing: '0.4em', textAlign: 'center' }} inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}" required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        </Field>
        {devCode && <div className="alert-box info">{trn("Demo mode — your OTP is {0} (in production it is sent by SMS).", { 0: <b className="mono">{devCode}</b> })}</div>}
        {error && <div className="alert-box error" role="alert">{error}</div>}
        <button className="btn primary lg block" disabled={busy}>{tr("Verify & continue")}</button>
        <button type="button" className="btn ghost" onClick={() => { setSent(false); setCode(''); }}>{tr("Change number")}</button>
      </form>
    )}
    </>
  );
}
