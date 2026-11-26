import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { fmtDateTime, organLabel, title } from '../../../lib/format';
import { Badge, Card, ErrorBox, Field, Loading, PageHeader, Tabs, useAction, useAsync } from '../../../components/ui';
import { tr, trn } from '../../../lib/i18n';

const POINT_FIELDS: [string, string, string][] = [
  ['waitingPerYear', tr("Waiting time — points per year"), tr("From dialysis start or listing date")],
  ['waitingCap', tr("Waiting time — maximum points"), ''],
  ['hlaMax', tr("HLA match — maximum points"), tr("Scaled by A + B + 2×DR mismatches")],
  ['cpra80', tr("Sensitised (cPRA ≥ 80%)"), ''],
  ['cpra95', tr("Highly sensitised (cPRA ≥ 95%)"), ''],
  ['pediatric', tr("Paediatric recipient (< 18)"), ''],
  ['ageMatch', tr("Donor–recipient age match"), tr("Older-to-older / younger to younger")],
  ['meldFactor', tr("MELD multiplier (liver)"), tr("Points = MELD × factor")],
  ['aboIdentical', 'ABO identical', ''],
  ['sameHospital', tr("Same hospital (shorter ischaemia)"), ''],
  ['sameDistrict', tr("Same district"), ''],
  ['priorLivingDonor', tr("Recipient is a prior living donor"), ''],
  ['aiWeight', tr("AI predicted graft survival — weight"), tr("Points = weight × probability (0–20). Set 0 to disable.")],
];

