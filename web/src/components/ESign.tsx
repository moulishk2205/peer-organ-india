import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle, Clock, PaperPlaneTilt, PenNib, Signature, XCircle } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useLiveRefresh } from '../lib/live';
import { fmtDateTime, fmtRelative } from '../lib/format';
import { Badge, Card, Field, Loading, Modal, useAction, useAsync } from './ui';
import { tr, trn } from '../lib/i18n';

type Sig = { id: string; signer_kind: string; position: string | null; signer_name: string; designation: string | null; phone: string | null; status: string; method: string | null; aadhaar_last4: string | null; signed_at: string | null; declined_reason: string | null; mine: boolean };
type Req = { id: string; request_no: string; form: 'FORM_8' | 'FORM_10'; status: string; payload_hash: string; document_id: string | null; created_at: string; expires_at: string; completed_at: string | null; closed_reason: string | null; signatures: Sig[] };

const METHOD: Record<string, string> = { MOBILE_OTP: 'mobile OTP', AADHAAR_ESIGN: tr("Aadhaar eSign"), STAFF_PASSWORD: 'password', STAFF_TOTP: 'authenticator' };
const TITLE = { FORM_8: tr("Form 8 · family consent"), FORM_10: tr("Form 10 · brain-stem death certificate") };

function SignModal({ sig, req, onClose, onDone }: { sig: Sig; req: Req; onClose: () => void; onDone: (r: Req[]) => void }) {
  const { user } = useAuth();
  const [secret, setSecret] = useState('');
  const [agree, setAgree] = useState(false);
  const [decline, setDecline] = useState(false);
  const [reason, setReason] = useState('');
  const { busy, run } = useAction();
  const totp = !!user?.mfa_enabled;
  const sign = async () => {
    const r = await run(() => api.post<Req[]>(`/esign/signatures/${sig.id}/sign`, { ...(totp ? { code: secret } : { password: secret }), agree: true }), tr("Signed"));
    if (r) onDone(r);
  };
  const doDecline = async () => {
    const r = await run(() => api.post<Req[]>(`/esign/signatures/${sig.id}/decline`, { reason }), tr("Declined; the coordinator has been told"));
    if (r) onDone(r);
  };
  return (
    <Modal open onClose={onClose} title={tr("Sign {0}", TITLE[req.form])} footer={decline
      ? <><button className="btn" onClick={() => setDecline(false)}>{tr("Back")}</button><button className="btn danger" disabled={busy || reason.length < 5} onClick={doDecline}>{tr("Decline to sign")}</button></>
      : <><button className="btn ghost" onClick={() => setDecline(true)}>{tr("Decline…")}</button><span className="grow" /><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || !agree || !secret} onClick={sign}><PenNib size={16} aria-hidden />{" "}{tr("Sign")}</button></>}>
      {decline ? (
        <Field label={tr("Why are you declining? (the coordinator sees this)")}><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      ) : (
        <div className="stack">
          <p>{trn("You are signing as {0}. Your signature attests to the exact content below; if anything is wrong, decline and ask the coordinator to correct the case first.", { 0: <strong>{sig.designation ?? sig.signer_name}</strong> })}</p>
          <a className="btn sm" href={`/api/esign/requests/${req.id}/preview.pdf`} target="_blank" rel="noreferrer" style={{ width: 'fit-content' }}>{tr("Read the form (PDF preview)")}</a>
          <div className="faint small mono" style={{ overflowWrap: 'anywhere' }}>{trn("Content fingerprint (SHA-256) {0}", { 0: req.payload_hash })}</div>
          <label className="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />{" "}{tr("I have read the form and confirm it is correct.")}</label>
          <Field label={totp ? tr("Code from your authenticator app") : tr("Your password, to confirm it is you")}>
            <input className="input" type={totp ? 'text' : 'password'} inputMode={totp ? 'numeric' : undefined} maxLength={totp ? 6 : 200} autoComplete={totp ? 'one-time-code' : 'current-password'} value={secret} onChange={(e) => setSecret(totp ? e.target.value.replace(/\D/g, '') : e.target.value)} />
          </Field>
        </div>
      )}
    </Modal>
  );
}

