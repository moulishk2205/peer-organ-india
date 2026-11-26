import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { ORGANS, parseHla, title } from '../../../lib/format';
import { Card, Field, PageHeader, useAction } from '../../../components/ui';
import { BloodSelect, CarePrefsFields, cleanCare, HlaFields, num, type CarePrefs } from './shared';
import { tr } from '../../../lib/i18n';

const today = () => new Date().toISOString().slice(0, 10);

export default function RecipientForm() {
  const nav = useNavigate();
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [f, setF] = useState({
    organ: 'KIDNEY', name: '', sex: 'M', dob: '', phone: '', abhaId: '', district: '', nationality: 'IN', bloodGroup: 'O+',
    unacceptable: '', cpra: '0', heightCm: '', weightKg: '', listingDate: today(), dialysisStart: '',
    meldMode: 'score' as 'score' | 'labs', meld: '', bilirubin: '', inr: '', creatinine: '', sodium: '', urgencyStatus: '',
    diabetes: false, prevTransplants: '0', priorLivingDonor: false, notes: '', hcvPositiveDonor: false, hbvPositiveDonor: false, dataSharing: true,
  });
  const [hla, setHla] = useState({ A: '', B: '', DR: '' });
  const [care, setCare] = useState<CarePrefs>({});
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });

  if (!can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON')) return <div className="alert-box error">{tr("Only transplant coordinators and surgeons can list patients.")}</div>;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const urgency: any = {};
    if (f.organ === 'LIVER') {
      if (f.urgencyStatus === 'SUPER_URGENT') urgency.status = 'SUPER_URGENT';
      if (f.meldMode === 'score' && f.meld) urgency.meld = Number(f.meld);
      if (f.meldMode === 'labs' && f.bilirubin && f.inr && f.creatinine && f.sodium) urgency.labs = { bilirubin: Number(f.bilirubin), inr: Number(f.inr), creatinine: Number(f.creatinine), sodium: Number(f.sodium) };
    } else if (f.urgencyStatus) urgency.status = f.urgencyStatus;
    const body = {
      organ: f.organ, name: f.name.trim(), sex: f.sex, dob: f.dob,
      phone: f.phone || null, abhaId: f.abhaId || null, district: f.district || null, nationality: f.nationality.toUpperCase(),
      bloodGroup: f.bloodGroup,
      hla: { A: parseHla(hla.A), B: parseHla(hla.B), DR: parseHla(hla.DR) },
      unacceptableAntigens: parseHla(f.unacceptable),
      cpra: Number(f.cpra || 0),
      heightCm: num(f.heightCm) ?? null, weightKg: num(f.weightKg) ?? null,
      listingDate: f.listingDate || undefined,
      dialysisStart: ['KIDNEY', 'PANCREAS'].includes(f.organ) && f.dialysisStart ? f.dialysisStart : null,
      urgency,
      clinical: { diabetes: f.diabetes, prevTransplants: Number(f.prevTransplants || 0), priorLivingDonor: f.priorLivingDonor, notes: f.notes || undefined },
      consents: { hcvPositiveDonor: f.hcvPositiveDonor, hbvPositiveDonor: f.hbvPositiveDonor, dataSharing: f.dataSharing },
      carePreferences: cleanCare(care),
    };
    const r = await run(() => api.post<{ id: string; registry_id: string }>('/recipients', body), tr("Patient listed on the state waiting list"));
    if (r) nav(`/staff/recipients/${r.id}`);
  };

  const statusOptions: [string, string][] =
    f.organ === 'HEART' || f.organ === 'LUNGS' ? [['1', tr("Status 1 (most urgent)")], ['2', tr("Status 2")], ['3', tr("Status 3")]]
    : f.organ === 'INTESTINE' ? [['1', tr("Status 1")], ['2', tr("Status 2")]]
    : f.organ === 'CORNEA' ? [['EMERGENCY', tr("Emergency (perforation)")]]
    : [];

  return (
    <>
      <PageHeader eyebrow={tr("Waiting list")} title={tr("List a patient")} sub={tr("Registers the patient on the statewide waiting list under your hospital. The patient can follow their status (never donor details) using this mobile / ABHA number.")} />
      <form onSubmit={submit} className="stack" style={{ '--gap': '16px' } as React.CSSProperties}>
        <Card title={tr("Patient")}>
          <div className="form-grid">
            <Field label={tr("Organ needed")}>
              <select className="input" value={f.organ} onChange={(e) => set('organ', e.target.value)}>{ORGANS.map((o) => <option key={o} value={o}>{title(o)}</option>)}</select>
            </Field>
            <Field label={tr("Full name")}><input className="input" required minLength={2} value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
            <Field label={tr("Sex")}><select className="input" value={f.sex} onChange={(e) => set('sex', e.target.value)}><option value="M">{tr("Male")}</option><option value="F">{tr("Female")}</option><option value="O">{tr("Other")}</option></select></Field>
            <Field label={tr("Date of birth")}><input className="input" type="date" required value={f.dob} onChange={(e) => set('dob', e.target.value)} /></Field>
            <Field label={tr("Mobile")} hint={tr("Links the patient portal")}><input className="input" pattern="[6-9][0-9]{9}" value={f.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
            <Field label={tr("ABHA number")} hint="91-1234-5678-9012"><input className="input mono" pattern="\d{2}-\d{4}-\d{4}-\d{4}" value={f.abhaId} onChange={(e) => set('abhaId', e.target.value)} /></Field>
            <Field label={tr("District")}><input className="input" value={f.district} onChange={(e) => set('district', e.target.value)} /></Field>
            <Field label={tr("Nationality (ISO code)")}><input className="input" maxLength={2} value={f.nationality} onChange={(e) => set('nationality', e.target.value)} /></Field>
          </div>
        </Card>

        <Card title={tr("Clinical & immunology")}>
          <div className="stack">
            <div className="form-grid">
              <BloodSelect value={f.bloodGroup} onChange={(v) => set('bloodGroup', v)} />
              <Field label={tr("Height (cm)")}><input className="input" type="number" min={30} max={230} value={f.heightCm} onChange={(e) => set('heightCm', e.target.value)} /></Field>
              <Field label={tr("Weight (kg)")}><input className="input" type="number" min={2} max={250} value={f.weightKg} onChange={(e) => set('weightKg', e.target.value)} /></Field>
              <Field label={tr("Listing date")}><input className="input" type="date" value={f.listingDate} onChange={(e) => set('listingDate', e.target.value)} /></Field>
              {['KIDNEY', 'PANCREAS'].includes(f.organ) && <Field label={tr("Dialysis start")} hint={tr("Kidney waiting time counts from dialysis")}><input className="input" type="date" value={f.dialysisStart} onChange={(e) => set('dialysisStart', e.target.value)} /></Field>}
              <Field label={tr("cPRA (%)")}><input className="input" type="number" min={0} max={100} value={f.cpra} onChange={(e) => set('cpra', e.target.value)} /></Field>
            </div>
            {f.organ !== 'CORNEA' && (
              <>
                <HlaFields value={hla} onChange={setHla} />
                <Field label={tr("Unacceptable antigens")} hint={tr("From single antigen bead testing, e.g. A1, B8, DR17. Used for the virtual crossmatch.")}><input className="input mono" value={f.unacceptable} onChange={(e) => set('unacceptable', e.target.value)} /></Field>
              </>
            )}
            <div className="row">
              <label className="check"><input type="checkbox" checked={f.diabetes} onChange={(e) => set('diabetes', e.target.checked)} />{" "}{tr("Diabetes")}</label>
              <label className="check"><input type="checkbox" checked={f.priorLivingDonor} onChange={(e) => set('priorLivingDonor', e.target.checked)} />{" "}{tr("Previously a living organ donor")}</label>
              <Field label={tr("Previous transplants")}><input className="input" style={{ width: 90 }} type="number" min={0} max={5} value={f.prevTransplants} onChange={(e) => set('prevTransplants', e.target.value)} /></Field>
            </div>
            <Field label={tr("Clinical notes")}><textarea className="input" maxLength={1000} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
          </div>
        </Card>

        {(f.organ === 'LIVER' || statusOptions.length > 0) && (
          <Card title={tr("Medical urgency")}>
            {f.organ === 'LIVER' ? (
              <div className="stack">
                <label className="check"><input type="checkbox" checked={f.urgencyStatus === 'SUPER_URGENT'} onChange={(e) => set('urgencyStatus', e.target.checked ? 'SUPER_URGENT' : '')} />{" "}{tr("Super urgent (acute liver failure)")}</label>
                <div className="lang-switch" role="group" aria-label={tr("MELD input")}>
                  <button type="button" aria-pressed={f.meldMode === 'score'} onClick={() => set('meldMode', 'score')}>{tr("Enter MELD")}</button>
                  <button type="button" aria-pressed={f.meldMode === 'labs'} onClick={() => set('meldMode', 'labs')}>{tr("Compute MELD-Na from labs")}</button>
                </div>
                {f.meldMode === 'score' ? (
                  <Field label="MELD (6–40)"><input className="input" style={{ width: 120 }} type="number" min={6} max={40} value={f.meld} onChange={(e) => set('meld', e.target.value)} /></Field>
                ) : (
                  <div className="form-grid">
                    <Field label={tr("Bilirubin (mg/dL)")}><input className="input" type="number" step="0.1" value={f.bilirubin} onChange={(e) => set('bilirubin', e.target.value)} /></Field>
                    <Field label="INR"><input className="input" type="number" step="0.01" value={f.inr} onChange={(e) => set('inr', e.target.value)} /></Field>
                    <Field label={tr("Creatinine (mg/dL)")}><input className="input" type="number" step="0.01" value={f.creatinine} onChange={(e) => set('creatinine', e.target.value)} /></Field>
                    <Field label={tr("Sodium (mmol/L)")}><input className="input" type="number" value={f.sodium} onChange={(e) => set('sodium', e.target.value)} /></Field>
                  </div>
                )}
              </div>
            ) : (
              <Field label={tr("Urgency status")}>
                <select className="input" style={{ width: 260 }} value={f.urgencyStatus} onChange={(e) => set('urgencyStatus', e.target.value)}>
                  <option value="">{tr("Standard")}</option>
                  {statusOptions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </Field>
            )}
          </Card>
        )}

        <Card title={tr("Patient consents")}>
          <div className="stack">
            <label className="check"><input type="checkbox" checked={f.hcvPositiveDonor} onChange={(e) => set('hcvPositiveDonor', e.target.checked)} />{" "}{tr("Willing to accept organs from HCV-positive donors (after counselling)")}</label>
            <label className="check"><input type="checkbox" checked={f.hbvPositiveDonor} onChange={(e) => set('hbvPositiveDonor', e.target.checked)} />{" "}{tr("Willing to accept organs from HBsAg-positive donors (after counselling)")}</label>
            <label className="check"><input type="checkbox" checked={f.dataSharing} onChange={(e) => set('dataSharing', e.target.checked)} />{" "}{tr("Consents to sharing clinical data with the State registry (DPDP Act)")}</label>
          </div>
        </Card>

        <Card title={tr("Faith & care preferences (optional)")}>
          <CarePrefsFields value={care} onChange={setCare} showRelease={false} />
        </Card>

        <div className="row">
          <button className="btn primary lg" disabled={busy} type="submit">{tr("List patient")}</button>
          <button className="btn lg" type="button" onClick={() => nav(-1)}>{tr("Cancel")}</button>
        </div>
      </form>
    </>
  );
}
