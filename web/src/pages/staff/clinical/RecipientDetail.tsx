import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { fmtDate, fmtDateTime, parseHla, title } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, KV, Loading, Modal, PageHeader, useAction, useAsync } from '../../../components/ui';
import { Documents } from '../../../components/Documents';
import { CareSummary, fmtHla, HlaFields, hlaToText, num } from './shared';
import { tr, trn } from '../../../lib/i18n';

export default function RecipientDetail() {
  const { id = '' } = useParams();
  const { can, user } = useAuth();
  const q = useAsync(() => api.get<any>(`/recipients/${id}`), [id]);
  const { busy, run } = useAction();
  const [statusOpen, setStatusOpen] = useState(false);
  const [newStatus, setNewStatus] = useState('ON_HOLD');
  const [reason, setReason] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [outcomeOpen, setOutcomeOpen] = useState(false);
  const [oc, setOc] = useState({ followupDay: '30', graftFunctioning: true, patientAlive: true, creatinine: '', notes: '' });

  if (q.loading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} onRetry={q.reload} />;
  const r = q.data!;
  const own = r.hospital_id === user?.org_id;
  const canWrite = own && can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON');
  const u = r.urgency ?? {};
  const cl = r.clinical ?? {};
  const cs = r.consents ?? {};

  const changeStatus = async () => {
    const res = await run(() => api.post(`/recipients/${id}/status`, { status: newStatus, reason }), tr("Status updated"));
    if (res) {
      setStatusOpen(false);
      setReason('');
      q.reload();
    }
  };
  const recordOutcome = async () => {
    const lastOrgan = undefined;
    const res = await run(
      () => api.post('/logistics/outcomes', { recipientId: id, caseOrganId: lastOrgan, followupDay: Number(oc.followupDay), graftFunctioning: oc.graftFunctioning, patientAlive: oc.patientAlive, creatinine: num(oc.creatinine), notes: oc.notes || undefined }),
      tr("Follow up recorded"),
    );
    if (res) {
      setOutcomeOpen(false);
      q.reload();
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={tr("{0} waiting list · {1}", title(r.organ), r.hospital_name)}
        title={<span className="row">{r.name} <span className="mono muted" style={{ fontSize: 16 }}>{r.registry_id}</span> <Badge status={r.status} /></span>}
        sub={<>{trn("{0}y {1} · {2} · waiting {3} y · listed {4}", { 0: r.age, 1: r.sex, 2: <strong>{r.blood_group}</strong>, 3: r.waitingYears, 4: fmtDate(r.listing_date) })}{r.status_reason ? ` · ${r.status_reason}` : ''}</>}
        actions={
          canWrite && (
            <>
              <button className="btn" onClick={() => setEditOpen(true)}>{tr("Update clinical data")}</button>
              {r.status !== 'TRANSPLANTED' && <button className="btn" onClick={() => { setNewStatus(r.status === 'ACTIVE' ? 'ON_HOLD' : 'ACTIVE'); setStatusOpen(true); }}>{tr("Change status")}</button>}
              {['TRANSPLANTED'].includes(r.status) && can('TRANSPLANT_SURGEON', 'TRANSPLANT_COORDINATOR') && <button className="btn primary" onClick={() => setOutcomeOpen(true)}>{tr("Record follow up")}</button>}
            </>
          )
        }
      />
      <div className="grid cols-2">
        <Card title={tr("Clinical")}>
          <KV
            items={[
              [tr("Organ"), title(r.organ)],
              [tr("Blood group"), <strong>{r.blood_group}</strong>],
              [tr("Date of birth"), fmtDate(r.dob)],
              [tr("Height / weight"), `${r.height_cm ?? '—'} cm / ${r.weight_kg ?? '—'} kg`],
              ['HLA (A · B · DR)', <span className="mono">{fmtHla(r.hla)}</span>],
              [tr("Unacceptable antigens"), (r.unacceptable_antigens ?? []).length ? <span className="mono">{r.unacceptable_antigens.join(', ')}</span> : tr("None")],
              ['cPRA', `${r.cpra}%`],
              [tr("Dialysis since"), r.dialysis_start ? fmtDate(r.dialysis_start) : '—'],
              [tr("Urgency"), u.status === 'SUPER_URGENT' ? <Badge tone="danger">{tr("Super urgent")}</Badge> : [u.meld ? `MELD ${u.meld}` : null, u.status ? tr("Status {0}", u.status) : null].filter(Boolean).join(' · ') || tr("Standard")],
              [tr("Diabetes"), cl.diabetes ? tr("Yes") : tr("No")],
              [tr("Previous transplants"), cl.prevTransplants ?? 0],
              [tr("Prior living donor"), cl.priorLivingDonor ? tr("Yes (priority points)") : tr("No")],
              [tr("Notes"), cl.notes ?? '—'],
            ]}
          />
        </Card>
        <div className="stack">
          <Card title={tr("Contact & consents")}>
            <KV
              items={[
                [tr("Mobile"), r.phone ?? '—'],
                ['ABHA', r.abha_id ? <span className="mono">{r.abha_id}</span> : '—'],
                [tr("District"), r.district ?? '—'],
                [tr("Nationality"), r.nationality],
                [tr("HCV+ donor organs"), cs.hcvPositiveDonor ? tr("Accepts") : tr("Does not accept")],
                [tr("HBsAg+ donor organs"), cs.hbvPositiveDonor ? tr("Accepts") : tr("Does not accept")],
                [tr("Registry data sharing"), cs.dataSharing ? tr("Consented") : tr("Not recorded")],
                [tr("Patient portal"), r.linked_user_id ? tr("Linked") : tr("Not yet linked")],
              ]}
            />
          </Card>
          <Card title={tr("Faith & care preferences")}>
            <CareSummary care={r.care_preferences} />
            <p className="faint" style={{ marginTop: 4 }}>{tr("Not used in allocation.")}</p>
          </Card>
        </div>

        <Card title={tr("Offer history")} pad={false}>
          {r.offers.length === 0 ? <Empty>{tr("No offers yet.")}</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{tr("Organ")}</th><th>{tr("Donor case")}</th><th>{tr("Status")}</th><th>{tr("Sent")}</th><th>{tr("Decline reason")}</th></tr></thead>
                <tbody>
                  {r.offers.map((o: any) => (
                    <tr key={o.id}>
                      <td><Link to={`/staff/offers/${o.id}`}>{title(o.organ)}</Link></td>
                      <td className="mono">{o.case_no}</td>
                      <td><Badge status={o.status} /></td>
                      <td className="small">{fmtDateTime(o.sent_at)}</td>
                      <td className="small">{o.decline_code ? title(o.decline_code) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card title={tr("Post-transplant follow up")} pad={false}>
          {r.outcomes.length === 0 ? <Empty>{tr("No follow up recorded.")}</Empty> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{tr("Day")}</th><th>{tr("Graft")}</th><th>{tr("Patient")}</th><th className="right">{tr("Creatinine")}</th><th>{tr("Notes")}</th></tr></thead>
                <tbody>
                  {r.outcomes.map((o: any) => (
                    <tr key={o.id}>
                      <td className="mono">{o.followup_day}</td>
                      <td><Badge tone={o.graft_functioning ? 'ok' : 'danger'}>{o.graft_functioning ? tr("Functioning") : tr("Failed")}</Badge></td>
                      <td><Badge tone={o.patient_alive ? 'ok' : 'danger'}>{o.patient_alive ? tr("Alive") : tr("Deceased")}</Badge></td>
                      <td className="right mono">{o.creatinine ?? '—'}</td>
                      <td className="small">{o.notes ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
      <div style={{ height: 16 }} />
      <div className="grid cols-2">
        <Documents entityType="recipient" entityId={id} title={tr("Patient documents")} />
        <Card title={tr("History")}>
          {r.history.length === 0 ? <Empty>{tr("No history.")}</Empty> : (
            <ul className="timeline">
              {r.history.map((h: any, i: number) => (
                <li key={i}>
                  <div className="row between small"><strong>{title(h.action.replace(/\./g, ' · '))}</strong><span className="faint">{fmtDateTime(h.ts)}</span></div>
                  {h.data && Object.keys(h.data).length > 0 && <div className="faint mono" style={{ wordBreak: 'break-word' }}>{JSON.stringify(h.data).slice(0, 180)}</div>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Modal open={statusOpen} onClose={() => setStatusOpen(false)} title={tr("Change waiting list status")} footer={<><button className="btn" onClick={() => setStatusOpen(false)}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || reason.trim().length < 3} onClick={changeStatus}>{tr("Update")}</button></>}>
        <div className="stack">
          <Field label={tr("New status")}>
            <select className="input" value={newStatus} onChange={(e) => setNewStatus(e.target.value)}>
              {['ACTIVE', 'ON_HOLD', 'REMOVED', 'DECEASED'].map((s) => <option key={s} value={s}>{title(s)}</option>)}
            </select>
          </Field>
          <Field label={tr("Reason")} hint={tr("Recorded in the audit log and shown to the patient for On hold.")}><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          {newStatus === 'ON_HOLD' && <p className="faint">{tr("Patients on hold do not receive offers but keep their accrued waiting time.")}</p>}
        </div>
      </Modal>

      {editOpen && <EditClinical r={r} onClose={() => setEditOpen(false)} onSaved={() => { setEditOpen(false); q.reload(); }} />}

      <Modal open={outcomeOpen} onClose={() => setOutcomeOpen(false)} title={tr("Record after transplant follow up")} footer={<><button className="btn" onClick={() => setOutcomeOpen(false)}>{tr("Cancel")}</button><button className="btn primary" disabled={busy} onClick={recordOutcome}>{tr("Save")}</button></>}>
        <div className="stack">
          <div className="form-grid">
            <Field label={tr("Follow up day")}>
              <select className="input" value={oc.followupDay} onChange={(e) => setOc({ ...oc, followupDay: e.target.value })}>
                {[7, 30, 90, 180, 365, 730, 1825].map((d) => <option key={d} value={d}>{trn("Day {0}", { 0: d })}</option>)}
              </select>
            </Field>
            <Field label={tr("Creatinine (mg/dL)")}><input className="input" type="number" step="0.01" value={oc.creatinine} onChange={(e) => setOc({ ...oc, creatinine: e.target.value })} /></Field>
          </div>
          <label className="check"><input type="checkbox" checked={oc.graftFunctioning} onChange={(e) => setOc({ ...oc, graftFunctioning: e.target.checked })} />{" "}{tr("Graft functioning")}</label>
          <label className="check"><input type="checkbox" checked={oc.patientAlive} onChange={(e) => setOc({ ...oc, patientAlive: e.target.checked })} />{" "}{tr("Patient alive")}</label>
          <Field label={tr("Notes")}><textarea className="input" value={oc.notes} onChange={(e) => setOc({ ...oc, notes: e.target.value })} /></Field>
          <p className="faint">{tr("Outcomes feed registry analytics and future retraining of the AI model.")}</p>
        </div>
      </Modal>
    </>
  );
}

function EditClinical({ r, onClose, onSaved }: { r: any; onClose: () => void; onSaved: () => void }) {
  const { busy, run } = useAction();
  const u = r.urgency ?? {};
  const [hla, setHla] = useState(hlaToText(r.hla));
  const [f, setF] = useState({
    phone: r.phone ?? '', abhaId: r.abha_id ?? '', weightKg: r.weight_kg?.toString() ?? '', heightCm: r.height_cm?.toString() ?? '', cpra: String(r.cpra ?? 0),
    unacceptable: (r.unacceptable_antigens ?? []).join(', '), meld: u.meld?.toString() ?? '', status: u.status ?? '',
    hcvPositiveDonor: !!r.consents?.hcvPositiveDonor, hbvPositiveDonor: !!r.consents?.hbvPositiveDonor, diabetes: !!r.clinical?.diabetes,
  });
  const save = async () => {
    const urgency: any = {};
    if (f.meld) urgency.meld = Number(f.meld);
    if (f.status) urgency.status = f.status;
    const body: any = {
      phone: f.phone || null, abhaId: f.abhaId || null, weightKg: num(f.weightKg) ?? null, heightCm: num(f.heightCm) ?? null, cpra: Number(f.cpra || 0),
      unacceptableAntigens: parseHla(f.unacceptable), hla: { A: parseHla(hla.A), B: parseHla(hla.B), DR: parseHla(hla.DR) }, urgency,
      consents: { ...(r.consents ?? {}), hcvPositiveDonor: f.hcvPositiveDonor, hbvPositiveDonor: f.hbvPositiveDonor },
      clinical: { ...(r.clinical ?? {}), diabetes: f.diabetes },
    };
    const res = await run(() => api.patch(`/recipients/${r.id}`, body), tr("Patient record updated"));
    if (res) onSaved();
  };
  return (
    <Modal open onClose={onClose} title={tr("Update clinical data")} wide footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy} onClick={save}>{tr("Save")}</button></>}>
      <div className="stack">
        <div className="form-grid">
          <Field label={tr("Mobile")}><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="ABHA"><input className="input mono" value={f.abhaId} onChange={(e) => setF({ ...f, abhaId: e.target.value })} /></Field>
          <Field label={tr("Height (cm)")}><input className="input" type="number" value={f.heightCm} onChange={(e) => setF({ ...f, heightCm: e.target.value })} /></Field>
          <Field label={tr("Weight (kg)")}><input className="input" type="number" value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} /></Field>
          <Field label={tr("cPRA (%)")}><input className="input" type="number" min={0} max={100} value={f.cpra} onChange={(e) => setF({ ...f, cpra: e.target.value })} /></Field>
          {r.organ === 'LIVER' && <Field label="MELD"><input className="input" type="number" min={6} max={40} value={f.meld} onChange={(e) => setF({ ...f, meld: e.target.value })} /></Field>}
          {r.organ !== 'KIDNEY' && r.organ !== 'PANCREAS' && (
            <Field label={tr("Urgency status")}>
              <select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
                <option value="">{tr("Standard")}</option>
                {(r.organ === 'LIVER' ? ['SUPER_URGENT'] : r.organ === 'CORNEA' ? ['EMERGENCY'] : ['1', '2', '3']).map((s) => <option key={s} value={s}>{title(s)}</option>)}
              </select>
            </Field>
          )}
        </div>
        {r.organ !== 'CORNEA' && (
          <>
            <HlaFields value={hla} onChange={setHla} />
            <Field label={tr("Unacceptable antigens")} hint={tr("Update after each antibody screen")}><input className="input mono" value={f.unacceptable} onChange={(e) => setF({ ...f, unacceptable: e.target.value })} /></Field>
          </>
        )}
        <div className="row">
          <label className="check"><input type="checkbox" checked={f.diabetes} onChange={(e) => setF({ ...f, diabetes: e.target.checked })} />{" "}{tr("Diabetes")}</label>
          <label className="check"><input type="checkbox" checked={f.hcvPositiveDonor} onChange={(e) => setF({ ...f, hcvPositiveDonor: e.target.checked })} />{" "}{tr("Accepts HCV+ donor organs")}</label>
          <label className="check"><input type="checkbox" checked={f.hbvPositiveDonor} onChange={(e) => setF({ ...f, hbvPositiveDonor: e.target.checked })} />{" "}{tr("Accepts HBsAg+ donor organs")}</label>
        </div>
      </div>
    </Modal>
  );
}
