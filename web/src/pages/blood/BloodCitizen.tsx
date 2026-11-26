import { useState } from 'react';
import { Drop, Siren, CalendarPlus } from '@phosphor-icons/react';
import { api } from '../../lib/api';
import { BLOOD_GROUPS_EXT, bloodLabel, fmtDate, fmtDateTime, title } from '../../lib/format';
import { Badge, Field, Loading, useAction, useAsync } from '../../components/ui';
import './blood.css';
import { tr, trn, trs } from '../../lib/i18n';

/** Blood donation tab of the citizen dashboard. */
export function BloodTab() {
  const me = useAsync(() => api.get<any>('/blood/me'), []);
  if (me.loading) return <Loading />;
  if (!me.data?.registered) return <Register onDone={me.reload} />;
  return <Donor data={me.data} reload={me.reload} />;
}

function Register({ onDone }: { onDone: () => void }) {
  const rules = useAsync(() => api.get<any>('/blood/public/rules'), []);
  const [f, setF] = useState({ bloodGroup: 'B+', weightKg: '', district: '', availableForEmergency: true, stemCellRegistry: false, consent: false });
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<any>(null);
  const { busy, run } = useAction();
  const save = async () => {
    const r = await run(() => api.post('/blood/me', { ...f, weightKg: Number(f.weightKg), answers }), tr("You are registered as a blood donor"));
    if (r) {
      setResult(r.eligibility);
      onDone();
    }
  };
  return (
    <div className="pcard stack">
      <div className="row" style={{ gap: 8 }}><Drop size={24} weight="fill" className="blood-drop" aria-hidden /><h3 style={{ margin: 0 }}>{tr("Become a blood donor")}</h3></div>
      <p className="faint">{tr("One donation can help up to three patients. Your details are shared only with licensed blood centres, and only you can see your test results.")}</p>
      <div className="form-grid">
        <Field label={tr("Blood group (confirmed at your first donation)")}>
          <select className="input" value={f.bloodGroup} onChange={(e) => setF({ ...f, bloodGroup: e.target.value })}>{BLOOD_GROUPS_EXT.map((g) => <option key={g} value={g}>{bloodLabel(g)}</option>)}</select>
        </Field>
        <Field label={tr("Weight (kg)")}><input className="input" type="number" min={30} max={250} value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} /></Field>
        <Field label={tr("District")}><input className="input" value={f.district} onChange={(e) => setF({ ...f, district: e.target.value })} /></Field>
      </div>
      <fieldset className="quiz">
        <legend>{tr("Health questions (answer honestly; it protects patients and you)")}</legend>
        {Object.entries(rules.data?.questions ?? {}).map(([k, v]: [string, any]) => (
          <label key={k} className="check"><input type="checkbox" checked={!!answers[k]} onChange={(e) => setAnswers({ ...answers, [k]: e.target.checked })} /> {v.q}</label>
        ))}
      </fieldset>
      <label className="check"><input type="checkbox" checked={f.availableForEmergency} onChange={(e) => setF({ ...f, availableForEmergency: e.target.checked })} />{" "}{tr("Alert me when my blood group is urgently needed nearby")}</label>
      <label className="check"><input type="checkbox" checked={f.stemCellRegistry} onChange={(e) => setF({ ...f, stemCellRegistry: e.target.checked })} />{" "}{tr("Also add me to the stem cell (bone marrow) donor registry")}</label>
      <label className="check"><input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} />{" "}{tr("I consent to licensed blood centres contacting me about donation (DPDP Act 2023).")}</label>
      <button className="btn primary" disabled={busy || !f.consent || !f.weightKg || f.district.length < 2} onClick={save}>{tr("Register as a donor")}</button>
      {result && !result.eligible && <div className="alert-box warn">{result.permanent ? tr("Based on your answers you should not donate blood. Thank you for wanting to help.") : tr("You can donate from {0}.", result.nextEligibleDate)}</div>}
    </div>
  );
}

