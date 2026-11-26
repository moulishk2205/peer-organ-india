import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { Card, Field, PageHeader, useAction } from '../../../components/ui';
import { NotesToCase, type CaseFields } from '../../../components/AiAssist';
import { BloodSelect, num } from './shared';
import { tr } from '../../../lib/i18n';

export default function NewCase() {
  const nav = useNavigate();
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [f, setF] = useState({ patientRef: '', donorName: '', age: '', sex: 'M', causeOfDeath: '', gcs: '3', isMlc: false, bloodGroup: '', heightCm: '', weightKg: '' });
  const set = (k: keyof typeof f, v: string | boolean) => setF({ ...f, [k]: v });
  const [aiFilled, setAiFilled] = useState<string[]>([]);
  const ai = (k: string) => (aiFilled.includes(k) ? 'ai-filled' : '');
  const apply = (x: CaseFields, filled: string[]) => {
    setF((cur) => ({
      ...cur,
      age: x.age != null ? String(x.age) : cur.age,
      sex: x.sex ?? cur.sex,
      gcs: x.gcs != null ? String(x.gcs) : cur.gcs,
      bloodGroup: x.bloodGroup ?? cur.bloodGroup,
      heightCm: x.heightCm != null ? String(x.heightCm) : cur.heightCm,
      weightKg: x.weightKg != null ? String(x.weightKg) : cur.weightKg,
      causeOfDeath: x.causeOfDeath ?? cur.causeOfDeath,
      isMlc: x.isMlc ?? cur.isMlc,
    }));
    setAiFilled(filled);
  };

  if (!can('ICU_PHYSICIAN', 'TRANSPLANT_COORDINATOR')) return <div className="alert-box error">{tr("Only ICU physicians and transplant coordinators can report a potential donor.")}</div>;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = {
      patientRef: f.patientRef.trim(),
      donorName: f.donorName.trim() || undefined,
      age: Number(f.age),
      sex: f.sex,
      causeOfDeath: f.causeOfDeath.trim(),
      gcs: Number(f.gcs),
      isMlc: f.isMlc,
      bloodGroup: f.bloodGroup || undefined,
      heightCm: num(f.heightCm),
      weightKg: num(f.weightKg),
    };
    const r = await run(() => api.post<{ id: string; case_no: string }>('/cases', body), tr("Potential donor reported — coordinators and the brainstem death board have been alerted"));
    if (r) nav(`/staff/cases/${r.id}`);
  };

  return (
    <>
      <PageHeader eyebrow={tr("Step 1 · ICU alert")} title={tr("Report a potential donor")} sub={tr("For a ventilated patient with GCS 3 and a known, irreversible cause of brain injury. Reporting starts the brainstem death evaluation; it does not imply donation.")} />
      <NotesToCase onApply={apply} />
      <div style={{ height: 16 }} />
      <form onSubmit={submit}>
        <Card title={tr("Patient")}>
          <div className="stack">
            <div className="form-grid">
              <Field label={tr("Hospital MRD / IP number")} hint={tr("Internal reference")}><input className="input" required value={f.patientRef} onChange={(e) => set('patientRef', e.target.value)} /></Field>
              <Field label={tr("Name (optional)")} hint={tr("Visible only to your hospital and the State")}><input className="input" value={f.donorName} onChange={(e) => set('donorName', e.target.value)} /></Field>
              <Field label={tr("Age")}><input className={`input ${ai('age')}`} type="number" min={0} max={100} required value={f.age} onChange={(e) => set('age', e.target.value)} /></Field>
              <Field label={tr("Sex")}>
                <select className={`input ${ai('sex')}`} value={f.sex} onChange={(e) => set('sex', e.target.value)}>
                  <option value="M">{tr("Male")}</option><option value="F">{tr("Female")}</option><option value="O">{tr("Other")}</option>
                </select>
              </Field>
              <Field label={tr("Glasgow Coma Scale")}><input className={`input ${ai('gcs')}`} type="number" min={3} max={15} required value={f.gcs} onChange={(e) => set('gcs', e.target.value)} /></Field>
              <BloodSelect value={f.bloodGroup} onChange={(v) => set('bloodGroup', v)} allowEmpty />
              <Field label={tr("Height (cm)")}><input className={`input ${ai('heightCm')}`} type="number" min={30} max={230} value={f.heightCm} onChange={(e) => set('heightCm', e.target.value)} /></Field>
              <Field label={tr("Weight (kg)")}><input className={`input ${ai('weightKg')}`} type="number" min={2} max={250} value={f.weightKg} onChange={(e) => set('weightKg', e.target.value)} /></Field>
            </div>
            <Field label={tr("Cause of brain injury")}><input className={`input ${ai('causeOfDeath')}`} required minLength={2} value={f.causeOfDeath} onChange={(e) => set('causeOfDeath', e.target.value)} placeholder={tr("e.g. Road traffic accident — traumatic brain injury")} /></Field>
            <label className="check"><input type="checkbox" checked={f.isMlc} onChange={(e) => set('isMlc', e.target.checked)} />{" "}{tr("Medicolegal case (MLC) — police clearance will be required before retrieval")}</label>
            {aiFilled.length > 0 && <p className="small ai-filled-note">{tr("Fields outlined in teal were filled from the notes. Check each one against the chart before reporting.")}</p>}
            <div className="row">
              <button className="btn primary" disabled={busy} type="submit">{tr("Report potential donor")}</button>
              <button className="btn" type="button" onClick={() => nav(-1)}>{tr("Cancel")}</button>
            </div>
          </div>
        </Card>
      </form>
    </>
  );
}
