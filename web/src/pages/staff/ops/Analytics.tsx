import { api } from '../../../lib/api';
import { organLabel, pct, title } from '../../../lib/format';
import { Card, Empty, ErrorBox, HBar, Kpi, Loading, PageHeader, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

const SEX: Record<string, string> = { M: tr("Male"), F: tr("Female"), O: tr("Other") };
const rate = (num: number, den: number) => (den > 0 ? num / den : null);

/** 12-month trend: transplants (bars) with consented donors and organs not used (markers). Accessible via a data table. */
function MonthlyChart({ rows }: { rows: { month: string; donors: number; transplants: number; unused: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.transplants, r.donors, r.unused)));
  const W = 720, H = 220, pad = 28, bw = (W - pad * 2) / rows.length;
  const y = (v: number) => H - pad - (v / max) * (H - pad * 2);
  const label = (m: string) => new Date(`${m}-01`).toLocaleDateString('en-IN', { month: 'short' });
  const total = rows.reduce((s, r) => s + r.transplants, 0);
  return (
    <Card title={tr("Last 12 months · {0} transplants coordinated", total)} className="accent">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={tr("Monthly transplants, consented donors and organs not used")}>
        {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1={pad} x2={W - pad} y1={y(max * f)} y2={y(max * f)} stroke="var(--border)" strokeDasharray="3 4" />)}
        {rows.map((r, i) => {
          const x = pad + i * bw;
          return (
            <g key={r.month}>
              <rect x={x + bw * 0.18} y={y(r.transplants)} width={bw * 0.64} height={H - pad - y(r.transplants)} rx={4} fill="var(--brand)" opacity={0.85}><title>{tr("{0}: {1} transplants", label(r.month), r.transplants)}</title></rect>
              {r.transplants > 0 && <text x={x + bw / 2} y={y(r.transplants) - 5} textAnchor="middle" fontSize="11" fill="var(--text-2)">{r.transplants}</text>}
              <circle cx={x + bw / 2} cy={y(r.donors)} r={4} fill="var(--gold)"><title>{tr("{0} consented donors", r.donors)}</title></circle>
              {r.unused > 0 && <rect x={x + bw / 2 - 4} y={y(r.unused) - 4} width={8} height={8} fill="var(--danger)" transform={`rotate(45 ${x + bw / 2} ${y(r.unused)})`}><title>{tr("{0} organs not used", r.unused)}</title></rect>}
              <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--text-3)">{label(r.month)}</text>
            </g>
          );
        })}
      </svg>
      <div className="row small muted" style={{ gap: 16 }}>
        <span className="row" style={{ gap: 4 }}><span style={{ width: 12, height: 12, background: 'var(--brand)', borderRadius: 4 }} />{tr("Transplants (deceased + living)")}</span>
        <span className="row" style={{ gap: 4 }}><span style={{ width: 10, height: 10, background: 'var(--gold)', borderRadius: '50%' }} />{tr("Consented donors")}</span>
        <span className="row" style={{ gap: 4 }}><span style={{ width: 9, height: 9, background: 'var(--danger)', transform: 'rotate(45deg)' }} />{tr("Organs not used")}</span>
      </div>
      <details className="small" style={{ marginTop: 4 }}><summary style={{ cursor: 'pointer' }}>{tr("View as table")}</summary>
        <table className="table" style={{ marginTop: 4 }}><thead><tr><th>{tr("Month")}</th><th className="right">{tr("Transplants")}</th><th className="right">{tr("Donors")}</th><th className="right">{tr("Not used")}</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.month}><td>{label(r.month)} {r.month.slice(0, 4)}</td><td className="right">{r.transplants}</td><td className="right">{r.donors}</td><td className="right">{r.unused}</td></tr>)}</tbody></table>
      </details>
    </Card>
  );
}