function Donor({ data, reload }: { data: any; reload: () => void }) {
  const d = data.donor;
  const e = data.eligibility;
  const camps = useAsync(() => api.get<any[]>('/blood/public/camps'), []);
  const { busy, run } = useAction();
  const upcoming = data.appointments.filter((a: any) => a.status === 'BOOKED' && new Date(a.slot_at) > new Date());
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="donor-blood-card">
        <div>
          <div className="caption-4 muted">{tr("Blood group")}{d.groupVerified ? tr(" · verified") : ''}</div>
          <div className="big">{bloodLabel(d.bloodGroup)}</div>
          <div className="mono faint">{d.donorNo}</div>
        </div>
        <div className="grow">
          <div className="title-3" style={{ color: '#f2f7f5' }}>{e.eligible ? tr("You can donate today") : e.permanent ? tr("Thank you. You are not able to donate blood.") : tr("You can donate again from {0}", fmtDate(e.nextEligibleDate))}</div>
          <div className="faint">{data.impact.donations} {data.impact.donations === 1 ? tr("donation") : tr("donations")} · {data.impact.unitsUsed} {data.impact.unitsUsed === 1 ? tr("unit") : tr("units")}{" "}{tr("given to patients")}{d.stemCellRegistry ? tr(" · on the stem cell registry") : ''}</div>
          {!e.eligible && !e.permanent && <div className="faint">{e.reasons.map((r: string) => trs(r)).join(' · ')}</div>}
        </div>
      </div>

      {data.appeals.length > 0 && (
        <div className="pcard stack">
          <div className="row" style={{ gap: 8 }}><Siren size={20} weight="fill" className="blood-drop" aria-hidden /><h3 style={{ margin: 0 }}>{tr("Urgent appeals you can answer")}</h3></div>
          {data.appeals.map((a: any) => (
            <div key={a.id} className="feed-item URGENT">
              <h4>{trn("{0} needed in {1} · {2} unit(s)", { 0: bloodLabel(a.blood_group), 1: a.district, 2: a.units_needed })}</h4>
              <p>{a.message}</p>
              <p className="faint">{a.bank_name} · {a.bank_phone}</p>
              <div className="row" style={{ marginTop: 8 }}>
                {a.my_response ? <Badge tone={a.my_response === 'COMING' ? 'ok' : ''}>{a.my_response === 'COMING' ? tr("You said you are coming") : tr("You are unavailable")}</Badge> : (
                  <>
                    <button className="btn sm primary" disabled={busy || !e.eligible} onClick={async () => { if (await run(() => api.post(`/blood/appeals/${a.id}/respond`, { response: 'COMING' }), tr("Thank you. The blood centre has been told."))) reload(); }}>{tr("I can come")}</button>
                    <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api.post(`/blood/appeals/${a.id}/respond`, { response: 'UNAVAILABLE' }))) reload(); }}>{tr("Not this time")}</button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="pcard stack">
        <div className="row" style={{ gap: 8 }}><CalendarPlus size={20} aria-hidden /><h3 style={{ margin: 0 }}>{tr("Appointments")}</h3></div>
        {upcoming.map((a: any) => (
          <div key={a.id} className="row between">
            <span>{fmtDateTime(a.slot_at)} · {a.camp_title ?? a.bank_name}{a.venue ? `, ${a.venue}` : ''}</span>
            <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api.post(`/blood/appointments/${a.id}/cancel`, {}), tr("Appointment cancelled"))) reload(); }}>{tr("Cancel")}</button>
          </div>
        ))}
        {upcoming.length === 0 && (
          <>
            <p className="faint">{e.eligible ? tr("Book a slot at an upcoming camp:") : tr("You can book once you are eligible again.")}</p>
            {e.eligible && (camps.data ?? []).slice(0, 5).map((c) => (
              <div key={c.id} className="row between">
                <span>{fmtDateTime(c.starts_at)} · {c.title}, {c.venue} ({c.district})</span>
                <button className="btn sm primary" disabled={busy || c.booked >= c.capacity} onClick={async () => { if (await run(() => api.post('/blood/appointments', { campId: c.id }), tr("Slot booked. See you there."))) reload(); }}>{tr("Book")}</button>
              </div>
            ))}
          </>
        )}
      </div>

      <div className="pcard stack">
        <h3 style={{ margin: 0 }}>{tr("Donation history")}</h3>
        {data.donations.length === 0 ? <p className="faint">{tr("Your donations will appear here with a certificate for each one.")}</p> : (
          <table className="table">
            <thead><tr><th>{tr("Date")}</th><th>{tr("Type")}</th><th>{tr("Centre")}</th><th>{tr("Status")}</th><th /></tr></thead>
            <tbody>
              {data.donations.map((x: any) => (
                <tr key={x.id}>
                  <td>{fmtDate(x.collected_at)}</td>
                  <td>{trn("{0} · {1} ml", { 0: title(x.type), 1: x.volume_ml })}</td>
                  <td>{x.bank_name}</td>
                  <td>{x.status === 'RELEASED' ? (x.units_used > 0 ? tr("Helped {0} patient(s)", x.units_used) : tr("Ready for patients")) : x.status === 'QUARANTINE' ? tr("Being tested") : tr("Not used")}</td>
                  <td className="right"><a className="btn sm" href={`/api/blood/donations/${x.id}/certificate.pdf`}>{tr("Certificate")}</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
