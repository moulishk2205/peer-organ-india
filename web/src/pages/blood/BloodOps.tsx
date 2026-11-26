import { useState } from 'react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useLiveRefresh } from '../../lib/live';
import { BLOOD_COMPONENTS, BLOOD_GROUPS_EXT, bloodLabel, fmtDate, fmtDateTime, fmtRelative, title } from '../../lib/format';
import { Badge, Card, Empty, Field, Kpi, Loading, Modal, useAction, useAsync } from '../../components/ui';
import { tr, trn, trs } from '../../lib/i18n';

const nowLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const toIso = (local: string) => new Date(local).toISOString();
export const REQ_LABEL: Record<string, string> = { IRRADIATED: tr("Irradiated"), LEUKOREDUCED: tr("Leukoreduced") };

/** Small inline chart of the last 24 hours of readings with the allowed band shaded. */
function Spark({ readings, min, max }: { readings: { temp_c: number; alarm: boolean }[]; min: number; max: number }) {
  if (readings.length < 2) return <span className="faint">{tr("No readings yet")}</span>;
  const W = 220;
  const Hh = 48;
  const vals = readings.map((r) => r.temp_c);
  const lo = Math.min(min, ...vals) - 1;
  const hi = Math.max(max, ...vals) + 1;
  const y = (v: number) => Hh - ((v - lo) / (hi - lo)) * Hh;
  const pts = readings.map((r, i) => `${(i / (readings.length - 1)) * W},${y(r.temp_c).toFixed(1)}`).join(' ');
  return (
    <svg width={W} height={Hh} viewBox={`0 0 ${W} ${Hh}`} role="img" aria-label={tr("Temperature over 24 hours, between {0} and {1} °C", Math.min(...vals), Math.max(...vals))} style={{ display: 'block' }}>
      <rect x={0} y={y(max)} width={W} height={Math.max(1, y(min) - y(max))} fill="var(--ok-soft, rgba(25,195,163,0.12))" />
      <polyline points={pts} fill="none" stroke="var(--brand, #19c3a3)" strokeWidth={1.5} />
      {readings.map((r, i) => (r.alarm ? <circle key={i} cx={(i / (readings.length - 1)) * W} cy={y(r.temp_c)} r={2.5} fill="var(--danger, #ff6b5e)" /> : null))}
    </svg>
  );
}

// ===================================================================== laboratory grouping
export function GroupingModal({ d, onClose, onDone }: { d: any; onClose: () => void; onDone: () => void }) {
  const [r, setR] = useState({ antiA: false, antiB: false, antiD: true, aCells: true, bCells: true, oCells: false, antibodyScreen: 'NEGATIVE' });
  const [result, setResult] = useState<any>(null);
  const { busy, run } = useAction();
  const box = (k: keyof typeof r, label: string) => (
    <label className="check"><input type="checkbox" checked={!!r[k]} onChange={(e) => setR({ ...r, [k]: e.target.checked })} /> {label}</label>
  );
  return (
    <Modal open onClose={onClose} title={tr("Blood grouping · {0}", d.donation_no)} footer={<><button className="btn" onClick={onClose}>{result ? tr("Close") : tr("Cancel")}</button>{!result && <button className="btn primary" disabled={busy} onClick={async () => { const x = await run(() => api.post(`/blood/bank/donations/${d.id}/grouping`, r)); if (x) { setResult(x); onDone(); } }}>{tr("Record grouping")}</button>}</>}>
      {result ? (
        result.discrepancy ? <div className="alert-box error">{trn("{0}. Units stay on hold until resolved on a fresh sample.", { 0: result.discrepancy })}</div> : (
          <div className="alert-box info">{trn("Group {0} confirmed (forward {1}, reverse {2}).", { 0: <strong>{bloodLabel(result.group)}</strong>, 1: result.forward, 2: result.reverse })}{" "}{result.status === 'RELEASED' ? tr("Infection tests are clear, so the units are now released to stock.") : result.status === 'AWAITING_SCREENING' ? tr("Units are released when the infection tests are entered.") : title(result.status)}</div>
        )
      ) : (
        <div className="grid cols-2">
          <fieldset className="quiz"><legend>{tr("Forward (cells with reagent): agglutination with")}</legend>{box('antiA', tr("Anti-A"))}{box('antiB', tr("Anti-B"))}{box('antiD', tr("Anti-D (Rh)"))}</fieldset>
          <fieldset className="quiz"><legend>{tr("Reverse (plasma with cells): agglutination with")}</legend>{box('aCells', 'A cells')}{box('bCells', 'B cells')}{box('oCells', tr("O cells (anti-H, Bombay)"))}</fieldset>
          <Field label={tr("Antibody screen")}><select className="input" value={r.antibodyScreen} onChange={(e) => setR({ ...r, antibodyScreen: e.target.value })}><option value="NEGATIVE">{tr("Negative")}</option><option value="POSITIVE">{tr("Positive (irregular antibody)")}</option></select></Field>
          <p className="faint small">{trn("Donor record: {0}. A mismatch with a verified group, or a forward and reverse discrepancy, holds the units.", { 0: bloodLabel(d.blood_group) })}</p>
        </div>
      )}
    </Modal>
  );
}

