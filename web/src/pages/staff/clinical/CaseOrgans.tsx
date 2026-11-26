import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { fmtDateTime, organLabel, ORGANS, pct, title } from '../../../lib/format';
import { OrganIcon, ViabilityRing } from '../../../components/brand';
import { Badge, Card, Countdown, Empty, Field, HBar, Loading, Modal, ViabilityBar, useAction, useAsync } from '../../../components/ui';
import { ArrowRight, X } from '@phosphor-icons/react';
import { tr, trn, trs } from '../../../lib/i18n';

export type RankedEntry = {
  rank: number; recipientId: string; registryId: string; hospitalId: string; hospitalName: string; tier: number; tierLabel: string; total: number;
  breakdown: Record<string, number>; ai: { probability: number; contributions: { feature: string; value: number; effect: number }[] } | null;
  distanceKm?: number; etaMinutes?: number; transportMode?: string; expectedCitHours?: number; notes?: string[];
};

export const BREAKDOWN_LABELS: Record<string, string> = {
  waiting: tr("Waiting time"), meld: 'MELD', urgency: tr("Urgency"), hla: 'HLA match', sensitisation: tr("Sensitisation"), paediatric: tr("Paediatric"), ageMatch: tr("Age match"),
  priorLivingDonor: tr("Prior living donor"), aboIdentical: 'ABO identical', sameHospital: tr("Same hospital"), sameDistrict: tr("Same district"), aiGraftSurvival: tr("AI graft survival"),
};

export function BreakdownChips({ b }: { b: Record<string, number> }) {
  const entries = Object.entries(b ?? {});
  if (!entries.length) return <span className="faint">—</span>;
  return (
    <div className="row" style={{ '--gap': '4px' } as React.CSSProperties}>
      {entries.map(([k, v]) => <span key={k} className={`badge ${k === 'aiGraftSurvival' ? 'info' : ''}`} title={BREAKDOWN_LABELS[k] ?? k}>{BREAKDOWN_LABELS[k] ?? k} {v}</span>)}
    </div>
  );
}

