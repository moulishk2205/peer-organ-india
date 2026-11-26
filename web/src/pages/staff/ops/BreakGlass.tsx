import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { fmtDateTime, title } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, useAction, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

const linkFor = (t: string, id: string) => (t === 'donor_case' ? `/staff/cases/${id}` : t === 'recipient' ? `/staff/recipients/${id}` : `/staff/living/${id}`);

export default function BreakGlass() {
  const { can } = useAuth();
  const reviewer = can('SOTTO_OFFICER', 'HOSPITAL_ADMIN');
  const { busy, run } = useAction();
  const [f, setF] = useState({ entityType: 'donor_case', entityId: '', reason: '' });
  const [granted, setGranted] = useState<any>(null);
  const list = useAsync(() => (reviewer ? api.get<any[]>('/break-glass') : Promise.resolve([])), [reviewer]);
  const [review, setReview] = useState<any>(null);
  const [note, setNote] = useState('');

  const request = async () => {
    const r = await run(() => api.post('/break-glass', f), tr("Emergency access granted for 60 minutes"));
    if (r) { setGranted(r); setF({ ...f, entityId: '', reason: '' }); await list.reload(); }
  };
  const doReview = async (outcome: string) => {
    const r = await run(() => api.post(`/break-glass/${review.id}/review`, { outcome, note: note || undefined }), tr("Review recorded"));
    if (r) { setReview(null); setNote(''); await list.reload(); }
  };

  return (
    <>
      <PageHeader eyebrow={tr("Governance")} title={tr("Emergency (break glass) access")} sub={tr("For genuine clinical emergencies only, when you must see a record belonging to another hospital.")} />
      <div className="grid cols-2">
        <Card title={tr("Request emergency access")} className="alert">
          <div className="stack">
            <div className="alert-box error">
              {trn("{0} Unjustified access is a disciplinary matter and may breach the DPDP Act.", { 0: <strong>{tr("Every use is logged, alerts the State authority and the record's hospital administrator, and is individually reviewed.")}</strong> })}
            </div>
            <Field label={tr("Record type")}>
              <select className="input" value={f.entityType} onChange={(e) => setF({ ...f, entityType: e.target.value })}>
                <option value="donor_case">{tr("Donor case")}</option>
                <option value="recipient">{tr("Waiting-list recipient")}</option>
                <option value="living_pair">{tr("Living donor pair")}</option>
              </select>
            </Field>
            <Field label={tr("Record ID")} hint={tr("The UUID from the link or the other hospital's coordinator")}><input className="input mono" value={f.entityId} onChange={(e) => setF({ ...f, entityId: e.target.value.trim() })} /></Field>
            <Field label={tr("Clinical justification (at least 20 characters)")}><textarea className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
            <button className="btn danger" disabled={busy || f.reason.trim().length < 20 || !/^[0-9a-f-]{36}$/i.test(f.entityId)} onClick={request}>{tr("Break glass")}</button>
            {granted && (
              <div className="alert-box ok">
                {trn("Access granted until {0}. {1}", { 0: fmtDateTime(granted.expires_at), 1: <Link to={linkFor(granted.entity_type, granted.entity_id)}>{tr("Open the record")}</Link> })}
              </div>
            )}
          </div>
        </Card>
        {reviewer && (
          <Card title={tr("Review log")} pad={false}>
            {list.loading ? <Loading /> : list.error ? <div className="card-body"><ErrorBox error={list.error} /></div> : list.data!.length === 0 ? <Empty>{tr("No emergency access has been used.")}</Empty> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>{tr("Who")}</th><th>{tr("Record")}</th><th>{tr("Reason")}</th><th>{tr("Review")}</th></tr></thead>
                  <tbody>
                    {list.data!.map((g) => (
                      <tr key={g.id}>
                        <td className="small"><strong>{g.user_name}</strong><div className="faint">{g.user_org}</div><div className="faint">{fmtDateTime(g.granted_at)}</div></td>
                        <td className="small"><Link to={linkFor(g.entity_type, g.entity_id)}>{title(g.entity_type)}</Link></td>
                        <td className="small" style={{ maxWidth: 260 }}>{g.reason}</td>
                        <td className="small">
                          {g.reviewed_at ? <><Badge status={g.review_outcome?.startsWith('JUSTIFIED') ? 'JUSTIFIED' : 'NOT_JUSTIFIED'} /><div className="faint">{g.reviewed_by_name}</div><div className="faint">{g.review_outcome}</div></> : <button className="btn sm primary" onClick={() => setReview(g)}>{tr("Review")}</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}
      </div>
      <Modal open={!!review} onClose={() => setReview(null)} title={tr("Review emergency access")} footer={<><button className="btn danger" disabled={busy} onClick={() => doReview('NOT_JUSTIFIED')}>{tr("Not justified")}</button><button className="btn primary" disabled={busy} onClick={() => doReview('JUSTIFIED')}>{tr("Justified")}</button></>}>
        {review && (
          <div className="stack">
            <p>{trn("{0} ({1}) accessed a {2} on {3}.", { 0: <strong>{review.user_name}</strong>, 1: review.user_org, 2: title(review.entity_type).toLowerCase(), 3: fmtDateTime(review.granted_at) })}</p>
            <blockquote className="small" style={{ margin: 0, padding: '8px 12px', background: 'var(--surface-2)', borderRadius: 8 }}>{review.reason}</blockquote>
            <p className="faint">{tr("Check the audit log for what was viewed during the grant. Reviewing ends the grant immediately.")}</p>
            <Field label={tr("Note")}><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </div>
        )}
      </Modal>
    </>
  );
}