// ===================================================================== issued units of a request (bank and hospital)
export function UnitsModal({ r, onClose }: { r: any; onClose: () => void }) {
  const { can } = useAuth();
  const isBank = can('BLOOD_BANK_OFFICER');
  const q = useAsync(() => api.get<any[]>(`/blood/requests/${r.id}/units`), [r.id]);
  const [give, setGive] = useState<any>(null);
  const [ret, setRet] = useState<any>(null);
  return (
    <Modal open wide onClose={onClose} title={tr("Units for {0} · {1}", r.patient_ref, r.request_no)}>
      {q.loading ? <Loading /> : !q.data?.length ? <Empty>{tr("No units issued yet.")}</Empty> : (
        <table className="table">
          <thead><tr><th>{tr("Unit")}</th><th>{tr("Group")}</th><th>{tr("Crossmatch")}</th><th>{tr("Bedside record")}</th><th /></tr></thead>
          <tbody>{q.data.map((u) => (
            <tr key={u.id}>
              <td className="mono">{u.unit_no}<div className="faint">{trn("{0} · issued {1}", { 0: BLOOD_COMPONENTS[u.component], 1: fmtDateTime(u.issued_at) })}</div></td>
              <td>{bloodLabel(u.blood_group)} {u.irradiated_at && <Badge tone="info">{tr("Irr")}</Badge>} {u.leukoreduced && <Badge tone="info">LR</Badge>}</td>
              <td className="small">{u.crossmatch ? title(u.crossmatch) : '—'}</td>
              <td className="small">{u.transfusion_id ? <>{title(u.outcome)} {fmtDateTime(u.started_at)}{u.reaction_id && <> · <Badge tone="danger">{tr("Reaction")}</Badge></>}</> : u.status === 'ISSUED' ? <span className="faint">{tr("Not yet recorded")}</span> : title(u.status)}</td>
              <td className="right nowrap">
                {!isBank && u.status === 'ISSUED' && !u.transfusion_id && <button className="btn sm primary" onClick={() => setGive(u)}>{tr("Record transfusion")}</button>}
                {isBank && u.status === 'ISSUED' && !u.transfusion_id && <button className="btn sm" onClick={() => setRet(u)}>{tr("Unit returned")}</button>}
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {give && <TransfusionForm unitNo={give.unit_no} patientRef="" onClose={() => setGive(null)} onDone={() => { setGive(null); q.reload(); }} />}
      {ret && <ReturnForm u={ret} onClose={() => setRet(null)} onDone={() => { setRet(null); q.reload(); }} />}
    </Modal>
  );
}

function ReturnForm({ u, onClose, onDone }: { u: any; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ minutesOut: '20', storedCorrectly: true, sealIntact: true });
  const [res, setRes] = useState<any>(null);
  const { busy, run } = useAction();
  return (
    <Modal open onClose={onClose} title={tr("Return of {0}", u.unit_no)} footer={res ? <button className="btn primary" onClick={onDone}>{tr("Done")}</button> : <><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy} onClick={async () => { const r = await run(() => api.post(`/blood/bank/units/${u.id}/return`, { minutesOut: Number(f.minutesOut), storedCorrectly: f.storedCorrectly, sealIntact: f.sealIntact })); if (r) setRes(r); }}>{tr("Check and record")}</button></>}>
      {res ? <div className={`alert-box ${res.restocked ? 'info' : 'warn'}`}>{res.restocked ? tr("Back in stock.") : tr("Discarded.")} {trs(res.reason)}.</div> : (
        <div className="stack">
          <Field label={tr("Minutes out of blood centre storage")}><input className="input" type="number" min={0} value={f.minutesOut} onChange={(e) => setF({ ...f, minutesOut: e.target.value })} /></Field>
          <label className="check"><input type="checkbox" checked={f.storedCorrectly} onChange={(e) => setF({ ...f, storedCorrectly: e.target.checked })} />{" "}{tr("Kept in a validated transport box at the right temperature")}</label>
          <label className="check"><input type="checkbox" checked={f.sealIntact} onChange={(e) => setF({ ...f, sealIntact: e.target.checked })} />{" "}{tr("Seal and ports intact, bag not entered")}</label>
        </div>
      )}
    </Modal>
  );
}

// ===================================================================== bedside transfusion record
export function TransfusionForm({ unitNo, patientRef, onClose, onDone }: { unitNo: string; patientRef: string; onClose: () => void; onDone: () => void }) {
  const v0 = { temp: '36.8', pulse: '80', systolic: '118', diastolic: '76' };
  const [f, setF] = useState({ unitNo, patientRef, checkedBy: '', preHb: '', startedAt: nowLocal(), endedAt: '', volumeMl: '', outcome: 'COMPLETED', pre: v0, post: v0, reaction: false, severity: 'MILD', description: '' });
  const { busy, run } = useAction();
  const vit = (v: typeof v0) => ({ temp: Number(v.temp), pulse: Number(v.pulse), systolic: Number(v.systolic), diastolic: Number(v.diastolic) });
  const vitals = (k: 'pre' | 'post', label: string) => (
    <fieldset className="quiz"><legend>{label}</legend>
      <div className="form-grid">
        {(['temp', 'pulse', 'systolic', 'diastolic'] as const).map((x) => <Field key={x} label={{ temp: 'Temperature °C', pulse: 'Pulse', systolic: 'BP systolic', diastolic: 'BP diastolic' }[x]}><input className="input" type="number" step={x === 'temp' ? '0.1' : '1'} value={f[k][x]} onChange={(e) => setF({ ...f, [k]: { ...f[k], [x]: e.target.value } })} /></Field>)}
      </div>
    </fieldset>
  );
  const save = async () => {
    const r = await run(() => api.post('/blood/transfusions', {
      unitNo: f.unitNo.trim(), patientRef: f.patientRef.trim(), checkedBy: f.checkedBy, preHb: f.preHb ? Number(f.preHb) : undefined, preVitals: vit(f.pre), postVitals: f.endedAt ? vit(f.post) : undefined,
      startedAt: toIso(f.startedAt), endedAt: f.endedAt ? toIso(f.endedAt) : undefined, volumeMl: f.volumeMl ? Number(f.volumeMl) : undefined, outcome: f.outcome,
      reaction: f.reaction || f.outcome === 'STOPPED' ? { severity: f.severity, description: f.description } : undefined,
    }), tr("Transfusion recorded"));
    if (r) onDone();
  };
  return (
    <Modal open wide onClose={onClose} title={tr("Bedside transfusion record")} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || !f.unitNo || !f.patientRef || f.checkedBy.length < 3} onClick={save}>{tr("Save record")}</button></>}>
      <div className="stack">
        <div className="alert-box info">{tr("Two people check the patient's wristband against the unit label and the request at the bedside. The system refuses a unit crossmatched for someone else.")}</div>
        <div className="form-grid">
          <Field label={tr("Unit number (scan the bag)")}><input className="input mono" value={f.unitNo} onChange={(e) => setF({ ...f, unitNo: e.target.value })} /></Field>
          <Field label={tr("Patient reference (from the wristband)")}><input className="input mono" value={f.patientRef} onChange={(e) => setF({ ...f, patientRef: e.target.value })} /></Field>
          <Field label={tr("Checked by (two names)")}><input className="input" value={f.checkedBy} onChange={(e) => setF({ ...f, checkedBy: e.target.value })} /></Field>
          <Field label={tr("Pre-transfusion Hb (g/dL)")}><input className="input" type="number" step="0.1" value={f.preHb} onChange={(e) => setF({ ...f, preHb: e.target.value })} /></Field>
          <Field label={tr("Started")}><input className="input" type="datetime-local" value={f.startedAt} onChange={(e) => setF({ ...f, startedAt: e.target.value })} /></Field>
          <Field label={tr("Ended")}><input className="input" type="datetime-local" value={f.endedAt} onChange={(e) => setF({ ...f, endedAt: e.target.value })} /></Field>
          <Field label={tr("Volume given (ml)")}><input className="input" type="number" value={f.volumeMl} onChange={(e) => setF({ ...f, volumeMl: e.target.value })} /></Field>
          <Field label={tr("Outcome")}><select className="input" value={trs(f.outcome)} onChange={(e) => setF({ ...f, outcome: e.target.value })}><option value="COMPLETED">{tr("Completed")}</option><option value="STOPPED">{tr("Stopped (reaction)")}</option></select></Field>
        </div>
        {vitals('pre', tr("Vital signs before starting"))}
        {f.endedAt && vitals('post', tr("Vital signs at the end"))}
        <label className="check"><input type="checkbox" checked={f.reaction || f.outcome === 'STOPPED'} disabled={f.outcome === 'STOPPED'} onChange={(e) => setF({ ...f, reaction: e.target.checked })} />{" "}{tr("The patient had a reaction")}</label>
        {(f.reaction || f.outcome === 'STOPPED') && (
          <div className="form-grid">
            <Field label={tr("Severity")}><select className="input" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}><option value="MILD">{tr("Mild")}</option><option value="MODERATE">{tr("Moderate")}</option><option value="SEVERE">{tr("Severe")}</option></select></Field>
            <Field label={tr("What happened")}><input className="input" value={trs(f.description)} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function Transfusions() {
  const { can } = useAuth();
  const q = useAsync(() => api.get<any[]>('/blood/transfusions'), []);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Card title={tr("Bedside transfusion records")} pad={false} actions={can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'HOSPITAL_ADMIN') && <button className="btn sm primary" onClick={() => setOpen(true)}>{tr("Record a transfusion")}</button>}>
        {q.loading ? <Loading /> : !q.data?.length ? <Empty>{tr("No transfusions recorded yet.")}</Empty> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>{tr("Patient")}</th><th>{tr("Unit")}</th><th>{tr("Started")}</th><th>{tr("Pre Hb")}</th><th>{tr("Volume")}</th><th>{tr("Outcome")}</th></tr></thead>
            <tbody>{q.data.map((t) => (
              <tr key={t.id}>
                <td className="mono">{t.patient_ref}<div className="faint">{t.request_no}</div></td>
                <td className="mono">{t.unit_no}<div className="faint">{BLOOD_COMPONENTS[t.component]} · {bloodLabel(t.blood_group)}</div></td>
                <td>{fmtDateTime(t.started_at)}<div className="faint">{t.ended_at ? tr("{0} min", Math.round((new Date(t.ended_at).getTime() - new Date(t.started_at).getTime()) / 60000)) : tr("in progress")}</div></td>
                <td>{t.pre_hb ?? '—'}</td><td>{t.volume_ml ? tr("{0} ml", t.volume_ml) : '—'}</td>
                <td><Badge tone={t.outcome === 'STOPPED' ? 'danger' : 'ok'}>{title(t.outcome)}</Badge>{t.reaction_id && <div className="faint">{tr("reaction reported")}</div>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {open && <TransfusionForm unitNo="" patientRef="" onClose={() => setOpen(false)} onDone={() => { setOpen(false); q.reload(); }} />}
    </>
  );
}

// ===================================================================== storage
export function Storage() {
  const { can } = useAuth();
  const isBank = can('BLOOD_BANK_OFFICER');
  const q = useAsync(() => api.get<any>('/blood/bank/storage'), []);
  useLiveRefresh(q.reload);
  const [reading, setReading] = useState<any>(null);
  const [temp, setTemp] = useState('');
  const [resolve, setResolve] = useState<any>(null);
  const [res, setRes] = useState({ decision: 'RELEASE', resolution: '' });
  const { busy, run } = useAction();
  if (q.loading) return <Loading />;
  const d = q.data;
  return (
    <div className="stack" style={{ gap: 16 }}>
      {d.excursions.filter((e: any) => e.status === 'OPEN').map((e: any) => (
        <div key={e.id} className="alert-box error row between">
          <span>{trn("{0} went to {1} °C (allowed {2} to {3} °C) {4}. {5} unit(s) are on hold", { 0: <strong>{e.storage_name}</strong>, 1: e.worst_temp_c, 2: e.min_c, 3: e.max_c, 4: fmtRelative(e.started_at), 5: e.units_held })}{e.ended_at ? tr(" and the equipment is back in range.") : tr(". The equipment is still out of range: move the units.")}</span>
          {isBank && e.ended_at && <button className="btn sm primary" onClick={() => setResolve(e)}>{tr("Decide on held units")}</button>}
        </div>
      ))}
      <div className="grid cols-3">
        {d.storage.map((s: any) => (
          <Card key={s.id} title={s.name} actions={<Badge tone={s.status === 'NORMAL' ? 'ok' : s.status === 'ALARM' ? 'danger' : 'warn'}>{title(s.status)}</Badge>}>
            <div className="row between">
              <div><div className="mono" style={{ fontSize: 28, lineHeight: '36px' }}>{s.last_temp_c ?? '—'} °C</div><div className="faint">{trn("Allowed {0} to {1} °C · {2}", { 0: s.min_c, 1: s.max_c, 2: d.kinds[s.kind].label })}</div></div>
            </div>
            <div style={{ marginTop: 8 }}><Spark readings={s.readings} min={s.min_c} max={s.max_c} /></div>
            <div className="row between" style={{ marginTop: 8 }}>
              <span className="faint small">{s.bank_name && !isBank ? `${s.bank_name} · ` : ''}{s.last_reading_at ? tr("Last reading {0}", fmtRelative(s.last_reading_at)) : tr("No readings")}{s.device_id ? tr(" · probe") : ''}</span>
              {isBank && <button className="btn sm" onClick={() => { setReading(s); setTemp(''); }}>{tr("Manual reading")}</button>}
            </div>
          </Card>
        ))}
      </div>
      <Card title={tr("Excursion history")} pad={false}>
        {!d.excursions.length ? <Empty>{tr("No temperature excursions recorded.")}</Empty> : (
          <table className="table"><tbody>{d.excursions.map((e: any) => (
            <tr key={e.id}><td>{e.storage_name}</td><td>{fmtDateTime(e.started_at)}</td><td>{trn("worst {0} °C", { 0: e.worst_temp_c })}</td><td>{trn("{0} held", { 0: e.units_held })}</td>
              <td>{e.status === 'OPEN' ? <Badge tone="danger">{tr("Open")}</Badge> : <><Badge tone={e.decision === 'RELEASE' ? 'ok' : 'warn'}>{e.decision === 'RELEASE' ? tr("Released") : tr("Discarded")}</Badge><div className="faint small">{e.resolution}</div></>}</td></tr>
          ))}</tbody></table>
        )}
      </Card>
      <Modal open={!!reading} onClose={() => setReading(null)} title={tr("Manual reading · {0}", reading?.name ?? '')} footer={<><button className="btn" onClick={() => setReading(null)}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || temp === ''} onClick={async () => { const r = await run(() => api.post(`/blood/bank/storage/${reading.id}/readings`, { tempC: Number(temp) }), tr("Reading recorded")); if (r) { setReading(null); q.reload(); } }}>{tr("Record")}</button></>}>
        <Field label={tr("Temperature (°C)")} hint={tr("An out of range reading holds every unit stored in this type of equipment and alerts the officers.")}><input className="input" type="number" step="0.1" value={temp} onChange={(e) => setTemp(e.target.value)} /></Field>
      </Modal>
      <Modal open={!!resolve} onClose={() => setResolve(null)} title={tr("Decide on the held units")} footer={<><button className="btn" onClick={() => setResolve(null)}>{tr("Cancel")}</button><button className={`btn ${res.decision === 'DISCARD' ? 'danger' : 'primary'}`} disabled={busy || res.resolution.length < 10} onClick={async () => { const r = await run(() => api.post(`/blood/bank/excursions/${resolve.id}/resolve`, res)); if (r) { setResolve(null); q.reload(); } }}>{res.decision === 'DISCARD' ? tr("Discard units") : tr("Release units")}</button></>}>
        <div className="stack">
          <Field label={tr("Decision")}><select className="input" value={res.decision} onChange={(e) => setRes({ ...res, decision: e.target.value })}><option value="RELEASE">{tr("Release: product temperature stayed within limits")}</option><option value="DISCARD">{tr("Discard: product quality cannot be assured")}</option></select></Field>
          <Field label={tr("Assessment (what happened and why this is safe)")}><textarea className="input" value={res.resolution} onChange={(e) => setRes({ ...res, resolution: e.target.value })} /></Field>
        </div>
      </Modal>
    </div>
  );
}

// ===================================================================== transfers
export function Transfers() {
  const { user, can } = useAuth();
  const isBank = can('BLOOD_BANK_OFFICER');
  const q = useAsync(() => api.get<any[]>('/blood/bank/transfers'), []);
  useLiveRefresh(q.reload);
  const [f, setF] = useState({ bloodGroup: 'O-', component: 'PRBC', units: '2', reason: '', fromBank: '' });
  const centres = useAsync(() => (isBank ? api.get<any[]>(`/blood/bank/centres?group=${encodeURIComponent(f.bloodGroup)}&component=${f.component}`) : Promise.resolve([])), [f.bloodGroup, f.component]);
  const [dispatch, setDispatch] = useState<any>(null);
  const { busy, run } = useAction();
  const me = user?.org_id;
  return (
    <div className="grid cols-2">
      {isBank && (
        <Card title={tr("Ask another blood centre for stock")}>
          <div className="form-grid">
            <Field label={tr("Blood group")}><select className="input" value={f.bloodGroup} onChange={(e) => setF({ ...f, bloodGroup: e.target.value, fromBank: '' })}>{BLOOD_GROUPS_EXT.map((g) => <option key={g} value={g}>{bloodLabel(g)}</option>)}</select></Field>
            <Field label={tr("Component")}><select className="input" value={f.component} onChange={(e) => setF({ ...f, component: e.target.value, fromBank: '' })}>{Object.entries(BLOOD_COMPONENTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label={tr("Units")}><input className="input" type="number" min={1} value={f.units} onChange={(e) => setF({ ...f, units: e.target.value })} /></Field>
            <Field label={tr("From")}><select className="input" value={f.fromBank} onChange={(e) => setF({ ...f, fromBank: e.target.value })}><option value="">{tr("Choose a centre")}</option>{(centres.data ?? []).map((c) => <option key={c.id} value={c.id}>{trn("{0} ({1} available)", { 0: c.name, 1: c.available })}</option>)}</select></Field>
          </div>
          <Field label={tr("Reason")}><input className="input" value={trs(f.reason)} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <button className="btn primary" style={{ marginTop: 8 }} disabled={busy || !f.fromBank || f.reason.length < 5} onClick={async () => { if (await run(() => api.post('/blood/bank/transfers', { ...f, units: Number(f.units) }), tr("Request sent to the other centre"))) { setF({ ...f, reason: '' }); q.reload(); } }}>{tr("Send request")}</button>
        </Card>
      )}
      <Card title={tr("Transfers")} pad={false}>
        {q.loading ? <Loading /> : !q.data?.length ? <Empty>{tr("No transfers.")}</Empty> : (
          <table className="table"><tbody>{q.data.map((t) => {
            const outgoing = t.from_bank === me;
            return (
              <tr key={t.id}>
                <td className="mono">{t.transfer_no}<div className="faint">{fmtDateTime(t.created_at)}</div></td>
                <td>{t.units} × {BLOOD_COMPONENTS[t.component]} {bloodLabel(t.blood_group)}<div className="faint">{t.from_name.replace(/ \(Demo\)$/, '')} → {t.to_name.replace(/ \(Demo\)$/, '')}</div><div className="faint small">{trs(t.reason)}</div></td>
                <td><Badge status={t.status === 'RECEIVED' ? 'ACTIVE' : t.status === 'DISPATCHED' ? 'IN_TRANSIT' : t.status === 'REQUESTED' ? 'PENDING' : 'CANCELLED'}>{title(t.status)}</Badge>{t.notes && <div className="faint small">{t.notes}</div>}</td>
                <td className="right nowrap">
                  {isBank && outgoing && t.status === 'REQUESTED' && <><button className="btn sm primary" onClick={() => setDispatch(t)}>{tr("Dispatch")}</button> <button className="btn sm" disabled={busy} onClick={async () => { const notes = window.prompt(tr("Reason for declining")); if (notes && notes.length >= 3 && (await run(() => api.post(`/blood/bank/transfers/${t.id}/close`, { status: 'REJECTED', notes })))) q.reload(); }}>{tr("Decline")}</button></>}
                  {isBank && !outgoing && t.status === 'DISPATCHED' && <><button className="btn sm primary" disabled={busy} onClick={async () => { if (await run(() => api.post(`/blood/bank/transfers/${t.id}/receive`, { coldChainOk: true }), tr("Units added to your stock"))) q.reload(); }}>{tr("Received, cold chain intact")}</button> <button className="btn sm" disabled={busy} onClick={async () => { if (window.confirm(tr("Discard all units in this transfer because the cold chain was broken?")) && (await run(() => api.post(`/blood/bank/transfers/${t.id}/receive`, { coldChainOk: false }), tr("Units discarded")))) q.reload(); }}>{tr("Cold chain broken")}</button></>}
                  {isBank && !outgoing && t.status === 'REQUESTED' && <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api.post(`/blood/bank/transfers/${t.id}/close`, { status: 'CANCELLED', notes: 'No longer needed' }))) q.reload(); }}>{tr("Cancel")}</button>}
                </td>
              </tr>
            );
          })}</tbody></table>
        )}
      </Card>
      {dispatch && <Dispatch t={dispatch} onClose={() => setDispatch(null)} onDone={() => { setDispatch(null); q.reload(); }} />}
    </div>
  );
}

function Dispatch({ t, onClose, onDone }: { t: any; onClose: () => void; onDone: () => void }) {
  const units = useAsync(() => api.get<any[]>(`/blood/bank/inventory?status=AVAILABLE&group=${encodeURIComponent(t.blood_group)}&component=${t.component}`), [t.id]);
  const [sel, setSel] = useState<string[]>([]);
  const { busy, run } = useAction();
  return (
    <Modal open onClose={onClose} title={tr("Dispatch {0}", t.transfer_no)} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || !sel.length} onClick={async () => { if (await run(() => api.post(`/blood/bank/transfers/${t.id}/dispatch`, { unitIds: sel }), tr("Units dispatched"))) onDone(); }}>{trn("Dispatch {0} unit(s)", { 0: sel.length })}</button></>}>
      {units.loading ? <Loading /> : !units.data?.length ? <div className="alert-box warn">{tr("No matching units in stock. Decline the request.")}</div> : (
        <table className="table"><tbody>{units.data.slice(0, 30).map((u) => (
          <tr key={u.id}><td style={{ width: 32 }}><input type="checkbox" aria-label={tr("Select {0}", u.unit_no)} checked={sel.includes(u.id)} disabled={!sel.includes(u.id) && sel.length >= t.units} onChange={(e) => setSel(e.target.checked ? [...sel, u.id] : sel.filter((x) => x !== u.id))} /></td><td className="mono">{u.unit_no}</td><td>{trn("expires {0}", { 0: fmtDate(u.expires_at) })}</td></tr>
        ))}</tbody></table>
      )}
    </Modal>
  );
}

// ===================================================================== quality control
export function Quality() {
  const { can } = useAuth();
  const isBank = can('BLOOD_BANK_OFFICER');
  const q = useAsync(() => api.get<any>('/blood/bank/qc'), []);
  const [comp, setComp] = useState('PRBC');
  const units = useAsync(() => (isBank ? api.get<any[]>(`/blood/bank/inventory?status=AVAILABLE&component=${comp}`) : Promise.resolve([])), [comp]);
  const [unitId, setUnitId] = useState('');
  const [vals, setVals] = useState<Record<string, string>>({});
  const { busy, run } = useAction();
  if (q.loading) return <Loading />;
  const specs = q.data.specs[comp] as { key: string; label: string; min?: number; max?: number }[];
  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card title={tr("This month: sampling plan (1% of units prepared, at least 4)")} pad={false}>
        <table className="table">
          <thead><tr><th>{tr("Component")}</th><th className="right">{tr("Prepared")}</th><th className="right">{tr("Required")}</th><th className="right">{tr("Tested")}</th><th className="right">{tr("Passed")}</th><th /></tr></thead>
          <tbody>{q.data.summary.map((s: any) => (
            <tr key={s.component}><td>{BLOOD_COMPONENTS[s.component]}</td><td className="right mono">{s.prepared}</td><td className="right mono">{s.required}</td><td className="right mono">{s.done}</td><td className="right mono">{s.passed}</td>
              <td>{s.done >= s.required ? <Badge tone="ok">{tr("On track")}</Badge> : <Badge tone="warn">{trn("{0} more", { 0: s.required - s.done })}</Badge>}</td></tr>
          ))}</tbody>
        </table>
      </Card>
      <div className="grid cols-2">
        {isBank && (
          <Card title={tr("Record a QC test")}>
            <div className="form-grid">
              <Field label={tr("Component")}><select className="input" value={comp} onChange={(e) => { setComp(e.target.value); setUnitId(''); setVals({}); }}>{Object.keys(q.data.specs).map((k) => <option key={k} value={k}>{BLOOD_COMPONENTS[k]}</option>)}</select></Field>
              <Field label={tr("Sample unit (leaves stock)")}><select className="input" value={unitId} onChange={(e) => setUnitId(e.target.value)}><option value="">{tr("Choose a unit")}</option>{(units.data ?? []).slice(0, 40).map((u) => <option key={u.id} value={u.id}>{u.unit_no} · {bloodLabel(u.blood_group)}</option>)}</select></Field>
              {specs.map((s) => <Field key={s.key} label={s.label} hint={tr("Specification: {0}{1}{2}", s.min !== undefined ? `≥ ${s.min}` : '', s.min !== undefined && s.max !== undefined ? ' and ' : '', s.max !== undefined ? `≤ ${s.max}` : '')}><input className="input" type="number" step="0.01" value={vals[s.key] ?? ''} onChange={(e) => setVals({ ...vals, [s.key]: e.target.value })} /></Field>)}
            </div>
            <button className="btn primary" style={{ marginTop: 8 }} disabled={busy || !unitId || specs.some((s) => vals[s.key] === undefined || vals[s.key] === '')} onClick={async () => { const r = await run(() => api.post('/blood/bank/qc', { unitId, results: Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, Number(v)])) })); if (r) { setUnitId(''); setVals({}); q.reload(); units.reload(); } }}>{tr("Save result")}</button>
          </Card>
        )}
        <Card title={tr("Recent results")} pad={false}>
          {!q.data.recent.length ? <Empty>{tr("No QC tests yet.")}</Empty> : (
            <table className="table"><tbody>{q.data.recent.map((r: any) => (
              <tr key={r.id}><td>{BLOOD_COMPONENTS[r.component]}<div className="faint">{r.unit_no ?? tr("sample")} · {fmtDate(r.tested_at)}</div></td>
                <td className="small mono">{Object.entries(r.results).map(([k, v]) => `${k} ${v}`).join(' · ')}</td>
                <td>{r.pass ? <Badge tone="ok">{tr("Pass")}</Badge> : <><Badge tone="danger">{tr("Fail")}</Badge><div className="faint small">{r.failures.join('; ')}</div></>}</td></tr>
            ))}</tbody></table>
          )}
        </Card>
      </div>
    </div>
  );
}