/** Online signatures for one form on a donor case. */
export function ESignPanel({ caseId, form, ready, notReadyText }: { caseId: string; form: 'FORM_8' | 'FORM_10'; ready: boolean; notReadyText: string }) {
  const { can } = useAuth();
  const q = useAsync(() => api.get<Req[]>(`/esign/cases/${caseId}`), [caseId]);
  useLiveRefresh(q.reload);
  const [signing, setSigning] = useState<{ sig: Sig; req: Req } | null>(null);
  const [devLink, setDevLink] = useState<string | null>(null);
  const { busy, run } = useAction();
  if (q.loading) return <Card title={TITLE[form]}><Loading /></Card>;
  const all = (q.data ?? []).filter((r) => r.form === form);
  const current = all.find((r) => r.status === 'PENDING') ?? all.find((r) => r.status === 'COMPLETED') ?? all[0];
  const canStart = form === 'FORM_8' ? can('TRANSPLANT_COORDINATOR') : can('BRAIN_DEATH_BOARD', 'TRANSPLANT_COORDINATOR');
  const start = async () => {
    const r = await run(() => api.post<{ requests: Req[]; devLink?: string }>(`/esign/cases/${caseId}/${form === 'FORM_8' ? 'form8' : 'form10'}`, {}), form === 'FORM_8' ? tr("Signing link sent to the family by SMS") : tr("Board members asked to sign"));
    if (r) { q.setData(r.requests); setDevLink(r.devLink ?? null); }
  };
  const signedCount = current ? current.signatures.filter((s) => s.status === 'SIGNED').length : 0;
  return (
    <Card title={<span className="row" style={{ gap: 8 }}><Signature size={18} aria-hidden />{" "}{trn("{0} · online signatures", { 0: TITLE[form] })}</span>} actions={current && <Badge tone={current.status === 'COMPLETED' ? 'ok' : current.status === 'PENDING' ? 'warn' : 'danger'}>{current.status === 'PENDING' ? tr("{0} of {1} signed", signedCount, current.signatures.length) : current.status.charAt(0) + current.status.slice(1).toLowerCase()}</Badge>}>
      {!current || ['CANCELLED', 'EXPIRED', 'DECLINED'].includes(current.status) ? (
        <div className="stack">
          {current && <div className="alert-box warn">{trn("Last request {0} {1}", { 0: current.request_no, 1: current.status.toLowerCase() })}{current.closed_reason ? `: ${current.closed_reason}` : ''}.</div>}
          <p className="muted small">{form === 'FORM_8'
            ? tr("Send the consent form to the family member’s mobile. They read it on their phone and sign with a one-time code or Aadhaar eSign; you sign as witness here. No paper, no scanning.")
            : tr("Ask the four Board members to sign the certificate in the app. Each re-confirms with their password or authenticator code.")}</p>
          {ready ? (canStart && <button className="btn primary" disabled={busy} onClick={start} style={{ width: 'fit-content' }}><PaperPlaneTilt size={16} aria-hidden /> {form === 'FORM_8' ? tr("Send to the family for signature") : tr("Start Board signatures")}</button>) : <p className="faint small">{notReadyText}</p>}
        </div>
      ) : (
        <div className="stack">
          <ul className="esign-list">
            {current.signatures.map((s) => (
              <li key={s.id} className={s.status.toLowerCase()}>
                <span className="esign-icon">{s.status === 'SIGNED' ? <CheckCircle size={20} weight="fill" aria-label={tr("Signed")} /> : s.status === 'DECLINED' ? <XCircle size={20} weight="fill" aria-label={tr("Declined")} /> : <Clock size={20} aria-label={tr("Waiting")} />}</span>
                <span className="who">
                  <strong>{s.signer_name}</strong>{s.mine && <Badge tone="info">{tr("You")}</Badge>}
                  <span className="faint small">{s.designation}{s.phone ? ` · ${s.phone}` : ''}</span>
                </span>
                <span className="when small">
                  {s.status === 'SIGNED' ? <>{trn("Signed {0} by {1}", { 0: fmtRelative(s.signed_at), 1: METHOD[s.method ?? ''] ?? s.method })}{s.aadhaar_last4 ? ` (••••${s.aadhaar_last4})` : ''}</> : s.status === 'DECLINED' ? <span className="danger-text">{trn("Declined: {0}", { 0: s.declined_reason })}</span> : tr("Waiting")}
                </span>
                {s.mine && s.status === 'PENDING' && current.status === 'PENDING' && <button className="btn sm primary" onClick={() => setSigning({ sig: s, req: current })}><PenNib size={14} aria-hidden />{" "}{tr("Sign")}</button>}
              </li>
            ))}
          </ul>
          {current.status === 'PENDING' && (
            <div className="row">
              <span className="faint small">{trn("Open until {0} · {1}", { 0: fmtDateTime(current.expires_at), 1: current.request_no })}</span>
              <span className="grow" />
              {form === 'FORM_8' && can('TRANSPLANT_COORDINATOR') && current.signatures.some((s) => s.signer_kind === 'FAMILY' && s.status === 'PENDING') && (
                <button className="btn sm" disabled={busy} onClick={async () => { const r = await run(() => api.post<{ devLink?: string }>(`/esign/requests/${current.id}/resend`, {}), tr("A new link was sent; the old one no longer works")); if (r) setDevLink(r.devLink ?? null); }}>{tr("Resend link")}</button>
              )}
              {can('TRANSPLANT_COORDINATOR', 'BRAIN_DEATH_BOARD') && <button className="btn sm ghost" disabled={busy} onClick={async () => { const reason = window.prompt(tr("Why cancel this signature request?")); if (reason && reason.length >= 5) { const r = await run(() => api.post<Req[]>(`/esign/requests/${current.id}/cancel`, { reason }), tr("Request cancelled")); if (r) q.setData(r); } }}>{tr("Cancel")}</button>}
            </div>
          )}
          {current.status === 'COMPLETED' && <div className="alert-box info">{trn("Signed by everyone {0}. The signed PDF is in {1}, waiting for second-person verification.", { 0: fmtDateTime(current.completed_at), 1: <Link to={`/staff/cases/${caseId}?tab=documents`}>{tr("Documents")}</Link> })}</div>}
          {devLink && <div className="alert-box info small">{trn("Demo mode: the family’s SMS link is {0}", { 0: <a href={devLink} target="_blank" rel="noreferrer">{devLink}</a> })}</div>}
        </div>
      )}
      {signing && <SignModal sig={signing.sig} req={signing.req} onClose={() => setSigning(null)} onDone={(r) => { q.setData(r); setSigning(null); }} />}
    </Card>
  );
}

/** Dashboard list of forms waiting for the signed-in staff member. */
export function MySignatures() {
  const q = useAsync(() => api.get<{ id: string; form: string; request_no: string; case_id: string; case_no: string; expires_at: string }[]>('/esign/mine'), []);
  useLiveRefresh(q.reload);
  if (!q.data?.length) return null;
  return (
    <Card title={<span className="row" style={{ gap: 8 }}><PenNib size={18} aria-hidden />{" "}{tr("Waiting for your signature")}</span>} className="accent">
      <div className="stack" style={{ '--gap': '8px' } as React.CSSProperties}>
        {q.data.map((s) => (
          <Link key={s.id} to={`/staff/cases/${s.case_id}?tab=${s.form === 'FORM_8' ? 'consent' : 'braindeath'}`} className="priority danger">
            <span className="n"><PenNib size={18} aria-hidden /></span>
            <span>{s.form === 'FORM_8' ? tr("Form 8 (family consent, as witness)") : tr("Form 10 (brain-stem death certificate)")}{" "}{trn("for {0} · open until {1}", { 0: s.case_no, 1: fmtDateTime(s.expires_at) })}</span>
          </Link>
        ))}
      </div>
    </Card>
  );
}
