import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { useLiveRefresh } from '../../../lib/live';
import { fmtDateTime, organLabel, STAGES, title } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

type CaseRow = { id: string; case_no: string; stage: string; age: number; sex: string; blood_group: string | null; cause_of_death: string | null; created_at: string; cross_clamp_at: string | null; hospital_name: string; organs: { organ: string; status: string }[] | null };

export default function CasesList() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [stage, setStage] = useState('');
  const [open, setOpen] = useState<'OPEN' | 'ALL'>('OPEN');
  const q = useAsync(() => api.get<CaseRow[]>('/cases'), []);
  useLiveRefresh(q.reload, 'case');

  const rows = (q.data ?? []).filter((c) => (stage ? c.stage === stage : true) && (open === 'ALL' || !['CLOSED', 'NOT_PROCEEDING'].includes(c.stage)));

  return (
    <>
      <PageHeader
        eyebrow={tr("Deceased donation")}
        title={tr("Donor cases")}
        sub={tr("Every potential donor from ICU alert to closure. Brainstem death, consent, workup, allocation and retrieval are tracked here.")}
        actions={can('ICU_PHYSICIAN', 'TRANSPLANT_COORDINATOR') && <Link className="btn primary" to="/staff/cases/new">{tr("Report potential donor")}</Link>}
      />
      <Card pad={false}>
        <div className="card-body row" style={{ borderBottom: '1px solid var(--border)' }}>
          <select className="input" style={{ width: 220 }} value={stage} onChange={(e) => setStage(e.target.value)} aria-label={tr("Filter by stage")}>
            <option value="">{tr("All stages")}</option>
            {[...STAGES.map(([k]) => k), 'BRAIN_DEATH_CONFIRMED', 'NOT_PROCEEDING'].map((s) => <option key={s} value={s}>{title(s)}</option>)}
          </select>
          <div className="lang-switch" role="group" aria-label={tr("Open or all cases")}>
            <button aria-pressed={open === 'OPEN'} onClick={() => setOpen('OPEN')}>{tr("Open")}</button>
            <button aria-pressed={open === 'ALL'} onClick={() => setOpen('ALL')}>{tr("All")}</button>
          </div>
          <span className="faint">{trn("{0} case(s)", { 0: rows.length })}</span>
        </div>
        {q.loading ? (
          <Loading />
        ) : q.error ? (
          <div className="card-body"><ErrorBox error={q.error} onRetry={q.reload} /></div>
        ) : rows.length === 0 ? (
          <Empty>{tr("No donor cases match these filters.")}</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>{tr("Case")}</th><th>{tr("Hospital")}</th><th>{tr("Stage")}</th><th>{tr("Donor")}</th><th>{tr("Cause of death")}</th><th>{tr("Organs")}</th><th>{tr("Reported")}</th></tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className="clickable" onClick={() => nav(`/staff/cases/${c.id}`)}>
                    <td className="mono"><Link to={`/staff/cases/${c.id}`} onClick={(e) => e.stopPropagation()}>{c.case_no}</Link></td>
                    <td className="small">{c.hospital_name}</td>
                    <td><Badge status={c.stage} /></td>
                    <td className="nowrap">{c.age}{tr("y")}{" "}{c.sex} · <strong>{c.blood_group ?? '—'}</strong></td>
                    <td className="small muted" style={{ maxWidth: 240 }}>{c.cause_of_death ?? '—'}</td>
                    <td>
                      <div className="row" style={{ '--gap': '4px' } as React.CSSProperties}>
                        {(c.organs ?? []).length === 0 ? <span className="faint">—</span> : (c.organs ?? []).map((o, i) => <Badge key={i} status={o.status}>{organLabel(o.organ)}</Badge>)}
                      </div>
                    </td>
                    <td className="small nowrap">{fmtDateTime(c.created_at)}</td>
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
