import { useState } from 'react';
import { ArrowRight, LockSimple } from '@phosphor-icons/react';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { useLiveRefresh } from '../../../lib/live';
import { fmtDate, fmtDateTime, title } from '../../../lib/format';
import { Badge, Card, Empty, Field, Loading, Modal, PageHeader, Tabs, useAction, useAsync } from '../../../components/ui';
import { tr, trn, trs } from '../../../lib/i18n';

type Row = {
  id: string; request_no: string; field: string; label: string; old_value: string | null; new_value: string; reason: string; status: string; review_note: string | null;
  phone_verified: boolean; created_at: string; reviewed_at: string | null; reviewed_by_name: string | null; person_name: string; person_phone: string; person_designation: string | null; aadhaar_last4: string | null;
  account_kind: 'CITIZEN' | 'STAFF'; org_name: string | null; reviewer_scope: string; account_created: string; approved_before: number;
};

/** Review of changes to verified identity details: citizens and hospital administrators by the State, hospital staff by their own administrator. */
export default function ProfileRequests() {
  const { can } = useAuth();
  const [status, setStatus] = useState<'PENDING' | 'ALL'>('PENDING');
  const q = useAsync(() => api.get<Row[]>(`/profile-requests?status=${status}`), [status]);
  useLiveRefresh(q.reload);
  const [decide, setDecide] = useState<{ r: Row; approve: boolean } | null>(null);
  const [note, setNote] = useState('');
  const { busy, run } = useAction();
  const state = can('SOTTO_OFFICER', 'SYSTEM_ADMIN');
  if (!state && !can('HOSPITAL_ADMIN')) return <div className="alert-box error">{tr("Only hospital administrators and the State authority review profile changes.")}</div>;
  return (
    <>
      <PageHeader eyebrow={tr("Governance")} title={tr("Profile change requests")} sub={state
        ? tr("Citizens and staff change everyday details themselves. Changes to verified identity wait for a decision: citizens, State staff, blood centres and hospital administrators come to you. A citizen’s Aadhaar can never be changed.")
        : tr("Changes your staff ask for to their name, work email, mobile, designation or HPR ID. Your own requests go to the State authority.")} />
      <Tabs tabs={[['PENDING', tr("Waiting for a decision")], ['ALL', tr("All requests")]]} value={status} onChange={setStatus} />
      <Card pad={false}>
        {q.loading ? <Loading /> : !q.data?.length ? <Empty>{status === 'PENDING' ? tr("No requests are waiting.") : tr("No requests yet.")}</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{tr("Citizen")}</th><th>{tr("Change")}</th><th>{tr("Reason")}</th><th>{tr("Status")}</th><th /></tr></thead>
              <tbody>
                {q.data.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.person_name}</strong> <Badge tone={r.account_kind === 'STAFF' ? 'info' : ''}>{r.account_kind === 'STAFF' ? tr("Staff") : tr("Citizen")}</Badge>
                      {r.account_kind === 'STAFF' && <div className="faint small">{r.person_designation ?? '—'} · {r.org_name}</div>}
                      <div className="faint mono">{r.person_phone}{r.aadhaar_last4 ? tr(" · Aadhaar ••••{0}", r.aadhaar_last4) : ''}</div>
                      <div className="faint small">{trn("Account since {0}", { 0: fmtDate(r.account_created) })}{r.approved_before ? tr(" · {0} earlier change(s)", r.approved_before) : ''}</div>
                    </td>
                    <td>
                      <div className="small faint">{trs(r.label)}</div>
                      <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}><span>{r.old_value ?? '—'}</span><ArrowRight size={14} aria-hidden /><strong>{r.new_value}</strong></div>
                      {r.field === 'phone' && <div className="small ok-text">{tr("New number confirmed by OTP")}</div>}
                    </td>
                    <td className="small" style={{ maxWidth: 320 }}>{r.reason}<div className="faint">{r.request_no} · {fmtDateTime(r.created_at)}</div></td>
                    <td>
                      <Badge tone={r.status === 'APPROVED' ? 'ok' : r.status === 'REJECTED' ? 'danger' : r.status === 'PENDING' ? 'warn' : ''}>{title(r.status)}</Badge>
                      {r.reviewed_by_name && <div className="faint small">{r.reviewed_by_name} · {fmtDateTime(r.reviewed_at)}</div>}
                      {r.review_note && <div className="faint small">{r.review_note}</div>}
                    </td>
                    <td className="right nowrap">
                      {r.status === 'PENDING' && <><button className="btn sm primary" onClick={() => { setNote(''); setDecide({ r, approve: true }); }}>{tr("Approve")}</button> <button className="btn sm" onClick={() => { setNote(''); setDecide({ r, approve: false }); }}>{tr("Reject")}</button></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="faint small" style={{ marginTop: 12 }}><LockSimple size={12} aria-hidden />{" "}{tr("Check the change against a supporting document (for example a gazette notification or the Aadhaar record) before approving. Approving a new mobile number or work email signs the person out everywhere.")}</p>
      {decide && (
        <Modal open onClose={() => setDecide(null)} title={tr("{0} change of {1}", decide.approve ? 'Approve' : 'Reject', decide.r.label.toLowerCase())} footer={<><button className="btn" onClick={() => setDecide(null)}>{tr("Cancel")}</button><button className={`btn ${decide.approve ? 'primary' : 'danger'}`} disabled={busy || (!decide.approve && note.length < 5)} onClick={async () => { if (await run(() => api.post(`/profile-requests/${decide.r.id}/decide`, { approve: decide.approve, note: note || undefined }), decide.approve ? tr("Change applied and the person notified") : tr("Request rejected and the person notified"))) { setDecide(null); q.reload(); } }}>{decide.approve ? tr("Approve and apply") : tr("Reject")}</button></>}>
          <div className="stack">
            <p>{decide.r.person_name}: {decide.r.old_value ?? '—'} → <strong>{decide.r.new_value}</strong></p>
            <Field label={decide.approve ? tr("Note to the person (optional)") : tr("Reason, shown to the person")}><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
        </Modal>
      )}
    </>
  );
}
