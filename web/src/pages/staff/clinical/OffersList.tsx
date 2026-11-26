import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, qs } from '../../../lib/api';
import { useLiveRefresh } from '../../../lib/live';
import { fmtDateTime, organLabel, title } from '../../../lib/format';
import { Badge, Card, Countdown, Empty, ErrorBox, Loading, PageHeader, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

const STATUSES = ['PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'WITHDRAWN', 'CROSSMATCH_POSITIVE'];

export default function OffersList() {
  const nav = useNavigate();
  const [status, setStatus] = useState('');
  const q = useAsync(() => api.get<any[]>(`/offers${qs({ status })}`), [status]);
  useLiveRefresh(q.reload);
  const pending = (q.data ?? []).filter((o) => o.status === 'PENDING').length;

  return (
    <>
      <PageHeader
        eyebrow={tr("Allocation")}
        title={tr("Organ offers")}
        sub={tr("Offers made to your centre by the allocation engine. Respond before the timer ends — unanswered offers move to the next candidate automatically.")}
      />
      {pending > 0 && <div className="alert-box error" style={{ marginBottom: 12 }}><strong>{trn("{0} offer(s) awaiting your response.", { 0: pending })}</strong></div>}
      <Card pad={false}>
        <div className="card-body row" style={{ borderBottom: '1px solid var(--border)' }}>
          <select className="input" style={{ width: 220 }} aria-label={tr("Filter by status")} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{tr("All statuses")}</option>
            {STATUSES.map((s) => <option key={s} value={s}>{title(s)}</option>)}
          </select>
        </div>
        {q.loading ? <Loading /> : q.error ? <div className="card-body"><ErrorBox error={q.error} onRetry={q.reload} /></div> : q.data!.length === 0 ? <Empty>{tr("No offers.")}</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{tr("Status")}</th><th>{tr("Time left")}</th><th>{tr("Organ")}</th><th>{tr("Donor")}</th><th>{tr("Recipient")}</th><th>{tr("Rank / wave")}</th><th>{tr("Crossmatch")}</th><th>{tr("Sent")}</th></tr></thead>
              <tbody>
                {q.data!.map((o) => (
                  <tr key={o.id} className="clickable" onClick={() => nav(`/staff/offers/${o.id}`)} style={o.status === 'PENDING' ? { background: 'var(--danger-soft)' } : undefined}>
                    <td><Badge status={o.status} /></td>
                    <td>{o.status === 'PENDING' ? <Countdown to={o.expires_at} /> : <span className="faint">—</span>}</td>
                    <td><Link to={`/staff/offers/${o.id}`} onClick={(e) => e.stopPropagation()}>{organLabel(o.organ, o.laterality)}</Link></td>
                    <td className="small"><span className="mono">{o.case_no}</span><div className="faint">{o.donor_hospital} · {o.donor_age}{tr("y")}{" "}{o.donor_sex} · {o.donor_blood_group}</div></td>
                    <td className="small"><span className="mono">{o.registry_id}</span><div className="faint">{o.recipient_name} · {o.recipient_blood_group}{o.hospital_name ? ` · ${o.hospital_name}` : ''}</div></td>
                    <td className="mono">#{o.rank}{" "}{tr("/ w")}{o.wave}</td>
                    <td>{o.crossmatch?.required ? <Badge status={o.crossmatch.status} /> : <span className="faint">{tr("n/a")}</span>}</td>
                    <td className="small nowrap">{fmtDateTime(o.sent_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
