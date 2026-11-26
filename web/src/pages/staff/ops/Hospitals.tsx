import { useState } from 'react';
import { api } from '../../../lib/api';
import { fmtDate, organLabel, title } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, KV, Loading, Modal, PageHeader, useAction, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

const daysTo = (d?: string | null) => (d ? Math.floor((new Date(d).getTime() - Date.now()) / 86400_000) : null);

function Validity({ date }: { date?: string | null }) {
  const days = daysTo(date);
  if (days === null) return <span className="faint">—</span>;
  if (days < 0) return <Badge tone="danger">{trn("Expired {0}", { 0: fmtDate(date) })}</Badge>;
  if (days <= 90) return <Badge tone="warn">{trn("Expires {0} ({1} d)", { 0: fmtDate(date), 1: days })}</Badge>;
  return <span className="small">{fmtDate(date)}</span>;
}

export default function Hospitals() {
  const orgs = useAsync(() => api.get<any[]>('/orgs'), []);
  const [open, setOpen] = useState<any>(null);
  const hospitals = (orgs.data ?? []).filter((o) => o.type !== 'STATE_AUTHORITY');
  const pending = hospitals.filter((o) => o.status === 'PENDING');
  const expiring = hospitals.filter((o) => o.status === 'ACTIVE' && (daysTo(o.thota_valid_until) ?? 999) <= 90);

  return (
    <>
      <PageHeader eyebrow={tr("Network")} title={tr("Hospitals")} sub={tr("Only hospitals with a valid THOTA registration and a verified Health Facility Registry (HFR) ID can join. Approving an application emails a one time invitation to its administrator.")} />
      {pending.length > 0 && <div className="alert-box warn" style={{ marginBottom: 12 }}>{trn("{0} application(s) awaiting verification.", { 0: pending.length })}</div>}
      {expiring.length > 0 && <div className="alert-box error" style={{ marginBottom: 12 }}>{trn("THOTA registration expiring or expired for: {0}. Transplants at an unregistered centre are unlawful.", { 0: expiring.map((o) => o.name).join(', ') })}</div>}
      <Card pad={false}>
        {orgs.loading ? <Loading /> : orgs.error ? <div className="card-body"><ErrorBox error={orgs.error} onRetry={orgs.reload} /></div> : hospitals.length === 0 ? <Empty>{tr("No hospitals.")}</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{tr("Hospital")}</th><th>{tr("District")}</th><th>HFR ID</th><th>{tr("THOTA reg.")}</th><th>{tr("Valid until")}</th><th>{tr("Transplant programmes")}</th><th>{tr("Staff")}</th><th>{tr("Status")}</th></tr></thead>
              <tbody>
                {hospitals.map((o) => (
                  <tr key={o.id} className="clickable" onClick={() => setOpen(o)}>
                    <td><strong>{o.name}</strong><div className="faint">{o.city}</div></td>
                    <td className="small">{o.district}</td>
                    <td className="mono small">{o.hfr_id ?? '—'}</td>
                    <td className="mono small">{o.thota_reg_no ?? '—'}</td>
                    <td><Validity date={o.thota_valid_until} /></td>
                    <td className="small">{(o.capabilities?.transplant_organs ?? []).map((x: string) => organLabel(x)).join(', ') || tr("Retrieval only")}</td>
                    <td className="right">{o.staff_count ?? '—'}</td>
                    <td><Badge status={o.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {open && <HospitalModal org={open} onClose={() => setOpen(null)} onDone={async () => { await orgs.reload(); }} />}
    </>
  );
}

function HospitalModal({ org, onClose, onDone }: { org: any; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [reason, setReason] = useState('');
  const [invite, setInvite] = useState<string | null>(null);
  const [status, setStatus] = useState(org.status);
  const decide = async (decision: string) => {
    const done: Record<string, string> = { APPROVE: tr('Hospital approved'), REJECT: tr('Hospital rejected'), SUSPEND: tr('Hospital suspended'), REACTIVATE: tr('Hospital reactivated') };
    const r = await run(() => api.post(`/orgs/${org.id}/decision`, { decision, reason: reason || undefined }), done[decision] ?? title(decision));
    if (r) {
      setStatus(r.status);
      if (r.inviteUrl) setInvite(r.inviteUrl);
      onDone();
    }
  };
  const cap = org.capabilities ?? {};
  return (
    <Modal open onClose={onClose} title={org.name} wide footer={
      <>
        {status === 'PENDING' && <><button className="btn danger" disabled={busy || reason.length < 3} onClick={() => decide('REJECT')}>{tr("Reject")}</button><button className="btn primary" disabled={busy} onClick={() => decide('APPROVE')}>{tr("Approve & invite admin")}</button></>}
        {status === 'ACTIVE' && <button className="btn danger" disabled={busy || reason.length < 3} onClick={() => decide('SUSPEND')}>{tr("Suspend")}</button>}
        {status === 'SUSPENDED' && <button className="btn primary" disabled={busy} onClick={() => decide('REACTIVATE')}>{tr("Reactivate")}</button>}
        <button className="btn" onClick={onClose}>{tr("Close")}</button>
      </>
    }>
      <div className="stack">
        <div className="row"><Badge status={status} />{org.status_reason && <span className="faint">{org.status_reason}</span>}</div>
        <KV items={[
          ['HFR ID', <span className="mono">{org.hfr_id}</span>],
          ['THOTA registration', <span className="mono">{org.thota_reg_no}</span>],
          [tr("Valid until"), <Validity date={org.thota_valid_until} />],
          [tr("Address"), `${org.address ?? ''}, ${org.city}, ${org.district}`],
          [tr("Contact"), `${org.phone ?? '—'} · ${org.email ?? '—'}`],
          [tr("Coordinates"), org.lat ? `${org.lat}, ${org.lng}` : '—'],
          [tr("Transplant programmes"), (cap.transplant_organs ?? []).map((x: string) => organLabel(x)).join(', ') || tr("None")],
          [tr("Retrieval centre"), cap.retrieval_centre ? tr("Yes") : tr("No")],
          ['ICU beds', cap.icu_beds ?? '—'],
          [tr("HLA lab / helipad"), `${cap.hla_lab ? tr("Yes") : tr("No")} / ${cap.helipad ? tr("Yes") : tr("No")}`],
          [tr("Administrator (applicant)"), org.contact ? `${org.contact.name} · ${org.contact.email}${org.contact.designation ? ' · ' + org.contact.designation : ''}` : '—'],
        ]} />
        {status === 'PENDING' && <div className="alert-box info">{tr("Before approving, verify the THOTA registration certificate with the Appropriate Authority and confirm the HFR record matches.")}</div>}
        {invite && (
          <div className="alert-box ok stack">
            <strong>{tr("Administrator invitation created (valid 7 days).")}</strong>
            <div className="row"><code className="mono grow" style={{ wordBreak: 'break-all' }}>{invite}</code><button className="btn sm" onClick={() => navigator.clipboard?.writeText(invite)}>{tr("Copy")}</button></div>
          </div>
        )}
        {status !== 'REJECTED' && <Field label={tr("Reason (required to reject or suspend)")}><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
      </div>
    </Modal>
  );
}
