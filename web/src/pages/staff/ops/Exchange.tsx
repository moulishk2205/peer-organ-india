import { Link } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { useLiveRefresh } from '../../../lib/live';
import { fmtDateTime, pct } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Kpi, Loading, PageHeader, useAction, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

export default function Exchange() {
  const { can } = useAuth();
  const pool = useAsync(() => api.get<any>('/exchange/pool'), []);
  const runs = useAsync(() => api.get<any[]>('/exchange/runs'), []);
  useLiveRefresh(() => { void pool.reload(); void runs.reload(); });
  const { busy, run } = useAction();
  const isSotto = can('SOTTO_OFFICER');

  const runMatching = async () => {
    const r = await run(() => api.post('/exchange/run'), tr("Matching complete"));
    if (r) { await runs.reload(); await pool.reload(); }
  };

  return (
    <>
      <PageHeader
        eyebrow={tr("Living donation")}
        title={tr("Paired kidney exchange")}
        sub={tr("Incompatible, committee approved pairs swap donors in 2- or 3-way cycles so every recipient gets a compatible kidney. All surgeries in a cycle happen simultaneously.")}
        actions={isSotto && <button className="btn primary" disabled={busy || (pool.data?.total ?? 0) < 2} onClick={runMatching}>{busy ? tr("Matching…") : tr("Run matching")}</button>}
      />
      <div className="alert-box info" style={{ marginBottom: 16 }}>
        {trn("The solver maximises the number of transplants, then total predicted graft survival. A proposal only takes effect after a {0} approves it in {1} — the officer who ran the matching cannot approve it.", { 0: <strong>{tr("second SOTTO officer")}</strong>, 1: <Link to="/staff/approvals">{tr("Approvals")}</Link> })}
      </div>

      <div className="grid cols-2">
        <Card title={tr("Pool{0}", pool.data ? tr(' ({0} pairs statewide)', pool.data.total) : '')} pad={false}>
          {pool.loading ? <Loading /> : pool.error ? <div className="card-body"><ErrorBox error={pool.error} /></div> : pool.data.pairs.length === 0 ? <Empty>{tr("No pairs")}{" "}{isSotto ? '' : tr("from your hospital ")}{tr("in the pool.")}</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{tr("Pair")}</th><th>{tr("Donor")}</th><th>{tr("Recipient")}</th><th>{tr("cPRA")}</th></tr></thead>
                <tbody>
                  {pool.data.pairs.map((p: any) => (
                    <tr key={p.id}>
                      <td className="mono"><Link to={`/staff/living/${p.id}`}>{p.pairNo}</Link></td>
                      <td>{p.donorBloodGroup} · {p.donorAge}{tr("y")}{" "}{p.donorSex}</td>
                      <td>{p.recipientBloodGroup} · {p.recipientAge}{tr("y")}{" "}{p.recipientSex}</td>
                      <td>{p.cpra}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="stack">
          {runs.loading ? <Loading /> : runs.error ? <ErrorBox error={runs.error} /> : runs.data!.length === 0 ? <Card title={tr("Matching runs")}><p className="muted">{tr("No runs yet.")}</p></Card> : runs.data!.map((r) => (
            <Card key={r.id} title={<>{trn("Run {0} {1}", { 0: fmtDateTime(r.created_at), 1: <span className="faint">{trn("by {0}", { 0: r.created_by_name })}</span> })}</>} actions={<Badge status={r.status} />}>
              <div className="grid cols-4" style={{ marginBottom: 12 }}>
                <Kpi label={tr("Pool")} value={r.stats.poolSize} />
                <Kpi label={tr("Compatible edges")} value={r.stats.edges} />
                <Kpi label={tr("Candidate cycles")} value={r.stats.candidateCycles} />
                <Kpi label={tr("Transplants")} value={r.stats.transplants} tone="ok" sub={r.stats.optimal ? tr("Proven optimal") : tr("Best found in time limit")} />
              </div>
              {r.cycles.length === 0 ? <p className="muted">{tr("No feasible cycles.")}</p> : (
                <div className="stack">
                  {r.cycles.map((c: any, i: number) => (
                    <div key={i} className="card pad">
                      <div className="row between"><strong>{trn("{0}-way cycle", { 0: c.size })}</strong><span className="faint">{trn("quality {0}", { 0: c.weight.toFixed(2) })}</span></div>
                      <ol style={{ margin: '8px 0 0', paddingLeft: 16 }} className="small">
                        {c.edges.map((e: any, j: number) => (
                          <li key={j}>{trn("Donor of {0} gives to the recipient of {1} {2}", { 0: <span className="mono">{e.donorOf}</span>, 1: <span className="mono">{e.to}</span>, 2: <span className="faint">{trn("(P graft {0})", { 0: pct(e.score) })}</span> })}</li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </div>
              )}
              {r.status === 'PROPOSED' && <p className="faint" style={{ marginTop: 8 }}>{tr("Awaiting second officer approval.")}</p>}
            </Card>
          ))}
        </div>
      </div>
    </>
  );
}
