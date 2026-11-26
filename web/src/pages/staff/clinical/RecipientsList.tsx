import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, qs } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { fmtDate, ORGANS, title } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

export default function RecipientsList() {
  const { can, stateWide } = useAuth();
  const nav = useNavigate();
  const [organ, setOrgan] = useState('');
  const [status, setStatus] = useState('ACTIVE');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const q = useAsync(() => api.get<any[]>(`/recipients${qs({ organ, status, search: term })}`), [organ, status, term]);

  const urgency = (r: any) => {
    const u = r.urgency ?? {};
    if (u.status === 'SUPER_URGENT') return <Badge tone="danger">{tr("Super urgent")}</Badge>;
    if (u.meld) return <span className="mono">MELD {u.meld}</span>;
    if (u.status) return <span className="mono">{trn("Status {0}", { 0: u.status })}</span>;
    return <span className="faint">—</span>;
  };

  return (
    <>
      <PageHeader
        eyebrow={tr("Waiting list")}
        title={stateWide ? tr("State waiting list") : tr("Your waiting list")}
        sub={tr("Patients are listed by their transplant hospital. Only medical data is used for allocation.")}
        actions={can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON') && <Link className="btn primary" to="/staff/recipients/new">{tr("List a patient")}</Link>}
      />
      <Card pad={false}>
        <form className="card-body row" style={{ borderBottom: '1px solid var(--border)' }} onSubmit={(e) => { e.preventDefault(); setTerm(search); }}>
          <select className="input" style={{ width: 160 }} aria-label={tr("Organ")} value={organ} onChange={(e) => setOrgan(e.target.value)}>
            <option value="">{tr("All organs")}</option>
            {ORGANS.map((o) => <option key={o} value={o}>{title(o)}</option>)}
          </select>
          <select className="input" style={{ width: 160 }} aria-label={tr("Status")} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{tr("All statuses")}</option>
            {['ACTIVE', 'ON_HOLD', 'TRANSPLANTED', 'REMOVED', 'DECEASED'].map((s) => <option key={s} value={s}>{title(s)}</option>)}
          </select>
          <input className="input" style={{ width: 240 }} placeholder={tr("Search name or registry ID")} aria-label={tr("Search")} value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className="btn">{tr("Search")}</button>
          <span className="faint">{trn("{0} patient(s)", { 0: q.data?.length ?? 0 })}</span>
        </form>
        {q.loading ? <Loading /> : q.error ? <div className="card-body"><ErrorBox error={q.error} onRetry={q.reload} /></div> : q.data!.length === 0 ? <Empty>{tr("No patients match.")}</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{tr("Registry ID")}</th><th>{tr("Name")}</th><th>{tr("Organ")}</th><th>{tr("Blood")}</th><th className="right">{tr("Age")}</th><th className="right">{tr("Waiting")}</th><th className="right">{tr("cPRA")}</th><th>{tr("Urgency")}</th><th>{tr("Status")}</th>{stateWide && <th>{tr("Hospital")}</th>}<th>{tr("Listed")}</th></tr></thead>
              <tbody>
                {q.data!.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => nav(`/staff/recipients/${r.id}`)}>
                    <td className="mono"><Link to={`/staff/recipients/${r.id}`} onClick={(e) => e.stopPropagation()}>{r.registry_id}</Link></td>
                    <td>{r.name}</td>
                    <td>{title(r.organ)}</td>
                    <td><strong>{r.blood_group}</strong></td>
                    <td className="right">{r.age}</td>
                    <td className="right mono">{r.waitingYears}{" "}{tr("y")}</td>
                    <td className="right mono">{r.cpra}%</td>
                    <td>{urgency(r)}</td>
                    <td><Badge status={r.status} /></td>
                    {stateWide && <td className="small">{r.hospital_name}</td>}
                    <td className="small nowrap">{fmtDate(r.listing_date)}</td>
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
