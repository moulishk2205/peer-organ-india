import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Buildings, CheckCircle, Clock, IdentificationBadge, LockSimple, PencilSimple, ShieldCheck } from '@phosphor-icons/react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { fmtDate, fmtDateTime } from '../../lib/format';
import { Badge, Card, Field, Loading, Modal, PageHeader, useAction, useAsync } from '../../components/ui';
import { tr, trn, getLang, setLang, trs } from '../../lib/i18n';

type Req = { id: string; request_no: string; field: string; label: string; old_value: string | null; new_value: string; status: string; review_note: string | null; created_at: string; reviewed_at: string | null; reviewer_scope: string };
type Profile = {
  name: string; email: string | null; phone: string | null; designation: string | null; hpr_id: string | null; hpr_verified: boolean; roles: string[]; roleLabels: string[];
  org_name: string | null; org_type: string | null; org_district: string | null; preferred_lang: string; notify_sms: boolean; mfa_enabled: boolean; created_at: string; last_login_at: string | null;
  reviewer: 'ORG' | 'STATE'; requests: Req[];
};
type F = 'name' | 'email' | 'phone' | 'designation' | 'hpr';

function RequestChange({ field, label, current, reviewer, onClose, onDone }: { field: F; label: string; current: string; reviewer: string; onClose: () => void; onDone: (p: Profile) => void }) {
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const { busy, run } = useAction();
  const ready = value && reason.length >= 10 && (field !== 'phone' || code.length === 6);
  return (
    <Modal open onClose={onClose} title={tr("Change your {0}", label.toLowerCase())} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || !ready} onClick={async () => { const r = await run(() => api.post<Profile>('/profile/requests', { field, value, reason, otp: field === 'phone' ? code : undefined }), tr("Request sent for approval")); if (r) onDone(r); }}>{tr("Send request")}</button></>}>
      <div className="stack">
        <p className="muted small">{trn("{0} checks this change before it applies. You will get a notification either way.", { 0: reviewer })}{field === 'email' || field === 'phone' ? tr(" Once approved you sign in again with the new details.") : ''}</p>
        <div className="cz-kv"><span>{tr("Now")}</span><strong>{current || '—'}</strong></div>
        {field === 'phone' ? (
          <>
            <Field label={tr("New mobile number")} hint={tr("Used for urgent alerts. We send a code to confirm it is yours.")}>
              <div className="row" style={{ flexWrap: 'nowrap' }}><span className="mono muted">+91</span><input className="input" inputMode="numeric" maxLength={10} value={value} onChange={(e) => { setValue(e.target.value.replace(/\D/g, '')); setSent(null); }} /><button type="button" className="btn" disabled={busy || value.length !== 10} onClick={async () => { const r = await run(() => api.post<any>('/profile/phone-otp', { phone: value }), tr("Code sent")); if (r) setSent(r.devCode ?? ''); }}>{sent === null ? tr("Send code") : tr("Resend")}</button></div>
            </Field>
            {sent !== null && <Field label={tr("Code from SMS")} hint={sent ? tr("Demo mode: the code is {0}", sent) : undefined}><input className="input mono" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>}
          </>
        ) : (
          <Field label={field === 'hpr' ? tr("New HPR ID") : field === 'email' ? tr("New work email") : tr("New {0}", label.toLowerCase())} hint={field === 'hpr' ? tr("14 digits, for example 71-1000-2000-4123. It is verified with the Healthcare Professionals Registry.") : field === 'email' ? tr("This becomes your sign-in email.") : undefined}>
            <input className="input" type={field === 'email' ? 'email' : 'text'} value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
        )}
        <Field label={tr("Why does this need to change?")}><textarea className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

