import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { fmtDate, title } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Loading, PageHeader, useAsync } from '../../../components/ui';
import { Flag } from '@phosphor-icons/react';
import { tr } from '../../../lib/i18n';

export default function LivingList() {
  const { can } = useAuth();
  const nav = useNavigate();
  const pairs = useAsync(() => api.get<any[]>('/living/pairs'), []);

  return (
    <>
      <PageHeader
        eyebrow={tr("Living donation")}
        title={tr("Living donor pairs")}
        sub={tr("Every living donation needs verified documents and Authorisation Committee approval. Incompatible approved pairs can join the state paired exchange pool.")}
        actions={can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON') && <Link className="btn primary" to="/staff/living/new">{tr("Register living donor pair")}</Link>}
      />
      <Card pad={false}>
        {pairs.loading ? (
          <Loading />
        ) : pairs.error ? (
          <div className="card-body"><ErrorBox error={pairs.error} onRetry={pairs.reload} /></div>
        ) : pairs.data!.length === 0 ? (
          <Empty>{tr("No living donor pairs registered.")}</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>{tr("Pair")}</th><th>{tr("Hospital")}</th><th>{tr("Recipient")}</th><th>{tr("Donor")}</th><th>{tr("Relationship")}</th><th>{tr("Compatibility")}</th><th>{tr("Status")}</th><th>{tr("Flags")}</th></tr>
              </thead>
              <tbody>
                {pairs.data!.map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => nav(`/staff/living/${p.id}`)}>
                    <td className="mono">{p.pair_no}<div className="faint">{fmtDate(p.created_at)}</div></td>
                    <td className="small">{p.hospital_name}</td>
                    <td>{p.recipient_name}<div className="faint mono">{p.registry_id} · {p.recipient_blood_group}</div></td>
                    <td>{p.donor_name}<div className="faint mono">{p.donor_blood_group}</div></td>
                    <td className="small">{title(p.relationship)}<div className="faint">{title(p.relation_category)}</div></td>
                    <td>{p.compatibility?.compatible ? <Badge tone="ok">{tr("Compatible")}</Badge> : <Badge tone="warn">{tr("Incompatible")}</Badge>}</td>
                    <td><Badge status={p.status} /></td>
                    <td>{p.open_flags > 0 ? <Badge tone="danger"><Flag size={12} weight="fill" aria-hidden /> {p.open_flags}</Badge> : <span className="faint">—</span>}</td>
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
