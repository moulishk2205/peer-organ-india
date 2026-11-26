import { useParams } from 'react-router-dom';
import { PublicLayout } from '../../components/PublicLayout';
import { api } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import { Loading, useAsync } from '../../components/ui';
import { SealCheck } from '@phosphor-icons/react';
import { tr, trn } from '../../lib/i18n';

export default function VerifyPledge() {
  const { pledgeNo } = useParams();
  const r = useAsync(() => api.get(`/public/verify-pledge/${encodeURIComponent(pledgeNo ?? '')}`), [pledgeNo]);
  return (
    <PublicLayout>
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <h1>{tr("Pledge verification")}</h1>
        {r.loading ? <Loading /> : r.data?.valid ? (
          <div className="stack" style={{ marginTop: 16 }}>
            <div className="stat-num" style={{ display: 'flex', justifyContent: 'center' }}><SealCheck size={48} weight="fill" aria-hidden /></div>
            <p>{trn("Pledge {0} is {1}.", { 0: <span className="mono">{r.data.pledgeNo}</span>, 1: <b>{tr("active")}</b> })}</p>
            <p className="muted">{trn("Registered by {0} on {1}.", { 0: r.data.name, 1: fmtDate(r.data.since) })}</p>
            <p className="faint">{tr("Family consent is still required at the time of donation.")}</p>
          </div>
        ) : (
          <p className="muted" style={{ marginTop: 16 }}>{trn("No active pledge found for {0}. It may have been revoked.", { 0: <span className="mono">{pledgeNo}</span> })}</p>
        )}
      </div>
    </PublicLayout>
  );
}
