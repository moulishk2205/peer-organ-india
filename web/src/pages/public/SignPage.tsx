import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle, DeviceMobile, FileText, IdentificationCard, PenNib, XCircle } from '@phosphor-icons/react';
import { api } from '../../lib/api';
import { fmtDateTime, title } from '../../lib/format';
import { Field, Loading } from '../../components/ui';
import { OrganIcon } from '../../components/brand';
import '../citizen/citizen.css';
import { tr, trn } from '../../lib/i18n';

type View = {
  form: 'FORM_8'; requestNo: string; status: string; signatureStatus: string; expiresAt: string; phone: string | null;
  signer: { name: string; designation: string }; hospital: { name: string; city: string | null }; deceased: { name: string | null; age: number; sexLabel: string };
  consenter: { name: string; relationship: string }; organs: string[]; tissues: string[]; counsellor: string; declaration: string; payloadHash: string; aadhaarEsign: boolean;
};

/**
 * The page a family member opens from the SMS. No account needed: the personal link plus a
 * one-time code (or Aadhaar eSign) identifies them. Written for a hard day: short, plain, calm.
 */
export default function SignPage() {
  const { token } = useParams();
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [method, setMethod] = useState<'MOBILE_OTP' | 'AADHAAR_ESIGN'>('MOBILE_OTP');
  const [aadhaar, setAadhaar] = useState('');
  const [sent, setSent] = useState<{ to: string; devCode?: string } | null>(null);
  const [code, setCode] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [done, setDone] = useState<'signed' | 'declined' | null>(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (done) document.getElementById('sign-result')?.focus();
  }, [done]);
  const load = () => api.get<View>(`/esign/public/${token}`).then(setV).catch((e) => setErr((e as Error).message));
  useEffect(() => {
    document.title = tr("Sign the consent form · Peer Organ India");
    void load();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setMsg(null);
    try {
      return await fn();
    } catch (e) {
      setMsg((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const sendCode = () => act(async () => setSent(await api.post(`/esign/public/${token}/otp`, { method, aadhaar: method === 'AADHAAR_ESIGN' ? aadhaar : undefined })));
  const sign = () => act(async () => { await api.post(`/esign/public/${token}/sign`, { method, code, agree: true }); setDone('signed'); await load(); });
  const decline = () => act(async () => { await api.post(`/esign/public/${token}/decline`, { reason }); setDone('declined'); await load(); });

  return (
    <div className="cz sign-page">
      <header className="cz-top"><div className="cz-top-inner"><span className="cz-brand"><img src="/favicon.svg" alt="" width={28} height={28} /><span>{tr("Peer Organ India")}</span></span></div></header>
      <main id="main" className="cz-main sign-main">
        {err ? (
          <section className="cz-card"><h1 className="sign-h1">{tr("This link cannot be used")}</h1><p className="muted">{err}</p><p className="muted">{tr("Please call the hospital’s transplant coordinator and ask for a new link.")}</p></section>
        ) : !v ? <Loading /> : (
          <>
            <section className="cz-card">
              <div className="sign-kicker"><FileText size={16} aria-hidden /> {v.hospital.name}{v.hospital.city ? `, ${v.hospital.city}` : ''}</div>
              <h1 className="sign-h1">{tr("Consent for organ donation")}</h1>
              <p className="muted">{tr("Form 8 under the Transplantation of Human Organs and Tissues Rules, 2014. Please read it fully. You can call the coordinator with any question before signing.")}</p>
              <dl className="sign-dl">
                <dt>{tr("Your family member")}</dt><dd>{trn("{0}, {1} years", { 0: v.deceased.name ?? '—', 1: v.deceased.age })}</dd>
                <dt>{tr("You")}</dt><dd>{v.consenter.name}, {v.consenter.relationship.toLowerCase()}</dd>
                <dt>{tr("Counsellor")}</dt><dd>{v.counsellor}</dd>
              </dl>
              <p className="sign-decl">{v.declaration}</p>
              <div className="sign-organs" aria-label={tr("Organs and tissues")}>
                {[...v.organs, ...v.tissues].map((o) => <span key={o}><OrganIcon organ={o} size={16} />{title(o)}</span>)}
              </div>
            </section>

            {v.signatureStatus === 'SIGNED' || done === 'signed' ? (
              <section className="cz-card sign-result ok">
                <CheckCircle size={36} weight="fill" aria-hidden />
                <h2 id="sign-result" tabIndex={-1}>{tr("Thank you. Your signature is recorded.")}</h2>
                <p className="muted">{tr("Your family’s decision will help others live. The hospital team will stay in touch with you.")}</p>
                {v.status === 'COMPLETED' ? <a className="btn primary" href={`/api/esign/public/${token}/copy.pdf`}>{tr("Download your signed copy")}</a> : <p className="faint small">{tr("A signed copy will be available from this link once the hospital witness has signed.")}</p>}
              </section>
            ) : v.signatureStatus === 'DECLINED' || done === 'declined' ? (
              <section className="cz-card sign-result"><XCircle size={36} weight="fill" aria-hidden /><h2 id="sign-result" tabIndex={-1}>{tr("You chose not to sign.")}</h2><p className="muted">{tr("The hospital has been told. You do not need to do anything else. If you change your mind, call the coordinator.")}</p></section>
            ) : v.status !== 'PENDING' ? (
              <section className="cz-card"><h2>{tr("This form is closed")}</h2><p className="muted">{trn("It is {0}. Please call the hospital for a new link if you still need to sign.", { 0: v.status.toLowerCase() })}</p></section>
            ) : declining ? (
              <section className="cz-card">
                <h2>{tr("Not signing")}</h2>
                <Field label={tr("Tell the hospital why (a few words is enough)")}><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                {msg && <div className="alert-box error" role="alert">{msg}</div>}
                <div className="row"><button className="btn" onClick={() => setDeclining(false)}>{tr("Back")}</button><button className="btn danger" disabled={busy || reason.length < 3} onClick={decline}>{tr("I do not want to sign")}</button></div>
              </section>
            ) : (
              <section className="cz-card">
                <h2 className="row" style={{ gap: 8 }}><PenNib size={20} aria-hidden />{" "}{tr("Sign")}</h2>
                <div className="sign-methods" role="radiogroup" aria-label={tr("How to sign")}>
                  <button role="radio" aria-checked={method === 'MOBILE_OTP'} className={method === 'MOBILE_OTP' ? 'on' : ''} onClick={() => { setMethod('MOBILE_OTP'); setSent(null); setCode(''); }}><DeviceMobile size={20} aria-hidden /><span><strong>{tr("Code to my mobile")}</strong><small>{trn("Sent to {0}", { 0: v.phone })}</small></span></button>
                  {v.aadhaarEsign && <button role="radio" aria-checked={method === 'AADHAAR_ESIGN'} className={method === 'AADHAAR_ESIGN' ? 'on' : ''} onClick={() => { setMethod('AADHAAR_ESIGN'); setSent(null); setCode(''); }}><IdentificationCard size={20} aria-hidden /><span><strong>{tr("Aadhaar eSign")}</strong><small>{tr("Code to your Aadhaar-linked mobile")}</small></span></button>}
                </div>
                {method === 'AADHAAR_ESIGN' && <Field label={tr("Your Aadhaar number")} hint={tr("Only the last four digits are kept. Demo: 567890123458")}><input className="input mono" inputMode="numeric" maxLength={12} value={aadhaar} onChange={(e) => setAadhaar(e.target.value.replace(/\D/g, ''))} /></Field>}
                {!sent ? (
                  <button className="btn primary lg" disabled={busy || (method === 'AADHAAR_ESIGN' && aadhaar.length !== 12)} onClick={sendCode}>{tr("Send me the code")}</button>
                ) : (
                  <>
                    <Field label={tr("Code sent to {0}", sent.to)} hint={sent.devCode ? tr("Demo mode: the code is {0}", sent.devCode) : tr("It can take a minute to arrive")}>
                      <input className="input mono sign-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
                    </Field>
                    <label className="check" style={{ alignItems: 'flex-start' }}><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} style={{ marginTop: 3 }} /> <span>{tr("I have read the form. I give this consent freely and understand that no payment is involved.")}</span></label>
                    <button className="btn primary lg" disabled={busy || code.length !== 6 || !agree} onClick={sign}><PenNib size={18} aria-hidden />{" "}{tr("Sign the consent form")}</button>
                  </>
                )}
                {msg && <div className="alert-box error" role="alert">{msg}</div>}
                <button className="btn ghost sm" onClick={() => setDeclining(true)} style={{ width: 'fit-content' }}>{tr("I do not want to sign")}</button>
                <p className="faint small">{trn("This link is personal and works until {0}. Form fingerprint {1}…", { 0: fmtDateTime(v.expiresAt), 1: v.payloadHash.slice(0, 16) })}</p>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
