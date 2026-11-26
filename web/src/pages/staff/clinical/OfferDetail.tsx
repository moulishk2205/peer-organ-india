import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { useLiveRefresh } from '../../../lib/live';
import { fmtDateTime, organLabel, pct, title } from '../../../lib/format';
import { Badge, Card, Countdown, ErrorBox, Field, HBar, KV, Loading, Modal, PageHeader, ViabilityBar, useAction, useAsync } from '../../../components/ui';
import { BREAKDOWN_LABELS } from './CaseOrgans';
import { fmtHla } from './shared';
import { InsightsPanel } from '../../../components/Insights';
import { AiReview } from '../../../components/AiReview';
import { tr, trn } from '../../../lib/i18n';

export default function OfferDetail() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const q = useAsync(() => api.get<any>(`/offers/${id}`), [id]);
  const codes = useAsync(() => api.get<Record<string, string>>('/offers/decline-codes'), []);
  useLiveRefresh(q.reload);
  const { busy, run } = useAction();
  const [declineOpen, setDeclineOpen] = useState(false);
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [xm, setXm] = useState({ result: 'NEGATIVE', method: 'FLOW', note: '' });

  if (q.loading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} onRetry={q.reload} />;
  const o = q.data!;
  const e = o.rankingEntry;
  const pending = o.status === 'PENDING';
  const canRespond = pending && can('TRANSPLANT_SURGEON', 'TRANSPLANT_COORDINATOR');
  const xmPending = o.status === 'ACCEPTED' && o.crossmatch?.required && o.crossmatch?.status === 'PENDING';
  const v = o.virology ?? {};
  const labs = o.labs ?? {};
  const cm = o.comorbidities ?? {};
  const labels: Record<string, string> = o.featureLabels ?? {};

  const respond = async (accept: boolean) => {
    const r = await run(() => api.post(`/offers/${id}/respond`, accept ? { accept: true } : { accept: false, code, note: note || undefined }), accept ? tr("Offer accepted — donor hospital notified") : tr("Offer declined — next candidate notified"));
    if (r) {
      setDeclineOpen(false);
      setAcceptOpen(false);
      q.reload();
    }
  };
  const recordXm = async () => {
    const r = await run(() => api.post(`/offers/${id}/crossmatch`, { result: xm.result, method: xm.method, note: xm.note || undefined }), tr("Crossmatch recorded"));
    if (r) q.reload();
  };

  const maxPts = e ? Math.max(1, ...Object.values(e.breakdown as Record<string, number>).map(Number)) : 1;
  const maxEff = e?.ai ? Math.max(0.01, ...e.ai.contributions.map((c: any) => Math.abs(c.effect))) : 0.01;

  return (
    <>
      <PageHeader
        eyebrow={tr("Offer · {0}", o.case_no)}
        title={<span className="row">{trn("{0} for {1}", { 0: organLabel(o.organ, o.laterality), 1: <span className="mono">{o.registry_id}</span> })}{" "}<Badge status={o.status} /></span>}
        sub={<>{trn("From {0} ({1}) to {2} · sent {3} · rank #{4}, wave {5}", { 0: o.donor_hospital, 1: o.donor_city, 2: o.hospital_name, 3: fmtDateTime(o.sent_at), 4: o.rank, 5: o.wave })}</>}
        actions={<Link className="btn" to={`/staff/cases/${o.case_id}`}>{tr("Open donor case")}</Link>}
      />

      {pending && (
        <Card className="alert">
          <div className="row between">
            <div>
              <div className="label">{tr("Respond within")}</div>
              <div style={{ fontSize: 36, fontWeight: 600 }}><Countdown to={o.expires_at} urgentMinutes={10} /></div>
              <div className="faint">{trn("Expires {0}. If unanswered, the offer moves to the next candidate.", { 0: fmtDateTime(o.expires_at) })}</div>
            </div>
            {canRespond ? (
              <div className="row">
                <button className="btn lg" disabled={busy} onClick={() => setDeclineOpen(true)}>{tr("Decline")}</button>
                <button className="btn lg primary" disabled={busy} onClick={() => setAcceptOpen(true)}>{tr("Accept offer")}</button>
              </div>
            ) : (
              <span className="muted">{tr("Only a transplant surgeon or coordinator can respond.")}</span>
            )}
          </div>
        </Card>
      )}
      {o.status === 'DECLINED' && <div className="alert-box warn">{trn("Declined: {0}", { 0: codes.data?.[o.decline_code] ?? title(o.decline_code) })}{o.decline_note ? ` — ${o.decline_note}` : ''}</div>}
      {o.status === 'WITHDRAWN' && <div className="alert-box info">{tr("This offer was withdrawn because the organ was placed with another centre.")}</div>}
      {o.status === 'CROSSMATCH_POSITIVE' && <div className="alert-box error">{tr("Positive crossmatch — the organ has been reoffered to the next candidate.")}</div>}

      <div style={{ height: 16 }} />
      <div className="grid cols-2">
        <Card title={tr("Donor (deidentified)")}>
          <KV
            items={[
              [tr("Age / sex"), `${o.age} / ${o.sex}`],
              [tr("Blood group"), <strong>{o.blood_group}</strong>],
              [tr("Height / weight"), `${o.height_cm ?? '—'} cm / ${o.weight_kg ?? '—'} kg`],
              [tr("Cause of death"), o.cause_of_death],
              ['HLA (A · B · DR)', <span className="mono">{fmtHla(o.donor_hla)}</span>],
              [tr("Virology"), ['hiv', 'hbsag', 'hcv', 'hbcab'].map((k) => <span key={k} className={`badge ${v[k] === 'POS' ? 'danger' : v[k] === 'NEG' ? 'ok' : ''}`} style={{ marginRight: 4 }}>{k.toUpperCase()} {v[k] ?? '?'}</span>)],
              [tr("Labs"), Object.keys(labs).length ? Object.entries(labs).map(([k, x]) => `${k} ${x}`).join(' · ') : '—'],
              [tr("Comorbidities"), Object.entries(cm).filter(([, x]) => x).map(([k]) => title(k)).join(', ') || tr("None recorded")],
              [tr("Organ assessment"), Object.entries(o.quality ?? {}).filter(([k]) => !['nonUtilExplanation', 'viabilityAlert'].includes(k)).map(([k, x]) => `${title(k)}: ${String(x)}`).join(' · ') || '—'],
              [tr("Nonutilisation risk"), o.non_util_risk === null ? '—' : pct(o.non_util_risk)],
            ]}
          />
        </Card>
        <Card title={tr("Your recipient")}>
          <KV
            items={[
              [tr("Registry ID"), <span className="mono">{o.registry_id}</span>],
              [tr("Name"), o.recipient_name],
              [tr("Age"), o.recipient_age],
              [tr("Blood group"), <strong>{o.recipient_blood_group}</strong>],
              [tr("Weight"), o.recipient_weight ? `${o.recipient_weight} kg` : '—'],
              ['HLA (A · B · DR)', <span className="mono">{fmtHla(o.recipient_hla)}</span>],
              ['cPRA', `${o.cpra}%`],
              ['HLA mismatches', e?.hla ? `${e.hla.A}-${e.hla.B}-${e.hla.DR} (${e.hla.total}/6)` : '—'],
            ]}
          />
        </Card>

        <InsightsPanel insights={o.insights} title={tr("Clinical insights: should we accept this offer?")} />
        <AiReview request={{ offerId: o.id }} resetKey={o.id} />
        <Card title={tr("Why this recipient was ranked here")}>
          {!e ? <p className="muted">{tr("No ranking entry.")}</p> : (
            <div className="stack">
              <div className="row"><span className={`badge ${e.tier <= 0 ? 'danger' : e.tier === 1 ? 'brand' : ''}`}>{e.tierLabel}</span><span>{trn("Rank {0} · {1} points", { 0: <strong>#{e.rank}</strong>, 1: <strong>{e.total}</strong> })}</span></div>
              <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
                {Object.entries(e.breakdown as Record<string, number>).map(([k, val]) => <HBar key={k} label={BREAKDOWN_LABELS[k] ?? k} value={val} max={maxPts} display={val} />)}
              </div>
              {(e.notes ?? []).map((n: string) => <div key={n} className="faint">{n}</div>)}
              <p className="faint">{tr("Ranking is deterministic and reproducible from the published policy version. Ties are broken by earliest listing date.")}</p>
            </div>
          )}
        </Card>

        <Card title={tr("AI predicted one year graft survival")}>
          {!e?.ai ? <p className="muted">{tr("AI prediction not available for this organ / policy.")}</p> : (
            <div className="stack">
              <div style={{ fontSize: 30, fontWeight: 600 }}>{pct(e.ai.probability)}</div>
              <p className="faint">{tr("Advisory. It contributes at most a bounded, visible number of points (“AI graft survival” above) — it never overrides medical filters or policy.")}</p>
              <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
                {e.ai.contributions.map((c: any) => (
                  <HBar key={c.feature} label={`${labels[c.feature] ?? c.feature} (${Number.isInteger(c.value) ? c.value : Number(c.value).toFixed(2)})`} value={c.effect} max={maxEff} tone={c.effect < 0 ? 'danger' : ''} display={`${c.effect > 0 ? '+' : ''}${(c.effect * 100).toFixed(1)}%`} />
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card title={tr("Logistics & viability")}>
          <div className="stack">
            <ViabilityBar hoursLeft={o.viability?.hoursLeft} maxHours={o.viability?.maxHours ?? 24} />
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{tr("Mode")}</th><th className="right">{tr("Distance")}</th><th className="right">ETA</th></tr></thead>
                <tbody>
                  {(o.route?.options ?? []).map((r: any, i: number) => (
                    <tr key={r.mode}><td>{title(r.mode)} {i === 0 && <Badge tone="brand">{tr("fastest")}</Badge>}</td><td className="right mono">{trn("{0} km", { 0: r.distanceKm })}</td><td className="right mono">{trn("{0} min", { 0: r.etaMinutes })}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            {e?.expectedCitHours !== undefined && <p className="faint">{trn("Expected cold ischaemia at arrival: {0} h", { 0: e.expectedCitHours })}</p>}
          </div>
        </Card>

        {o.crossmatch?.required && (
          <Card title={tr("Physical crossmatch")}>
            {xmPending && can('HLA_LAB') ? (
              <div className="stack">
                <p className="muted small">{tr("Required before transplant. A positive crossmatch automatically reoffers the organ.")}</p>
                <div className="form-grid">
                  <Field label={tr("Result")}>
                    <select className="input" value={xm.result} onChange={(ev) => setXm({ ...xm, result: ev.target.value })}><option value="NEGATIVE">{tr("Negative (compatible)")}</option><option value="POSITIVE">{tr("Positive (incompatible)")}</option></select>
                  </Field>
                  <Field label={tr("Method")}>
                    <select className="input" value={xm.method} onChange={(ev) => setXm({ ...xm, method: ev.target.value })}><option value="CDC">CDC</option><option value="FLOW">{tr("Flow cytometry")}</option><option value="VIRTUAL">{tr("Virtual")}</option></select>
                  </Field>
                </div>
                <Field label={tr("Note")}><textarea className="input" value={xm.note} onChange={(ev) => setXm({ ...xm, note: ev.target.value })} /></Field>
                <button className="btn primary" disabled={busy} onClick={recordXm}>{tr("Record crossmatch")}</button>
              </div>
            ) : (
              <KV items={[[tr("Status"), <Badge status={o.crossmatch.status} />], [tr("Method"), o.crossmatch.method ?? '—'], [tr("Recorded"), fmtDateTime(o.crossmatch.recordedAt)], [tr("Note"), o.crossmatch.note ?? '—']]} />
            )}
          </Card>
        )}
      </div>

      <Modal open={acceptOpen} onClose={() => setAcceptOpen(false)} title={tr("Accept this organ?")} footer={<><button className="btn" onClick={() => setAcceptOpen(false)}>{tr("Cancel")}</button><button className="btn primary" disabled={busy} onClick={() => respond(true)}>{tr("Confirm acceptance")}</button></>}>
        <p>{tr("Accepting withdraws parallel offers to other centres and notifies the donor hospital to plan retrieval and transport.")}{o.crossmatch?.required === undefined && tr(" A physical crossmatch may be required.")}</p>
      </Modal>
      <Modal open={declineOpen} onClose={() => setDeclineOpen(false)} title={tr("Decline offer")} footer={<><button className="btn" onClick={() => setDeclineOpen(false)}>{tr("Cancel")}</button><button className="btn danger" disabled={busy || !code || (code === 'OTHER' && !note.trim())} onClick={() => respond(false)}>{tr("Decline")}</button></>}>
        <div className="stack">
          <Field label={tr("Reason code (reported to the State)")}>
            <select className="input" value={code} onChange={(ev) => setCode(ev.target.value)}>
              <option value="">{tr("Select…")}</option>
              {Object.entries(codes.data ?? {}).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </Field>
          <Field label={code === 'OTHER' ? tr("Explanation (required)") : tr("Note (optional)")}><textarea className="input" value={note} maxLength={500} onChange={(ev) => setNote(ev.target.value)} /></Field>
        </div>
      </Modal>
    </>
  );
}
