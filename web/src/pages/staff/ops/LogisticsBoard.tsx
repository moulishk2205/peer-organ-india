import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { useLiveRefresh } from '../../../lib/live';
import { fmtDateTime, fmtRelative, organLabel, title } from '../../../lib/format';
import { OrganIcon, ViabilityRing } from '../../../components/brand';
import { Badge, Card, Empty, ErrorBox, Field, Loading, Modal, PageHeader, ViabilityBar, useAction, useAsync } from '../../../components/ui';
import { ArrowRight } from '@phosphor-icons/react';
import { tr, trn } from '../../../lib/i18n';

const MODE_LABEL: Record<string, string> = { ROAD: tr("Road ambulance"), GREEN_CORRIDOR: tr("Green corridor"), AIR: tr("Air ambulance / flight"), RAIL: tr("Rail") };

export default function LogisticsBoard() {
  const { can } = useAuth();
  const board = useAsync(() => api.get<any[]>('/logistics/board'), []);
  useLiveRefresh(board.reload);
  const [plan, setPlan] = useState<any>(null);
  const [edit, setEdit] = useState<any>(null);
  const manage = can('LOGISTICS', 'TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER');

  return (
    <>
      <PageHeader
        eyebrow={tr("Logistics")}
        title={tr("Live transport board")}
        sub={tr("Every organ between acceptance and transplant, with its viability window. Organs whose ETA exceeds the remaining window are flagged.")}
        actions={<><Link className="btn" to="/staff/custody">{tr("Chain of custody")}</Link><button className="btn" onClick={board.reload}>{tr("Refresh")}</button></>}
      />
      {board.loading ? <Loading /> : board.error ? <ErrorBox error={board.error} onRetry={board.reload} /> : board.data!.length === 0 ? (
        <Card><Empty>{tr("No organs in transit right now.")}</Empty></Card>
      ) : (
        <div className="grid cols-2">
          {board.data!.map((o) => {
            const t = o.transport;
            const tempBad = o.last_reading && o.package && (o.last_reading.temp_c < o.package.temp_min_c || o.last_reading.temp_c > o.package.temp_max_c);
            return (
              <section key={o.id} className={`card ${o.atRisk ? 'alert' : 'accent'}`}>
                <div className="card-head">
                  <h3 className="row" style={{ gap: 4 }}><OrganIcon organ={o.organ} size={20} />{organLabel(o.organ)} · <Link to={`/staff/cases/${o.case_id}`} className="mono">{o.case_no}</Link></h3>
                  <Badge status={o.status} />
                </div>
                <div className="card-body stack">
                  <div className="row small"><strong>{o.donor_hospital}</strong><ArrowRight size={16} aria-label={tr("to")} /><strong>{o.recipient_hospital ?? tr("not yet placed")}</strong></div>
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <ViabilityRing hoursLeft={o.viability.hoursLeft} maxHours={o.viability.maxHours} size={58} />
                    <div className="grow"><ViabilityBar hoursLeft={o.viability.hoursLeft} maxHours={o.viability.maxHours} /></div>
                  </div>
                  {o.atRisk && <div className="alert-box error">{tr("ETA exceeds remaining viability. Switch to a faster mode or escalate.")}</div>}
                  {t ? (
                    <div className="kv small" style={{ gridTemplateColumns: 'max-content 1fr' }}>
                      <dt className="muted">{tr("Mode")}</dt><dd>{trn("{0} · {1} km · ETA {2} min", { 0: MODE_LABEL[t.mode] ?? t.mode, 1: t.distance_km, 2: t.eta_minutes })}</dd>
                      <dt className="muted">{tr("Transport")}</dt><dd><Badge status={t.status} /> {t.departed_at && <span className="faint">{trn("departed {0}", { 0: fmtDateTime(t.departed_at) })}</span>}</dd>
                      <dt className="muted">{tr("Green corridor")}</dt><dd><Badge status={t.green_corridor === 'NOT_REQUESTED' ? null : t.green_corridor} tone={t.green_corridor === 'NOT_REQUESTED' ? '' : undefined}>{title(t.green_corridor)}</Badge></dd>
                      <dt className="muted">{tr("Police / vehicle")}</dt><dd>{t.police_unit ?? '—'} · {t.vehicle ?? '—'}</dd>
                    </div>
                  ) : <p className="muted small">{tr("No transport planned yet.")}</p>}
                  <div className="row small">
                    {o.package ? (
                      <>
                        <span>{trn("Package {0}", { 0: <Link className="mono" to={`/staff/custody/${o.package.label_code}`}>{o.package.label_code}</Link> })}</span>
                        <Badge status={o.package.status} />
                        <span className="faint">{trn("holder: {0}", { 0: o.package.holder })}</span>
                      </>
                    ) : <span className="faint">{tr("Not yet sealed / labelled")}</span>}
                  </div>
                  {o.last_reading && (
                    <div className={`small ${tempBad ? 'danger-text' : 'muted'}`}>
                      {trn("Last cold box reading: {0}", { 0: <strong>{o.last_reading.temp_c}°C</strong> })}{" "}{tempBad && tr("(out of range)")} · {fmtRelative(o.last_reading.ts)}
                    </div>
                  )}
                  {manage && (
                    <div className="row">
                      {['ACCEPTED', 'RETRIEVED'].includes(o.status) && <button className="btn sm primary" onClick={() => setPlan(o)}>{t ? tr("Re-plan transport") : tr("Plan transport")}</button>}
                      {t && t.status !== 'ARRIVED' && t.status !== 'CANCELLED' && <button className="btn sm" onClick={() => setEdit(t)}>{tr("Update transport")}</button>}
                      {!o.package && <Link className="btn sm" to="/staff/custody">{tr("Seal & label")}</Link>}
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
      {plan && <PlanModal organ={plan} onClose={() => setPlan(null)} onDone={async () => { setPlan(null); await board.reload(); }} />}
      {edit && <EditModal t={edit} onClose={() => setEdit(null)} onDone={async () => { setEdit(null); await board.reload(); }} />}
    </>
  );
}

function PlanModal({ organ, onClose, onDone }: { organ: any; onClose: () => void; onDone: () => void }) {
  const est = useAsync(() => api.get<any>(`/logistics/estimate/${organ.id}`), [organ.id]);
  const { busy, run } = useAction();
  const [mode, setMode] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [policeUnit, setPoliceUnit] = useState('');
  const [notes, setNotes] = useState('');
  const [warning, setWarning] = useState<string | null>(null);
  const hoursLeft = organ.viability.hoursLeft;
  const submit = async () => {
    const r = await run(() => api.post(`/logistics/organs/${organ.id}/transport`, { mode: mode || undefined, vehicle: vehicle || undefined, policeUnit: policeUnit || undefined, notes: notes || undefined }), tr("Transport planned"));
    if (r) {
      if (r.warning) setWarning(r.warning);
      else onDone();
    }
  };
  return (
    <Modal open onClose={onClose} title={tr("Plan transport — {0}", organLabel(organ.organ))} wide footer={warning ? <button className="btn primary" onClick={onDone}>{tr("Close")}</button> : <><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy} onClick={submit}>{tr("Confirm plan")}</button></>}>
      {warning ? <div className="alert-box error">{warning}</div> : (
        <div className="stack">
          {est.loading ? <Loading /> : est.error ? <ErrorBox error={est.error} /> : (
            <>
              <p className="muted small">{trn("Straight-line distance {0} km.", { 0: est.data.straightKm })}{" "}{hoursLeft !== null && hoursLeft !== undefined ? tr("{0} h of viability remain.", hoursLeft.toFixed(1)) : tr("Viability clock starts at cross clamp.")}</p>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th /><th>{tr("Mode")}</th><th>{tr("Distance")}</th><th>ETA</th><th>{tr("Fits window?")}</th></tr></thead>
                  <tbody>
                    <tr className="clickable" onClick={() => setMode('')}>
                      <td><input type="radio" checked={mode === ''} onChange={() => setMode('')} aria-label={tr("Fastest")} /></td>
                      <td colSpan={4}><strong>{tr("Fastest available")}</strong> ({MODE_LABEL[est.data.best.mode]})</td>
                    </tr>
                    {est.data.options.map((o: any) => {
                      const fits = hoursLeft === null || hoursLeft === undefined || o.etaMinutes / 60 < hoursLeft;
                      return (
                        <tr key={o.mode} className="clickable" onClick={() => setMode(o.mode)}>
                          <td><input type="radio" checked={mode === o.mode} onChange={() => setMode(o.mode)} aria-label={o.mode} /></td>
                          <td>{MODE_LABEL[o.mode]}</td>
                          <td>{trn("{0} km", { 0: o.distanceKm })}</td>
                          <td>{trn("{0} min", { 0: o.etaMinutes })}</td>
                          <td>{fits ? <Badge tone="ok">{tr("Yes")}</Badge> : <Badge tone="danger">{tr("No")}</Badge>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div className="form-grid">
            <Field label={tr("Vehicle / flight")}><input className="input" value={vehicle} onChange={(e) => setVehicle(e.target.value)} placeholder="TN-01-AB-1234" /></Field>
            <Field label={tr("Police unit")}><input className="input" value={policeUnit} onChange={(e) => setPoliceUnit(e.target.value)} /></Field>
          </div>
          <Field label={tr("Notes")}><textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <p className="faint">{tr("Choosing Green corridor notifies the State authority and police liaison immediately.")}</p>
        </div>
      )}
    </Modal>
  );
}

function EditModal({ t, onClose, onDone }: { t: any; onClose: () => void; onDone: () => void }) {
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [f, setF] = useState({ status: t.status, greenCorridor: t.green_corridor === 'NOT_REQUESTED' ? '' : t.green_corridor, policeUnit: t.police_unit ?? '', vehicle: t.vehicle ?? '', etaMinutes: String(t.eta_minutes) });
  const submit = async () => {
    const body: any = {};
    if (f.status !== t.status) body.status = f.status;
    if (f.greenCorridor && f.greenCorridor !== t.green_corridor) body.greenCorridor = f.greenCorridor;
    if (f.policeUnit !== (t.police_unit ?? '')) body.policeUnit = f.policeUnit;
    if (f.vehicle !== (t.vehicle ?? '')) body.vehicle = f.vehicle;
    if (Number(f.etaMinutes) !== t.eta_minutes) body.etaMinutes = Number(f.etaMinutes);
    const r = await run(() => api.patch(`/logistics/transports/${t.id}`, body), tr("Transport updated"));
    if (r) onDone();
  };
  return (
    <Modal open onClose={onClose} title={tr("Update transport")} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy} onClick={submit}>{tr("Save")}</button></>}>
      <div className="form-grid">
        <Field label={tr("Status")}>
          <select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            {['PLANNED', 'DISPATCHED', 'IN_TRANSIT', 'ARRIVED', 'CANCELLED'].map((s) => <option key={s} value={s} disabled={s === 'PLANNED'}>{title(s)}</option>)}
          </select>
        </Field>
        <Field label={tr("Green corridor")} hint={can('LOGISTICS', 'SOTTO_OFFICER') ? undefined : tr("Confirmation is recorded by logistics / police liaison")}>
          <select className="input" value={f.greenCorridor} onChange={(e) => setF({ ...f, greenCorridor: e.target.value })}>
            <option value="">{tr("Not requested")}</option>
            <option value="REQUESTED">{tr("Requested")}</option>
            <option value="CONFIRMED" disabled={!can('LOGISTICS', 'SOTTO_OFFICER')}>{tr("Confirmed")}</option>
            <option value="DENIED" disabled={!can('LOGISTICS', 'SOTTO_OFFICER')}>{tr("Denied")}</option>
          </select>
        </Field>
        <Field label={tr("Police unit")}><input className="input" value={f.policeUnit} onChange={(e) => setF({ ...f, policeUnit: e.target.value })} /></Field>
        <Field label={tr("Vehicle")}><input className="input" value={f.vehicle} onChange={(e) => setF({ ...f, vehicle: e.target.value })} /></Field>
        <Field label={tr("Revised ETA (min)")}><input className="input" type="number" min={1} value={f.etaMinutes} onChange={(e) => setF({ ...f, etaMinutes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}