export default function Analytics() {
  const a = useAsync(() => api.get<any>('/analytics/overview'), []);
  if (a.loading) return <Loading />;
  if (a.error) return <ErrorBox error={a.error} onRetry={a.reload} />;
  const d = a.data;
  const f = d.funnel ?? {};
  const funnel: [string, number][] = [
    [tr("Potential donors reported"), f.alerts ?? 0],
    [tr("Brainstem death certified"), f.certified ?? 0],
    [tr("Family consented"), f.consented ?? 0],
    [tr("At least one organ transplanted"), f.utilised ?? 0],
  ];
  const maxDecl = Math.max(1, ...d.declines.map((x: any) => x.n));
  const sexRows = d.equity.sex as any[];
  const totalW = sexRows.reduce((s, r) => s + r.waiting, 0);
  const totalT = sexRows.reduce((s, r) => s + r.transplanted, 0);
  const livingTotal = (d.equity.livingDonorSex as any[]).reduce((s, r) => s + r.n, 0);
  const pw = d.pendingWork ?? {};

  return (
    <>
      <PageHeader eyebrow={d.scope === 'STATE' ? tr("Statewide") : tr("Your hospital")} title={tr("Analytics & equity")} sub={tr("Where organs are lost, how quickly offers are answered, and whether access is fair.")} />

      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <Kpi label={tr("Pending approvals")} value={pw.approvals ?? 0} to="/staff/approvals" tone={pw.approvals ? 'warn' : undefined} />
        {d.scope === 'STATE' && <Kpi label={tr("Open integrity flags")} value={pw.open_flags ?? 0} to="/staff/admin/flags" tone={pw.open_flags ? 'warn' : undefined} />}
        <Kpi label={tr("Unreviewed emergency access")} value={pw.unreviewed_break_glass ?? 0} to="/staff/admin/break-glass" tone={pw.unreviewed_break_glass ? 'danger' : undefined} />
        {d.scope === 'STATE' && <Kpi label={tr("Hospital applications")} value={pw.pending_hospitals ?? 0} to="/staff/admin/hospitals" />}
      </div>

      {d.monthly?.length > 0 && <MonthlyChart rows={d.monthly} />}

      <div className="grid cols-2">
        <Card title={tr("Deceased donation funnel")}>
          <div className="stack">
            {funnel.map(([label, n], i) => (
              <HBar key={label} label={label} value={n} max={Math.max(1, funnel[0][1])} display={<>{n}{i > 0 && funnel[i - 1][1] > 0 && <span className="faint"> ({pct(n / funnel[i - 1][1])})</span>}</>} />
            ))}
            {f.refused > 0 && <p className="faint">{trn("Family refusals: {0}. Each refusal is an opportunity to improve counselling.", { 0: f.refused })}</p>}
          </div>
        </Card>
        <Card title={tr("Offer decline reasons")}>
          {d.declines.length === 0 ? <p className="muted">{tr("No declined offers.")}</p> : (
            <div className="stack">{d.declines.map((x: any) => <HBar key={x.code} label={x.label} value={x.n} max={maxDecl} />)}</div>
          )}
        </Card>
      </div>

      <div style={{ marginTop: 16 }}>
        <Card title={tr("Organ utilisation")} pad={false}>
          {d.organs.length === 0 ? <Empty>{tr("No donated organs yet.")}</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{tr("Organ")}</th><th className="right">{tr("Recovered")}</th><th className="right">{tr("Transplanted")}</th><th className="right">{tr("Discarded")}</th><th className="right">{tr("Escalated")}</th><th>{tr("Utilisation")}</th><th className="right">{tr("Avg AI nonuse risk")}</th></tr></thead>
                <tbody>
                  {d.organs.map((o: any) => {
                    const u = rate(o.transplanted, o.total);
                    return (
                      <tr key={o.organ}>
                        <td>{organLabel(o.organ)}</td>
                        <td className="right">{o.total}</td>
                        <td className="right">{o.transplanted}</td>
                        <td className="right">{o.discarded}</td>
                        <td className="right">{o.escalated}</td>
                        <td style={{ minWidth: 160 }}>
                          <div className="row" style={{ flexWrap: 'nowrap' }}>
                            <div className="bar grow"><span style={{ width: `${(u ?? 0) * 100}%` }} /></div>
                            <span className="mono small">{pct(u)}</span>
                          </div>
                        </td>
                        <td className="right mono">{o.avg_risk !== null ? pct(Number(o.avg_risk)) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div className="grid cols-2" style={{ marginTop: 16 }}>
        <Card title={tr("Average offer response time")}>
          {d.responseTimes.length === 0 ? <p className="muted">{tr("No responses yet.")}</p> : (
            <div className="stack">{d.responseTimes.map((r: any) => <HBar key={r.organ} label={organLabel(r.organ)} value={Number(r.avg_minutes)} max={Math.max(...d.responseTimes.map((x: any) => Number(x.avg_minutes)), 1)} display={`${r.avg_minutes} min`} />)}</div>
          )}
          <p className="faint" style={{ marginTop: 8 }}>{tr("Minutes from offer to accept/decline. Faster answers keep more organs viable.")}</p>
        </Card>
        <Card title={tr("Time from allocation to placement")}>
          {d.timeToPlacement.length === 0 ? <p className="muted">{tr("No placements yet.")}</p> : (
            <div className="stack">{d.timeToPlacement.map((r: any) => <HBar key={r.organ} label={organLabel(r.organ)} value={Number(r.avg_minutes)} max={Math.max(...d.timeToPlacement.map((x: any) => Number(x.avg_minutes)), 1)} display={`${r.avg_minutes} min`} />)}</div>
          )}
        </Card>
      </div>

      <h2 style={{ margin: '24px 0 12px' }}>{tr("Equity monitoring")}</h2>
      <div className="grid cols-3">
        <Card title={tr("Waiting vs transplanted, by sex")}>
          <table className="table">
            <thead><tr><th>{tr("Sex")}</th><th className="right">{tr("Share of waiting")}</th><th className="right">{tr("Share of transplants")}</th></tr></thead>
            <tbody>
              {sexRows.map((r) => (
                <tr key={r.sex}>
                  <td>{SEX[r.sex] ?? r.sex}</td>
                  <td className="right mono">{pct(rate(r.waiting, totalW))} <span className="faint">({r.waiting})</span></td>
                  <td className="right mono">{pct(rate(r.transplanted, totalT))} <span className="faint">({r.transplanted})</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="faint" style={{ marginTop: 8 }}>{tr("A group whose share of transplants is consistently below its share of the waiting list warrants review.")}</p>
        </Card>
        <Card title={tr("Living donors, by sex")}>
          {livingTotal === 0 ? <p className="muted">{tr("No living donors recorded.")}</p> : (
            <div className="stack">
              {(d.equity.livingDonorSex as any[]).map((r) => <HBar key={r.sex} label={SEX[r.sex] ?? r.sex} value={r.n} max={livingTotal} display={`${r.n} (${pct(r.n / livingTotal)})`} />)}
            </div>
          )}
          <p className="faint" style={{ marginTop: 8 }}>{tr("Nationally, most living kidney donors are women while most recipients are men. Track this to make sure donation stays voluntary and family pressure is addressed in counselling.")}</p>
        </Card>
        <Card title={tr("By district (top 15)")} pad={false}>
          <div className="table-wrap" style={{ maxHeight: 360, overflowY: 'auto' }}>
            <table className="table">
              <thead><tr><th>{tr("District")}</th><th className="right">{tr("Waiting")}</th><th className="right">{tr("Transplanted")}</th><th className="right">{tr("Rate")}</th></tr></thead>
              <tbody>
                {(d.equity.district as any[]).map((r) => (
                  <tr key={r.district}>
                    <td>{title(r.district)}</td>
                    <td className="right">{r.waiting}</td>
                    <td className="right">{r.transplanted}</td>
                    <td className="right mono">{pct(rate(r.transplanted, r.waiting + r.transplanted))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}