export default function Policy() {
  const { can } = useAuth();
  const active = useAsync(() => api.get<any>('/policy/active'), []);
  const versions = useAsync(() => (can('SOTTO_OFFICER') ? api.get<any[]>('/policy/versions') : Promise.resolve([])), []);
  const [cfg, setCfg] = useState<any>(null);
  const [organ, setOrgan] = useState('KIDNEY');
  const [notes, setNotes] = useState('');
  const [submitted, setSubmitted] = useState<any>(null);
  const { busy, run } = useAction();

  useEffect(() => {
    if (active.data) setCfg(structuredClone(active.data.config));
  }, [active.data]);

  if (active.loading || !cfg) return active.error ? <ErrorBox error={active.error} /> : <Loading />;
  const op = cfg.organs[organ];
  const setOp = (patch: any) => setCfg({ ...cfg, organs: { ...cfg.organs, [organ]: { ...op, ...patch } } });
  const setPts = (k: string, v: number) => setOp({ points: { ...op.points, [k]: v } });
  const num = (v: string) => (v === '' ? 0 : Number(v));
  const urgencyEntries = Object.entries(op.points.urgencyStatus ?? {}) as [string, number][];

  const submit = async () => {
    const r = await run(() => api.post('/policy', { config: cfg, notes }), tr("Draft saved — awaiting second officer"));
    if (r) { setSubmitted(r); setNotes(''); await versions.reload(); }
  };

  return (
    <>
      <PageHeader eyebrow={tr("Governance")} title={tr("Allocation policy")} sub={<>{trn("Active version {0}. Every allocation run records the version it used so rankings can be reproduced.", { 0: <strong>{tr("v")}{active.data.version}</strong> })}</>} />
      <div className="alert-box ok" style={{ marginBottom: 16 }}>
        {trn("{0} The allocation engine has no access to religion, caste, income, gender or any other nonmedical attribute, and cannot be configured to use them. Faith and cultural preferences are used only for counselling and care, never for matching.", { 0: <strong>{tr("Medical criteria only.")}</strong> })}
      </div>
      {submitted && <div className="alert-box info" style={{ marginBottom: 16 }}>{trn("Draft v{0} created. It becomes active only after a {1} approves it in {2}.", { 0: submitted.policy.version, 1: <strong>{tr("second SOTTO officer")}</strong>, 2: <Link to="/staff/approvals">{tr("Approvals")}</Link> })}</div>}

      <div className="grid cols-2" style={{ gridTemplateColumns: '2fr 1fr' }}>
        <Card title={tr("Edit policy")}>
          <div className="row" style={{ marginBottom: 12 }}>
            <label className="check"><input type="checkbox" checked={cfg.aiEnabled} onChange={(e) => setCfg({ ...cfg, aiEnabled: e.target.checked })} />{" "}{tr("AI graft survival score enabled")}</label>
            <Field label={tr("Retrieval buffer before cross clamp (h)")}><input className="input" type="number" step="0.5" min={0} style={{ width: 100 }} value={cfg.retrievalBufferHours} onChange={(e) => setCfg({ ...cfg, retrievalBufferHours: num(e.target.value) })} /></Field>
          </div>
          <Tabs tabs={Object.keys(cfg.organs).map((o) => [o, organLabel(o)] as [string, string])} value={organ} onChange={setOrgan} />
          <div className="stack">
            <div className="form-grid">
              <label className="check"><input type="checkbox" checked={op.enabled} onChange={(e) => setOp({ enabled: e.target.checked })} />{" "}{tr("Allocation enabled")}</label>
              <Field label={tr("ABO rule")}>
                <select className="input" value={op.aboMode} onChange={(e) => setOp({ aboMode: e.target.value })}>
                  <option value="IDENTICAL_FIRST">{tr("Identical first, then compatible")}</option>
                  <option value="COMPATIBLE">{tr("Any compatible")}</option>
                </select>
              </Field>
              <Field label={tr("Max cold ischaemia (h)")}><input className="input" type="number" min={1} value={op.maxCitHours} onChange={(e) => setOp({ maxCitHours: num(e.target.value) })} /></Field>
              <Field label={tr("Offer response window (min)")}><input className="input" type="number" min={1} value={op.offerWindowMin} onChange={(e) => setOp({ offerWindowMin: Math.round(num(e.target.value)) })} /></Field>
              <label className="check"><input type="checkbox" checked={op.requireNegativeVirtualCrossmatch} onChange={(e) => setOp({ requireNegativeVirtualCrossmatch: e.target.checked })} />{" "}{tr("Require negative virtual crossmatch")}</label>
              <label className="check"><input type="checkbox" checked={op.requirePhysicalCrossmatch} onChange={(e) => setOp({ requirePhysicalCrossmatch: e.target.checked })} />{" "}{tr("Require physical crossmatch before transplant")}</label>
            </div>
            <div className="form-grid">
              <label className="check"><input type="checkbox" checked={!!op.sizeRatio} onChange={(e) => setOp({ sizeRatio: e.target.checked ? { min: 0.7, max: 1.4 } : null })} />{" "}{tr("Size-match filter (donor/recipient weight)")}</label>
              {op.sizeRatio && <>
                <Field label={tr("Min ratio")}><input className="input" type="number" step="0.05" value={op.sizeRatio.min} onChange={(e) => setOp({ sizeRatio: { ...op.sizeRatio, min: num(e.target.value) } })} /></Field>
                <Field label={tr("Max ratio")}><input className="input" type="number" step="0.05" value={op.sizeRatio.max} onChange={(e) => setOp({ sizeRatio: { ...op.sizeRatio, max: num(e.target.value) } })} /></Field>
              </>}
            </div>
            <h4>{tr("Points")}</h4>
            <div className="form-grid">
              <Field label={tr("Waiting time measured from")}>
                <select className="input" value={op.points.waitingFrom} onChange={(e) => setOp({ points: { ...op.points, waitingFrom: e.target.value } })}>
                  <option value="DIALYSIS">{tr("Dialysis start")}</option>
                  <option value="LISTING">{tr("Listing date")}</option>
                </select>
              </Field>
              {POINT_FIELDS.map(([k, label, hint]) => (
                <Field key={k} label={label} hint={hint || undefined}>
                  <input className="input" type="number" step="0.5" min={0} max={k === 'aiWeight' ? 20 : undefined} value={op.points[k]} onChange={(e) => setPts(k, num(e.target.value))} />
                </Field>
              ))}
            </div>
            <h4>{tr("Urgency status points")}</h4>
            <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
              {urgencyEntries.length === 0 && <p className="faint">{tr("No urgency tiers for this organ.")}</p>}
              {urgencyEntries.map(([k, v]) => (
                <div key={k} className="row">
                  <span className="mono" style={{ width: 140 }}>{k}</span>
                  <input className="input" type="number" min={0} style={{ width: 120 }} value={v} onChange={(e) => setOp({ points: { ...op.points, urgencyStatus: { ...op.points.urgencyStatus, [k]: num(e.target.value) } } })} />
                  <button className="btn sm ghost" onClick={() => { const u = { ...op.points.urgencyStatus }; delete u[k]; setOp({ points: { ...op.points, urgencyStatus: u } }); }}>{tr("Remove")}</button>
                </div>
              ))}
              <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => { const name = prompt(tr("Urgency status code (e.g. 1, 2, SUPER_URGENT)")); if (name) setOp({ points: { ...op.points, urgencyStatus: { ...op.points.urgencyStatus, [name.trim().toUpperCase()]: 0 } } }); }}>{tr("Add tier")}</button>
            </div>
            <h4>{tr("Fast track (parallel offers for organs at risk of nonuse)")}</h4>
            <div className="form-grid">
              <Field label={tr("AI nonuse risk threshold")} hint="0–1"><input className="input" type="number" step="0.05" min={0} max={1} value={op.fastTrack.riskThreshold} onChange={(e) => setOp({ fastTrack: { ...op.fastTrack, riskThreshold: num(e.target.value) } })} /></Field>
              <Field label={tr("…or after this many declines")}><input className="input" type="number" min={1} value={op.fastTrack.afterDeclines} onChange={(e) => setOp({ fastTrack: { ...op.fastTrack, afterDeclines: Math.round(num(e.target.value)) } })} /></Field>
              <Field label={tr("Parallel offers per wave")}><input className="input" type="number" min={1} max={10} value={op.fastTrack.parallelOffers} onChange={(e) => setOp({ fastTrack: { ...op.fastTrack, parallelOffers: Math.round(num(e.target.value)) } })} /></Field>
            </div>
            <div className="divider" />
            <Field label={tr("Change notes (required)")} hint={tr("Explain what changed and why — this is part of the public audit trail.")}><textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
            <div className="row">
              <button className="btn primary" disabled={busy || notes.trim().length < 5 || !can('SOTTO_OFFICER')} onClick={submit}>{tr("Submit for approval")}</button>
              <button className="btn" onClick={() => setCfg(structuredClone(active.data.config))}>{tr("Discard changes")}</button>
            </div>
          </div>
        </Card>
        <Card title={tr("Versions")} pad={false}>
          {versions.loading ? <Loading /> : (
            <table className="table">
              <tbody>
                {(versions.data ?? []).map((v) => (
                  <tr key={v.id}>
                    <td>
                      <div className="row"><strong>{tr("v")}{v.version}</strong>{v.active ? <Badge tone="ok">{tr("Active")}</Badge> : v.activated_at ? <Badge>{tr("Retired")}</Badge> : <Badge tone="warn">{tr("Draft")}</Badge>}</div>
                      <div className="small">{v.notes}</div>
                      <div className="faint">{v.created_by_name ?? tr("System")} · {fmtDateTime(v.created_at)}{v.approved_by_name && tr(" · approved by {0}", v.approved_by_name)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="card-body faint">{trn("Policy for {0} is shown on the left.", { 0: title(organ) })}</div>
        </Card>
      </div>
    </>
  );
}
