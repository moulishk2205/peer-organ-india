import { useEffect, useState } from 'react';
import { CheckCircle, Clock, LockSimple, PencilSimple, ShieldCheck } from '@phosphor-icons/react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { Badge, Field, Loading, Modal, useAction, useAsync } from '../../components/ui';
import { tr, trn, trs } from '../../lib/i18n';

type Req = { id: string; request_no: string; field: string; label: string; old_value: string | null; new_value: string; reason: string; status: string; review_note: string | null; created_at: string; reviewed_at: string | null };
type Profile = {
  name: string; phone: string; email: string | null; dob: string | null; sex: string | null; district: string | null; address: string | null;
  emergency_contact: { name: string; relationship: string; phone: string } | null; preferred_lang: string; notify_sms: boolean; abha_id: string | null;
  aadhaar: { masked: string; verifiedAt: string; locked: boolean } | null; identityVerified: boolean; identity_verified_at: string | null; requests: Req[];
};
type Sensitive = 'name' | 'dob' | 'sex' | 'phone' | 'abha';

const SEX: Record<string, string> = { M: tr("Male"), F: tr("Female"), O: tr("Other") };

function RequestChange({ field, label, current, onClose, onDone }: { field: Sensitive; label: string; current: string; onClose: () => void; onDone: (p: Profile) => void }) {
  const [value, setValue] = useState(field === 'sex' ? 'F' : '');
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const { busy, run } = useAction();
  const sendCode = async () => {
    const r = await run(() => api.post<any>('/profile/phone-otp', { phone: value }), tr("Code sent to the new number"));
    if (r) setSent(r.devCode ?? '');
  };
  const submit = async () => {
    const r = await run(() => api.post<Profile>('/profile/requests', { field, value, reason, otp: field === 'phone' ? code : undefined }), tr("Request sent to the State authority"));
    if (r) onDone(r);
  };
  const ready = value && reason.length >= 10 && (field !== 'phone' || code.length === 6);
  return (
    <Modal open onClose={onClose} title={tr("Change your {0}", label.toLowerCase())} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || !ready} onClick={submit}>{tr("Send request")}</button></>}>
      <div className="stack">
        <p className="muted small">{trn("Your {0} was verified with your identity. A State authority officer checks every change before it applies, usually within two working days. You will get a notification either way.", { 0: label.toLowerCase() })}</p>
        <div className="cz-kv"><span>{tr("Now")}</span><strong>{current || '—'}</strong></div>
        {field === 'sex' ? (
          <Field label={tr("New value")}><select className="input" value={value} onChange={(e) => setValue(e.target.value)}><option value="F">{tr("Female")}</option><option value="M">{tr("Male")}</option><option value="O">{tr("Other")}</option></select></Field>
        ) : field === 'dob' ? (
          <Field label={tr("Correct date of birth")}><input className="input" type="date" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
        ) : field === 'phone' ? (
          <>
            <Field label={tr("New mobile number")} hint={tr("We send a code to confirm it is yours")}><div className="row" style={{ flexWrap: 'nowrap' }}><span className="mono muted">+91</span><input className="input" inputMode="numeric" maxLength={10} value={value} onChange={(e) => { setValue(e.target.value.replace(/\D/g, '')); setSent(null); }} /><button type="button" className="btn" disabled={busy || value.length !== 10} onClick={sendCode}>{sent === null ? tr("Send code") : tr("Resend")}</button></div></Field>
            {sent !== null && <Field label={tr("Code from SMS")} hint={sent ? tr("Demo mode: the code is {0}", sent) : undefined}><input className="input mono" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>}
          </>
        ) : (
          <Field label={field === 'abha' ? tr("ABHA number") : tr("Name as on your Aadhaar")} hint={field === 'abha' ? tr("Format 91-1234-5678-9012") : undefined}><input className="input" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
        )}
        <Field label={tr("Why does this need to change?")} hint={tr("For example: name changed after marriage; date entered wrongly")}><textarea className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function LinkAadhaar({ onDone }: { onDone: (p: Profile) => void }) {
  const [a, setA] = useState('');
  const [consent, setConsent] = useState(false);
  const { busy, run } = useAction();
  return (
    <div className="stack" style={{ '--gap': '8px' } as React.CSSProperties}>
      <Field label={tr("Aadhaar number")} hint={tr("Linked once and locked after verification. Demo: 456789012341")}><input className="input mono" inputMode="numeric" maxLength={12} value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ''))} /></Field>
      <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />{" "}{tr("I consent to Aadhaar e-KYC for organ and blood donation records (DPDP Act 2023).")}</label>
      <button className="btn primary" disabled={busy || a.length !== 12 || !consent} onClick={async () => { const r = await run(() => api.post<Profile>('/profile/aadhaar', { aadhaar: a, consent: true }), tr("Aadhaar verified and locked")); if (r) onDone(r); }}>{tr("Verify and link")}</button>
    </div>
  );
}