// ===================================================================== lookback
export function Lookback() {
  const { can } = useAuth();
  const isBank = can('BLOOD_BANK_OFFICER');
  const isHospital = can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'HOSPITAL_ADMIN');
  const q = useAsync(() => api.get<any[]>('/blood/lookbacks'), []);
  useLiveRefresh(q.reload);
  const { busy, run } = useAction();
  if (q.loading) return <Loading />;
  if (!q.data?.length) return <Card title={tr("Lookback")}><Empty>{tr("No lookbacks. A lookback opens automatically when a regular donor tests reactive: their earlier units are recalled and hospitals are asked to follow up recipients.")}</Empty></Card>;
  return (
    <div className="stack" style={{ gap: 16 }}>
      {q.data.map((l) => (
        <Card key={l.id} title={<>{l.lookback_no} <Badge tone={l.status === 'OPEN' ? 'warn' : ''}>{title(l.status)}</Badge></>} actions={isBank && l.status === 'OPEN' && <button className="btn sm" disabled={busy} onClick={async () => { const notes = window.prompt(tr("Summary of actions taken (at least 10 characters)")); if (notes && notes.length >= 10 && (await run(() => api.post(`/blood/lookbacks/${l.id}/close`, { notes }), tr("Lookback closed")))) q.reload(); }}>{tr("Close lookback")}</button>}>
          <p className="faint" style={{ marginBottom: 8 }}>{trn("Opened {0} by {1}.", { 0: fmtDateTime(l.created_at), 1: l.bank_name })}{l.markers ? tr(" Marker: {0} (confidential).", l.markers.join(', ').toUpperCase()) : tr(" The donor and the test result are confidential to the blood centre.")}{l.notes ? ` ${l.notes}` : ''}</p>
          <table className="table"><tbody>{l.items.map((i: any) => (
            <tr key={i.unit_id}>
              <td className="mono">{i.unit_no}<div className="faint">{BLOOD_COMPONENTS[i.component]} · {bloodLabel(i.blood_group)}</div></td>
              <td>{i.action === 'RECALLED' ? <Badge tone="warn">{tr("Recalled from stock")}</Badge> : i.action === 'RECIPIENT_FOLLOW_UP' ? <Badge tone="danger">{tr("Recipient follow up")}</Badge> : <Badge>{trn("No action (was {0})", { 0: title(i.prior_status) })}</Badge>}</td>
              <td className="small">{i.action === 'RECIPIENT_FOLLOW_UP' && <>{trn("{0} · patient {1}, transfused {2}", { 0: i.hospital_name, 1: <span className="mono">{i.patient_ref}</span>, 2: fmtDate(i.issued_at) })}</>}{i.outcome && <div className="faint">{trs(i.outcome)}</div>}</td>
              <td className="right">{isHospital && i.action === 'RECIPIENT_FOLLOW_UP' && !i.acknowledged_at && <button className="btn sm primary" disabled={busy} onClick={async () => { const outcome = window.prompt(tr("Follow up done (for example: recipient counselled and tested, result, next test date)")); if (outcome && outcome.length >= 10 && (await run(() => api.post(`/blood/lookbacks/${l.id}/items/${i.unit_id}/acknowledge`, { outcome }), tr("Follow up recorded")))) q.reload(); }}>{tr("Record follow up")}</button>}{i.acknowledged_at && <Badge tone="ok">{tr("Followed up")}</Badge>}</td>
            </tr>
          ))}</tbody></table>
        </Card>
      ))}
    </div>
  );
}