/** The signed-in staff member's own profile. */
export default function StaffProfile() {
  const { refresh } = useAuth();
  const q = useAsync(() => api.get<Profile>('/profile'), []);
  const [edit, setEdit] = useState<{ field: F; label: string; current: string } | null>(null);
  const [prefs, setPrefs] = useState({ preferredLang: 'en', notifySms: true });
  const { busy, run } = useAction();
  useEffect(() => {
    if (q.data) setPrefs({ preferredLang: q.data.preferred_lang ?? 'en', notifySms: q.data.notify_sms });
  }, [q.data]);
  if (q.loading || !q.data) return <Loading />;
  const p = q.data;
  const reviewer = p.reviewer === 'ORG' ? tr("Your hospital administrator") : tr("The State authority (SOTTO)");
  const initials = p.name.replace(/^(Dr|Insp|Mr|Ms|Mrs)\.?\s+/, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const pending = (f: string) => p.requests.find((r) => r.field === f && r.status === 'PENDING');
  const row = (field: F, label: string, shown: string, extra?: React.ReactNode) => {
    const open = pending(field);
    return (
      <div className="cz-id-row" key={field}>
        <span className="k">{label}</span>
        <span className="v">{shown || '—'}{extra}{open && <span className="cz-pending"><Clock size={14} aria-hidden />{" "}{trn("Change to “{0}” waiting for approval", { 0: open.new_value })}</span>}</span>
        {!open && <button className="btn ghost sm" onClick={() => setEdit({ field, label, current: shown })}><PencilSimple size={14} aria-hidden />{" "}{tr("Request change")}</button>}
      </div>
    );
  };
  return (
    <>
      <PageHeader eyebrow={tr("Account")} title={tr("My profile")} sub={tr("Your details as other hospitals, the State and the audit log see them.")} />
      <section className="staff-profile-hero">
        <div className="side-avatar big" aria-hidden>{initials}</div>
        <div>
          <h2>{p.name}</h2>
          <div className="muted">{p.designation ?? '—'}</div>
          <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            {p.roleLabels.map((r) => <Badge key={r} tone="info">{r}</Badge>)}
            {p.mfa_enabled ? <Badge tone="ok"><ShieldCheck size={12} weight="fill" aria-hidden />{" "}{tr("2-step verification on")}</Badge> : <Badge tone="warn">{tr("2-step verification off")}</Badge>}
          </div>
        </div>
      </section>
      <div className="cz-profile">
        <Card title={<span className="row" style={{ gap: 8 }}><IdentificationBadge size={18} aria-hidden />{" "}{tr("Professional identity")}</span>}>
          <p className="faint small" style={{ marginBottom: 8 }}>{trn("{0} approves changes to these details.", { 0: reviewer })}</p>
          <div className="cz-id">
            {row('name', tr("Name"), p.name)}
            {row('email', tr("Work email"), p.email ?? '')}
            {row('phone', tr("Mobile"), p.phone ? `+91 ${p.phone}` : '')}
            {row('designation', tr("Designation"), p.designation ?? '')}
            {row('hpr', 'HPR ID', p.hpr_id ?? '', p.hpr_id ? <span className={p.hpr_verified ? 'cz-locked ok-text' : 'cz-pending'}>{p.hpr_verified ? <><CheckCircle size={14} weight="fill" aria-hidden />{" "}{tr("Verified with the Healthcare Professionals Registry")}</> : tr("Not verified")}</span> : null)}
          </div>
        </Card>
        <div className="stack" style={{ gap: 16 }}>
          <Card title={<span className="row" style={{ gap: 8 }}><Buildings size={18} aria-hidden />{" "}{tr("Organisation and access")}</span>}>
            <div className="cz-id">
              <div className="cz-id-row"><span className="k">{tr("Organisation")}</span><span className="v">{p.org_name ?? '—'}{p.org_district ? <span className="faint small">{p.org_district}</span> : null}</span></div>
              <div className="cz-id-row"><span className="k">{tr("Roles")}</span><span className="v">{p.roleLabels.join(', ')}<span className="cz-locked"><LockSimple size={14} aria-hidden />{" "}{tr("Assigned by your administrator")}</span></span></div>
              <div className="cz-id-row"><span className="k">{tr("Account")}</span><span className="v">{trn("Since {0}{1}", { 0: fmtDate(p.created_at), 1: <span className="faint small">{trn("Last sign-in {0}", { 0: fmtDateTime(p.last_login_at) })}</span> })}</span></div>
            </div>
          </Card>
          <Card title={tr("Preferences")}>
            <div className="form-grid">
              <Field label={tr("Language")}><select className="input" value={prefs.preferredLang} onChange={(e) => setPrefs({ ...prefs, preferredLang: e.target.value })}><option value="en" lang="en">English</option><option value="ta" lang="ta">தமிழ்</option></select></Field>
            </div>
            <label className="check"><input type="checkbox" checked={prefs.notifySms} onChange={(e) => setPrefs({ ...prefs, notifySms: e.target.checked })} />{" "}{tr("SMS for urgent alerts (organ offers, viability warnings, forms to sign)")}</label>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn primary" disabled={busy} onClick={async () => { const r = await run(() => api.patch<Profile>('/profile', prefs), tr("Preferences saved")); if (r) { q.setData(r); if ((r.preferred_lang === 'en' || r.preferred_lang === 'ta') && r.preferred_lang !== getLang()) setLang(r.preferred_lang); } }}>{tr("Save preferences")}</button>
              <Link className="btn" to="/staff/settings">{tr("Password, 2-step verification and sessions")}</Link>
            </div>
          </Card>
        </div>
        {p.requests.length > 0 && (
          <section className="cz-card">
            <header className="cz-card-head"><h3>{tr("Your change requests")}</h3></header>
            <ul className="cz-requests">
              {p.requests.map((r) => (
                <li key={r.id}>
                  <div className="row between">
                    <strong>{trs(r.label)}: {r.old_value ?? '—'} → {r.new_value}</strong>
                    <Badge tone={r.status === 'APPROVED' ? 'ok' : r.status === 'REJECTED' ? 'danger' : r.status === 'PENDING' ? 'warn' : ''}>{r.status.charAt(0) + r.status.slice(1).toLowerCase()}</Badge>
                  </div>
                  <div className="faint small">{trn("{0} · sent {1} · reviewed by", { 0: r.request_no, 1: fmtDateTime(r.created_at) })}{" "}{r.reviewer_scope === 'ORG' ? tr("your hospital administrator") : tr("the State authority")}{r.reviewed_at ? tr(" on {0}", fmtDateTime(r.reviewed_at)) : ''}</div>
                  {r.review_note && <div className="small">{trn("Note: {0}", { 0: r.review_note })}</div>}
                  {r.status === 'PENDING' && <button className="btn ghost sm" style={{ marginTop: 4, width: 'fit-content' }} disabled={busy} onClick={async () => { const x = await run(() => api.post<Profile>(`/profile/requests/${r.id}/cancel`, {}), tr("Request cancelled")); if (x) q.setData(x); }}>{tr("Cancel request")}</button>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {edit && <RequestChange field={edit.field} label={trs(edit.label)} current={edit.current} reviewer={reviewer} onClose={() => setEdit(null)} onDone={(x) => { q.setData(x); setEdit(null); void refresh(); }} />}
    </>
  );
}