export function ProfileTab({ kyc }: { kyc: React.ReactNode }) {
  const { user, refresh } = useAuth();
  const q = useAsync(() => api.get<Profile>('/profile'), []);
  const [edit, setEdit] = useState<{ field: Sensitive; label: string; current: string } | null>(null);
  const [f, setF] = useState({ email: '', district: '', address: '', ecName: '', ecRel: '', ecPhone: '', notifySms: true });
  const { busy, run } = useAction();
  useEffect(() => {
    const p = q.data;
    if (p) setF({ email: p.email ?? '', district: p.district ?? '', address: p.address ?? '', ecName: p.emergency_contact?.name ?? '', ecRel: p.emergency_contact?.relationship ?? '', ecPhone: p.emergency_contact?.phone ?? '', notifySms: p.notify_sms });
  }, [q.data]);
  if (!user?.identity_verified_at) return <>{kyc}</>;
  if (q.loading || !q.data) return <Loading />;
  const p = q.data;
  const pending = (field: string) => p.requests.find((r) => r.field === field && r.status === 'PENDING');
  const row = (field: Sensitive, label: string, shown: string) => {
    const open = pending(field);
    return (
      <div className="cz-id-row" key={field}>
        <span className="k">{label}</span>
        <span className="v">{shown || '—'}{open && <span className="cz-pending"><Clock size={14} aria-hidden />{" "}{trn("Change to “{0}” pending review", { 0: open.new_value })}</span>}</span>
        {!open && <button className="btn ghost sm" onClick={() => setEdit({ field, label, current: shown })}><PencilSimple size={14} aria-hidden />{" "}{tr("Request change")}</button>}
      </div>
    );
  };
  const ecComplete = f.ecName && f.ecRel && f.ecPhone.length === 10;
  const save = async () => {
    const r = await run(
      () => api.patch<Profile>('/profile', {
        email: f.email.trim() || null,
        district: f.district.trim() || null,
        address: f.address.trim() || null,
        emergencyContact: ecComplete ? { name: f.ecName, relationship: f.ecRel, phone: f.ecPhone } : f.ecName || f.ecPhone ? undefined : null,
        notifySms: f.notifySms,
      }),
      tr("Profile saved"),
    );
    if (r) q.setData(r);
  };
  return (
    <div className="cz-profile">
      <section className="cz-card">
        <header className="cz-card-head">
          <div><h3><ShieldCheck size={20} weight="fill" className="brand-text" aria-hidden />{" "}{tr("Verified identity")}</h3><p className="faint small">{trn("Checked with e-KYC on {0}. Changes need approval by the State authority.", { 0: fmtDate(p.identity_verified_at) })}</p></div>
        </header>
        <div className="cz-id">
          {row('name', tr("Name"), p.name)}
          {row('dob', tr("Date of birth"), p.dob ? fmtDate(p.dob) : '')}
          {row('sex', tr("Sex"), SEX[p.sex ?? ''] ?? '')}
          {row('phone', tr("Mobile number"), `+91 ${p.phone}`)}
          {row('abha', 'ABHA number', p.abha_id ?? '')}
          <div className="cz-id-row">
            <span className="k">{tr("Aadhaar")}</span>
            <span className="v">{p.aadhaar ? <><span className="mono">{p.aadhaar.masked}</span> <span className="cz-locked"><LockSimple size={14} weight="fill" aria-hidden />{" "}{trn("Verified {0}. Cannot be changed.", { 0: fmtDate(p.aadhaar.verifiedAt) })}</span></> : <span className="faint">{tr("Not linked")}</span>}</span>
          </div>
        </div>
        {!p.aadhaar && <div className="cz-subcard"><h4>{tr("Link your Aadhaar")}</h4><LinkAadhaar onDone={(x) => { q.setData(x); void refresh(); }} /></div>}
      </section>

      <section className="cz-card">
        <header className="cz-card-head"><div><h3>{tr("Contact and preferences")}</h3><p className="faint small">{tr("You can change these yourself at any time.")}</p></div></header>
        <div className="form-grid">
          <Field label={tr("Email (optional)")}><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label={tr("District")} hint={tr("Used for nearby blood appeals and camps")}><input className="input" value={f.district} onChange={(e) => setF({ ...f, district: e.target.value })} /></Field>
        </div>
        <Field label={tr("Address (optional)")}><textarea className="input" rows={2} maxLength={400} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <h4 className="cz-h4">{tr("Emergency contact")}</h4>
        <div className="form-grid">
          <Field label={tr("Name")}><input className="input" value={f.ecName} onChange={(e) => setF({ ...f, ecName: e.target.value })} /></Field>
          <Field label={tr("Relationship")}><input className="input" value={f.ecRel} onChange={(e) => setF({ ...f, ecRel: e.target.value })} /></Field>
          <Field label={tr("Mobile")}><input className="input" inputMode="numeric" maxLength={10} value={f.ecPhone} onChange={(e) => setF({ ...f, ecPhone: e.target.value.replace(/\D/g, '') })} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={f.notifySms} onChange={(e) => setF({ ...f, notifySms: e.target.checked })} />{" "}{tr("Send me SMS for updates, appeals and reminders")}</label>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn primary" disabled={busy || ((!!f.ecName || !!f.ecPhone) && !ecComplete)} onClick={save}>{tr("Save changes")}</button>
          {(!!f.ecName || !!f.ecPhone) && !ecComplete && <span className="faint small">{tr("Complete all three emergency contact fields, or clear them.")}</span>}
        </div>
      </section>

      {p.requests.length > 0 && (
        <section className="cz-card">
          <header className="cz-card-head"><div><h3>{tr("Your change requests")}</h3></div></header>
          <ul className="cz-requests">
            {p.requests.map((r) => (
              <li key={r.id}>
                <div className="row between">
                  <strong>{trs(r.label)}: {r.old_value ?? '—'} → {r.new_value}</strong>
                  <Badge tone={r.status === 'APPROVED' ? 'ok' : r.status === 'REJECTED' ? 'danger' : r.status === 'PENDING' ? 'warn' : ''}>{r.status === 'APPROVED' ? <><CheckCircle size={12} weight="fill" aria-hidden />{" "}{tr("Approved")}</> : r.status.charAt(0) + r.status.slice(1).toLowerCase()}</Badge>
                </div>
                <div className="faint small">{trn("{0} · sent {1}", { 0: r.request_no, 1: fmtDateTime(r.created_at) })}{r.reviewed_at ? tr(" · reviewed {0}", fmtDateTime(r.reviewed_at)) : ''}</div>
                {r.review_note && <div className="small">{trn("Note from the State authority: {0}", { 0: r.review_note })}</div>}
                {r.status === 'PENDING' && <button className="btn ghost sm" style={{ marginTop: 4 }} disabled={busy} onClick={async () => { const x = await run(() => api.post<Profile>(`/profile/requests/${r.id}/cancel`, {}), tr("Request cancelled")); if (x) q.setData(x); }}>{tr("Cancel request")}</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {edit && <RequestChange field={edit.field} label={trs(edit.label)} current={edit.current} onClose={() => setEdit(null)} onDone={(x) => { q.setData(x); setEdit(null); }} />}
    </div>
  );
}