export function RankingTable({ ranked, highlight }: { ranked: RankedEntry[]; highlight?: Set<string> }) {
  if (!ranked.length) return <Empty>{tr("No eligible candidates.")}</Empty>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>#</th><th>{tr("Recipient")}</th><th>{tr("Centre")}</th><th>{tr("Tier")}</th><th className="right">{tr("Points")}</th><th>{tr("Breakdown")}</th><th>{tr("AI one year graft")}</th><th>{tr("Route")}</th><th>{tr("Exp. CIT")}</th></tr></thead>
        <tbody>
          {ranked.map((r) => (
            <tr key={r.recipientId} style={highlight?.has(r.recipientId) ? { background: 'var(--brand-soft)' } : undefined}>
              <td className="mono">{r.rank}</td>
              <td className="mono">{r.registryId}</td>
              <td className="small">{r.hospitalName}</td>
              <td><span className={`badge ${r.tier <= 0 ? 'danger' : r.tier === 1 ? 'brand' : ''}`}>{r.tierLabel}</span></td>
              <td className="right mono"><strong>{r.total}</strong></td>
              <td><BreakdownChips b={r.breakdown} /></td>
              <td className="mono">{r.ai ? pct(r.ai.probability) : '—'}</td>
              <td className="small nowrap">{r.transportMode ? tr("{0} · {1} km · {2} min", title(r.transportMode), r.distanceKm, r.etaMinutes) : '—'}</td>
              <td className="mono">{r.expectedCitHours !== undefined ? tr("{0} h", r.expectedCitHours) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AiRisk({ organId }: { organId: string }) {
  const q = useAsync(() => api.get<{ risk: { probability: number; contributions: { feature: string; value: number; effect: number }[] } | null; featureLabels: Record<string, string> }>(`/compat/organ-risk/${organId}`), [organId]);
  if (q.loading) return <Loading label={tr("Computing risk…")} />;
  if (q.error) return <div className="alert-box error">{q.error}</div>;
  const r = q.data!.risk;
  if (!r) return <p className="muted">{tr("AI risk is not available for this organ type.")}</p>;
  const max = Math.max(0.01, ...r.contributions.map((c) => Math.abs(c.effect)));
  return (
    <div className="stack">
      <div className="row">
        <div className={`kpi`} style={{ padding: 0 }}>
          <div className="label">{tr("Probability the organ goes unused")}</div>
          <div className={`value ${r.probability >= 0.6 ? 'danger-text' : r.probability >= 0.35 ? 'warn-text' : 'ok-text'}`}>{pct(r.probability)}</div>
        </div>
      </div>
      <p className="faint">{tr("When this crosses the policy threshold, offers are sent to several centres in parallel (fast track) to avoid wasting the organ.")}</p>
      <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
        {r.contributions.map((c) => (
          <HBar key={c.feature} label={`${q.data!.featureLabels[c.feature] ?? c.feature} (${Number.isInteger(c.value) ? c.value : c.value.toFixed(2)})`} value={c.effect} max={max} tone={c.effect > 0 ? 'danger' : ''} display={`${c.effect > 0 ? '+' : ''}${(c.effect * 100).toFixed(1)}%`} />
        ))}
      </div>
    </div>
  );
}

export function OrganCard({ o, caseId, stage, full, onChange }: { o: any; caseId: string; stage: string; full: boolean; onChange: () => void }) {
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [preview, setPreview] = useState<{ ranked: RankedEntry[]; excluded: { registryId: string; reasons: string[] }[]; policyVersion: number } | null>(null);
  const [risk, setRisk] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState(false);
  const [ovRecipient, setOvRecipient] = useState('');
  const [ovReason, setOvReason] = useState('');
  const [candidates, setCandidates] = useState<any[]>([]);
  const canAllocate = full && can('TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER');

  const runAlloc = async () => {
    const r = await run(() => api.post(`/allocation/organs/${o.id}/run`), tr("Allocation run complete — offers dispatched"));
    if (r) onChange();
  };
  const doPreview = async () => {
    const r = await run(() => api.get(`/allocation/organs/${o.id}/preview`));
    if (r) setPreview(r);
  };
  const doDiscard = async () => {
    const r = await run(() => api.post(`/allocation/organs/${o.id}/discard`, { reason }), tr("Discard requested — a second person must approve it"));
    if (r) {
      setDiscard(false);
      setReason('');
      onChange();
    }
  };
  const openOverride = async () => {
    setOverride(true);
    const list = await api.get<any[]>(`/recipients?organ=${o.organ}&status=ACTIVE`).catch(() => []);
    setCandidates(list);
  };
  const doOverride = async () => {
    const r = await run(() => api.post(`/allocation/organs/${o.id}/override`, { recipientId: ovRecipient, reason: ovReason }), tr("Override requested — needs a second SOTTO officer"));
    if (r) {
      setOverride(false);
      onChange();
    }
  };

  const offered = new Set<string>((o.offers ?? []).map((f: any) => f.registry_id));
  const offeredIds = new Set<string>((o.run?.ranked ?? []).filter((r: RankedEntry) => offered.has(r.registryId)).map((r: RankedEntry) => r.recipientId));

  return (
    <Card
      title={<span className="row"><OrganIcon organ={o.organ} size={20} />{organLabel(o.organ, o.laterality)} <Badge status={o.status} /></span>}
      actions={
        <>
          {full && can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'SOTTO_OFFICER', 'HLA_LAB') && <button className="btn sm" onClick={() => setRisk(true)}>{tr("AI risk")}</button>}
          {canAllocate && (stage === 'ALLOCATION' || stage === 'RETRIEVAL') && ['AVAILABLE', 'ESCALATED'].includes(o.status) && (
            <>
              <button className="btn sm" disabled={busy} onClick={doPreview}>{tr("Preview ranking")}</button>
              <button className="btn sm primary" disabled={busy} onClick={runAlloc}>{tr("Run allocation")}</button>
            </>
          )}
          {can('SOTTO_OFFICER') && ['AVAILABLE', 'ALLOCATING', 'ESCALATED'].includes(o.status) && <button className="btn sm" onClick={openOverride}>{tr("Override")}</button>}
          {canAllocate && !['TRANSPLANTED', 'DISCARDED'].includes(o.status) && <button className="btn sm danger" onClick={() => setDiscard(true)}>{tr("Discard")}</button>}
        </>
      }
    >
      <div className="stack">
        <div className="grid cols-3">
          <div>
            <div className="label">{tr("Viability")}</div>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <ViabilityRing hoursLeft={o.viability?.hoursLeft} maxHours={o.viability?.maxHours ?? 24} size={54} />
              <div className="grow"><ViabilityBar hoursLeft={o.viability?.hoursLeft} maxHours={o.viability?.maxHours ?? 24} /></div>
            </div>
          </div>
          <div>
            <div className="label">{tr("Nonutilisation risk (AI)")}</div>
            <div className={o.non_util_risk >= 0.6 ? 'danger-text' : o.non_util_risk >= 0.35 ? 'warn-text' : ''}>{o.non_util_risk === null || o.non_util_risk === undefined ? '—' : pct(o.non_util_risk)}</div>
          </div>
          <div>
            <div className="label">{tr("Placed with")}</div>
            {o.recipient_registry_id ? <span><span className="mono">{o.recipient_registry_id}</span> · {o.recipient_hospital_name}</span> : <span className="faint">{tr("Not yet placed")}</span>}
          </div>
        </div>
        {o.discard_reason && <div className="alert-box error small">{trn("Discarded: {0}", { 0: o.discard_reason })}</div>}
        {o.quality && Object.keys(o.quality).filter((k) => !['nonUtilExplanation', 'viabilityAlert'].includes(k)).length > 0 && (
          <div className="faint">
            {Object.entries(o.quality).filter(([k]) => !['nonUtilExplanation', 'viabilityAlert'].includes(k)).map(([k, v]) => `${title(k)}: ${String(v)}`).join(' · ')}
          </div>
        )}
        {o.transport && (
          <div className="small">
            {trn("Transport: {0} {1} · {2} km · ETA {3} min{4}{5}{6}", { 0: <Badge status={o.transport.status} />, 1: title(o.transport.mode), 2: o.transport.distance_km, 3: o.transport.eta_minutes, 4: o.transport.green_corridor !== 'NOT_REQUESTED' && <>{" "}{tr("· Green corridor")}{" "}<Badge status={o.transport.green_corridor} /></>, 5: ' ', 6: <Link to="/staff/logistics" className="row" style={{ display: 'inline-flex', gap: 4 }}>{tr("Live board")}{" "}<ArrowRight size={12} weight="bold" aria-hidden /></Link> })}
          </div>
        )}
        {o.package && (
          <div className="small">{trn("Package {0} {1} · holder: {2}", { 0: <Link className="mono" to={`/staff/custody/${o.package.label_code}`}>{o.package.label_code}</Link>, 1: <Badge status={o.package.status} />, 2: o.package.holder ?? '—' })}</div>
        )}

        {(o.offers ?? []).length > 0 && (
          <div>
            <div className="label" style={{ marginBottom: 4 }}>{tr("Offers")}</div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{tr("Rank")}</th><th>{tr("Wave")}</th><th>{tr("Recipient")}</th><th>{tr("Centre")}</th><th>{tr("Status")}</th><th>{tr("Sent")}</th><th>{tr("Time left")}</th><th>{tr("Decline / crossmatch")}</th></tr></thead>
                <tbody>
                  {o.offers.map((f: any) => (
                    <tr key={f.id}>
                      <td className="mono">{f.rank}</td>
                      <td className="mono">{f.wave}</td>
                      <td className="mono"><Link to={`/staff/offers/${f.id}`}>{f.registry_id}</Link></td>
                      <td className="small">{f.hospital_name}</td>
                      <td><Badge status={f.status} /></td>
                      <td className="small nowrap">{fmtDateTime(f.sent_at)}</td>
                      <td>{f.status === 'PENDING' ? <Countdown to={f.expires_at} /> : <span className="faint">{f.responded_at ? fmtDateTime(f.responded_at) : '—'}</span>}</td>
                      <td className="small">
                        {f.decline_code ? title(f.decline_code) : null}
                        {f.crossmatch?.required && <span>{" "}{tr("Crossmatch:")}{" "}<Badge status={f.crossmatch.status} /></span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {full && o.run && (
          <details>
            <summary className="small" style={{ cursor: 'pointer' }}>
              {trn("Allocation run · policy v{0} · {1} eligible, {2} excluded", { 0: o.run.policy_version, 1: o.run.rankedCount, 2: o.run.excludedCount })}{o.run.fast_track ? tr(" · fast track") : ''} · {fmtDateTime(o.run.created_at)}
            </summary>
            <div style={{ marginTop: 8 }}>
              <RankingTable ranked={o.run.ranked} highlight={offeredIds} />
              {o.run.rankedCount > o.run.ranked.length && <p className="faint" style={{ marginTop: 4 }}>{trn("Showing top {0} of {1}.", { 0: o.run.ranked.length, 1: o.run.rankedCount })}</p>}
            </div>
          </details>
        )}
      </div>

      <Modal open={!!preview} onClose={() => setPreview(null)} title={tr("Ranking preview — {0}", organLabel(o.organ, o.laterality))} wide>
        {preview && (
          <div className="stack">
            <p className="muted small">{trn("Policy v{0}. Nothing has been sent; this is what a run would produce now.", { 0: preview.policyVersion })}</p>
            <RankingTable ranked={preview.ranked.slice(0, 30)} />
            {preview.excluded.length > 0 && (
              <details>
                <summary className="small" style={{ cursor: 'pointer' }}>{trn("{0} excluded candidates and why", { 0: preview.excluded.length })}</summary>
                <ul className="small" style={{ marginTop: 4 }}>
                  {preview.excluded.slice(0, 60).map((x) => <li key={x.registryId}><span className="mono">{x.registryId}</span>: {x.reasons.map((r) => trs(r)).join('; ')}</li>)}
                </ul>
              </details>
            )}
          </div>
        )}
      </Modal>

      <Modal open={risk} onClose={() => setRisk(false)} title={tr("AI nonutilisation risk — {0}", organLabel(o.organ, o.laterality))}>
        {risk && <AiRisk organId={o.id} />}
      </Modal>

      <Modal open={discard} onClose={() => setDiscard(false)} title={tr("Request organ discard")} footer={<><button className="btn" onClick={() => setDiscard(false)}>{tr("Cancel")}</button><button className="btn danger" disabled={busy || reason.trim().length < 10} onClick={doDiscard}>{tr("Request discard")}</button></>}>
        <div className="stack">
          <div className="alert-box warn">{tr("Discarding is irreversible. The request goes to a colleague for second approval (two person rule) and is permanently recorded.")}</div>
          <Field label={tr("Clinical reason (min. 10 characters)")}><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
      </Modal>

      <Modal open={override} onClose={() => setOverride(false)} title={tr("Manual allocation override")} footer={<><button className="btn" onClick={() => setOverride(false)}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || !ovRecipient || ovReason.trim().length < 20} onClick={doOverride}>{tr("Request override")}</button></>}>
        <div className="stack">
          <div className="alert-box warn">{tr("Overrides bypass the ranked order. Use only for documented medical emergencies. A second SOTTO officer must approve, and the decision is audited.")}</div>
          <Field label={tr("Recipient")}>
            <select className="input" value={ovRecipient} onChange={(e) => setOvRecipient(e.target.value)}>
              <option value="">{trn("Select active {0} candidate…", { 0: title(o.organ).toLowerCase() })}</option>
              {candidates.map((c) => <option key={c.id} value={c.id}>{c.registry_id} · {c.blood_group} · {c.hospital_name}</option>)}
            </select>
          </Field>
          <Field label={tr("Justification (min. 20 characters)")}><textarea className="input" value={ovReason} onChange={(e) => setOvReason(e.target.value)} /></Field>
        </div>
      </Modal>
    </Card>
  );
}

export function AddOrgans({ caseId, consented, onDone }: { caseId: string; consented: string[]; onDone: () => void }) {
  const { busy, run } = useAction();
  const [rows, setRows] = useState<{ organ: string; laterality: string; note: string }[]>([]);
  const options = ORGANS.filter((o) => consented.includes(o));
  const add = () => setRows([...rows, { organ: options[0] ?? 'KIDNEY', laterality: '', note: '' }]);
  const submit = async () => {
    const r = await run(
      () => api.post(`/cases/${caseId}/organs`, { organs: rows.map((x) => ({ organ: x.organ, laterality: x.laterality || undefined, quality: x.note ? { assessment: x.note } : {} })) }),
      tr("Organs listed"),
    );
    if (r) {
      setRows([]);
      onDone();
    }
  };
  if (!options.length) return <p className="faint">{tr("No organs were consented by the family.")}</p>;
  return (
    <div className="stack">
      {rows.map((r, i) => (
        <div key={i} className="row">
          <select className="input" style={{ width: 160 }} aria-label={tr("Organ")} value={r.organ} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, organ: e.target.value } : x)))}>
            {options.map((o) => <option key={o} value={o}>{title(o)}</option>)}
          </select>
          <select className="input" style={{ width: 160 }} aria-label={tr("Laterality")} value={r.laterality} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, laterality: e.target.value } : x)))}>
            <option value="">{tr("Whole / n.a.")}</option>
            {['LEFT', 'RIGHT', 'EN_BLOC', 'SPLIT_LEFT', 'SPLIT_RIGHT'].map((l) => <option key={l} value={l}>{title(l)}</option>)}
          </select>
          <input className="input grow" placeholder={tr("Assessment (e.g. biopsy, echo, function)")} value={trs(r.note)} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
          <button className="btn sm ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={tr("Remove")}><X size={16} aria-hidden /></button>
        </div>
      ))}
      <div className="row">
        <button className="btn sm" onClick={add}>{tr("Add organ")}</button>
        {rows.length > 0 && <button className="btn sm primary" disabled={busy} onClick={submit}>{trn("List {0} organ(s)", { 0: rows.length })}</button>}
      </div>
    </div>
  );
}