// ===================================================================== regular transfusion programme
export function Programme() {
  const { can } = useAuth();
  const isHospital = can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'HOSPITAL_ADMIN');
  const q = useAsync(() => api.get<any[]>('/blood/programme'), []);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ patientRef: '', condition: 'THALASSAEMIA', bloodGroup: 'B+', intervalDays: '21', unitsPerVisit: '2', nextDueAt: new Date().toISOString().slice(0, 10), irradiated: false });
  const { busy, run } = useAction();
  const today = new Date().toISOString().slice(0, 10);
  const due = (d: string) => Math.round((new Date(String(d).slice(0, 10)).getTime() - new Date(today).getTime()) / 86400_000);
  return (
    <>
      <Card title={tr("Regular transfusion programme")} pad={false} actions={isHospital && <button className="btn sm primary" onClick={() => setOpen(true)}>{tr("Enrol a patient")}</button>}>
        <p className="faint" style={{ padding: '0 16px' }}>{tr("Patients with thalassaemia, sickle cell disease or aplastic anaemia who need blood every few weeks. Blood is free for them under NBTC policy; leukoreduced, phenotype-matched units reduce antibodies over a lifetime of transfusions.")}</p>
        {q.loading ? <Loading /> : !q.data?.length ? <Empty>{tr("No patients enrolled.")}</Empty> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>{tr("Patient")}</th><th>{tr("Condition")}</th><th>{tr("Plan")}</th><th>{tr("Next visit")}</th><th /></tr></thead>
            <tbody>{q.data.map((p) => {
              const n = due(p.next_due_at);
              return (
                <tr key={p.id} style={{ opacity: p.active ? 1 : 0.5 }}>
                  <td className="mono">{p.patient_ref}<div className="faint">{p.hospital_name}</div></td>
                  <td>{title(p.condition)}<div className="faint">{bloodLabel(p.blood_group)}{Object.keys(p.phenotype ?? {}).length ? ` · ${Object.entries(p.phenotype).map(([k, v]) => `${k}${v ? '+' : '−'}`).join(' ')}` : ''}</div></td>
                  <td>{trn("{0} unit(s) every {1} days", { 0: p.units_per_visit, 1: p.interval_days })}<div className="faint">{trn("{0} · target pre-Hb {1}", { 0: p.requirements.map((r: string) => REQ_LABEL[r] ?? r).join(', '), 1: p.target_pre_hb })}</div></td>
                  <td>{fmtDate(p.next_due_at)}<div>{!p.active ? <Badge>{tr("Ended")}</Badge> : n < 0 ? <Badge tone="danger">{trn("Overdue {0} d", { 0: -n })}</Badge> : n <= 3 ? <Badge tone="warn">{n === 0 ? tr("Today") : tr("In {0} d", n)}</Badge> : <span className="faint">{trn("in {0} days", { 0: n })}</span>}</div></td>
                  <td className="right nowrap">{isHospital && p.active && (p.open_requests ? <Badge tone="info">{tr("Request open")}</Badge> : <button className="btn sm" disabled={busy} onClick={async () => { const hb = window.prompt(tr("Pre-transfusion Hb (g/dL), optional")); if (hb === null) return; if (await run(() => api.post(`/blood/programme/${p.id}/request`, hb ? { preHb: Number(hb) } : {}), tr("Request sent to the blood centre"))) q.reload(); }}>{tr("Request blood")}</button>)}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={tr("Enrol in the regular transfusion programme")} footer={<><button className="btn" onClick={() => setOpen(false)}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || f.patientRef.length < 2} onClick={async () => { if (await run(() => api.post('/blood/programme', { patientRef: f.patientRef, condition: f.condition, bloodGroup: f.bloodGroup, intervalDays: Number(f.intervalDays), unitsPerVisit: Number(f.unitsPerVisit), nextDueAt: f.nextDueAt, requirements: f.irradiated ? ['LEUKOREDUCED', 'IRRADIATED'] : ['LEUKOREDUCED'] }), tr("Patient enrolled"))) { setOpen(false); q.reload(); } }}>{tr("Enrol")}</button></>}>
        <div className="form-grid">
          <Field label={tr("Patient reference")}><input className="input" value={f.patientRef} onChange={(e) => setF({ ...f, patientRef: e.target.value })} /></Field>
          <Field label={tr("Condition")}><select className="input" value={f.condition} onChange={(e) => setF({ ...f, condition: e.target.value })}>{['THALASSAEMIA', 'SICKLE_CELL', 'APLASTIC_ANAEMIA', 'HAEMOPHILIA', 'OTHER'].map((c) => <option key={c} value={c}>{title(c)}</option>)}</select></Field>
          <Field label={tr("Blood group")}><select className="input" value={f.bloodGroup} onChange={(e) => setF({ ...f, bloodGroup: e.target.value })}>{BLOOD_GROUPS_EXT.map((g) => <option key={g} value={g}>{bloodLabel(g)}</option>)}</select></Field>
          <Field label={tr("Every (days)")}><input className="input" type="number" min={7} max={90} value={f.intervalDays} onChange={(e) => setF({ ...f, intervalDays: e.target.value })} /></Field>
          <Field label={tr("Units per visit")}><input className="input" type="number" min={1} max={4} value={f.unitsPerVisit} onChange={(e) => setF({ ...f, unitsPerVisit: e.target.value })} /></Field>
          <Field label={tr("Next visit")}><input className="input" type="date" value={f.nextDueAt} onChange={(e) => setF({ ...f, nextDueAt: e.target.value })} /></Field>
        </div>
        <label className="check" style={{ marginTop: 8 }}><input type="checkbox" checked={f.irradiated} onChange={(e) => setF({ ...f, irradiated: e.target.checked })} />{" "}{tr("Also needs irradiated blood (for example before a stem cell transplant)")}</label>
      </Modal>
    </>
  );
}

// ===================================================================== reports, national sync and licences
export function Reports() {
  const { can, stateWide } = useAuth();
  const isBank = can('BLOOD_BANK_OFFICER');
  const [year, setYear] = useState(new Date().getFullYear());
  const rep = useAsync(() => api.get<any>(`/blood/bank/reports/annual?year=${year}`), [year]);
  const sync = useAsync(() => api.get<any[]>('/blood/bank/sync'), []);
  const lic = useAsync(() => (stateWide ? api.get<any[]>('/blood/licences') : Promise.resolve([])), []);
  const { busy, run } = useAction();
  const r = rep.data;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card title={tr("Annual return to the Blood Transfusion Council · {0}", r?.centre ?? '')} actions={
        <div className="row">
          <select className="input" aria-label={tr("Year")} value={year} onChange={(e) => setYear(Number(e.target.value))}>{[0, 1, 2].map((k) => new Date().getFullYear() - k).map((y) => <option key={y}>{y}</option>)}</select>
          <a className="btn sm" href={`/api/blood/bank/reports/annual?year=${year}&format=csv`}>{tr("Download CSV")}</a>
        </div>
      }>
        {rep.loading || !r ? <Loading /> : (
          <div className="stack" style={{ gap: 16 }}>
            <div className="grid cols-4">
              <Kpi label={tr("Donations")} value={r.donations.total} sub={tr("{0} at camps · {1} apheresis", r.donations.at_camps, r.donations.apheresis)} />
              <Kpi label={tr("Voluntary donation")} value={`${r.voluntaryPercent}%`} sub={tr("{0} replacement", r.donations.replacement)} tone={r.voluntaryPercent >= 90 ? 'ok' : 'warn'} />
              <Kpi label={tr("Camps held")} value={r.camps.held ?? 0} />
              <Kpi label={tr("QC pass rate")} value={r.qc.tests ? `${Math.round((r.qc.passed / r.qc.tests) * 100)}%` : '—'} sub={tr("{0} tests", r.qc.tests ?? 0)} />
            </div>
            <div className="grid cols-2">
              <table className="table"><thead><tr><th>{tr("Infection marker")}</th><th className="right">{tr("Reactive")}</th><th className="right">{tr("Rate")}</th></tr></thead>
                <tbody>{['hiv', 'hbv', 'hcv', 'syphilis', 'malaria'].map((t) => <tr key={t}><td>{t.toUpperCase()}</td><td className="right mono">{r.tti[t]}</td><td className="right mono">{r.tti.tested ? `${((r.tti[t] / r.tti.tested) * 100).toFixed(2)}%` : '—'}</td></tr>)}</tbody></table>
              <table className="table"><thead><tr><th>{tr("Component")}</th><th className="right">{tr("Prepared")}</th><th className="right">{tr("Issued")}</th><th className="right">{tr("Expired")}</th><th className="right">{tr("Discarded")}</th></tr></thead>
                <tbody>{r.components.map((c: any) => <tr key={c.component}><td>{BLOOD_COMPONENTS[c.component]}</td><td className="right mono">{c.prepared}</td><td className="right mono">{c.issued}</td><td className="right mono">{c.expired}</td><td className="right mono">{c.discarded}</td></tr>)}</tbody></table>
            </div>
          </div>
        )}
      </Card>
      <div className="grid cols-2">
        <Card title={tr("e-RaktKosh (national blood stock portal)")} actions={isBank && <button className="btn sm primary" disabled={busy} onClick={async () => { if (await run(() => api.post('/blood/bank/sync', {}), tr("Stock published to e-RaktKosh"))) sync.reload(); }}>{tr("Publish stock now")}</button>}>
          <p className="faint" style={{ marginBottom: 8 }}>{tr("Live stock is published every hour automatically. The connection uses a test adapter until NHM / C-DAC issue credentials.")}</p>
          {(sync.data ?? []).slice(0, 6).map((s) => <div key={s.id} className="row between small"><span>{fmtDateTime(s.created_at)}{stateWide ? ` · ${s.bank_name}` : ''}</span><span>{s.ok ? <Badge tone="ok">{tr("Accepted")}</Badge> : <Badge tone="danger">{tr("Failed")}</Badge>} <span className="mono faint">{s.reference ?? s.error}</span></span></div>)}
        </Card>
        {r?.licence && (
          <Card title={tr("Blood centre licence")}>
            <div className="mono" style={{ fontSize: 18 }}>{r.licence.number ?? tr("Not recorded")}</div>
            <p className={r.licence.daysLeft !== null && r.licence.daysLeft < 90 ? 'warn-text' : 'faint'}>{r.licence.validUntil ? tr("Valid until {0} ({1} days).", fmtDate(r.licence.validUntil), r.licence.daysLeft) : ''}{" "}{tr("Collection and issue stop automatically if it lapses. Renewal is recorded by the State authority.")}</p>
          </Card>
        )}
      </div>
      {stateWide && can('SOTTO_OFFICER', 'SYSTEM_ADMIN') && (
        <Card title={tr("Blood centre licences")} pad={false}>
          <table className="table"><thead><tr><th>{tr("Centre")}</th><th>{tr("Licence")}</th><th>{tr("Valid until")}</th><th>{tr("ISBT facility")}</th><th /></tr></thead>
            <tbody>{(lic.data ?? []).map((o) => (
              <tr key={o.id}><td>{o.name}<div className="faint">{o.district}</div></td><td className="mono">{o.drug_licence_no ?? '—'}</td>
                <td>{o.drug_licence_valid_until ? fmtDate(o.drug_licence_valid_until) : '—'} {o.daysLeft !== null && (o.daysLeft <= 0 ? <Badge tone="danger">{tr("Expired")}</Badge> : o.daysLeft < 90 ? <Badge tone="warn">{trn("{0} days", { 0: o.daysLeft })}</Badge> : null)}</td>
                <td className="mono">{o.isbt_fin ?? '—'}</td>
                <td className="right">{can('SOTTO_OFFICER') && <button className="btn sm" disabled={busy} onClick={async () => { const licenceNo = window.prompt(tr("Licence number"), o.drug_licence_no ?? ''); if (!licenceNo) return; const validUntil = window.prompt(tr("Valid until (YYYY-MM-DD)")); if (validUntil && (await run(() => api.post(`/blood/licences/${o.id}`, { licenceNo, validUntil }), tr("Licence updated")))) lic.reload(); }}>{tr("Record renewal")}</button>}</td></tr>
            ))}</tbody></table>
        </Card>
      )}
    </div>
  );
}
