import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../../lib/api';
import { BLOOD_GROUPS, parseHla, title } from '../../../lib/format';
import { Badge, Card, ErrorBox, Field, KV, Loading, PageHeader, useAction, useAsync } from '../../../components/ui';
import { tr, trn, trs } from '../../../lib/i18n';

const RELATIONSHIPS = ['MOTHER', 'FATHER', 'SON', 'DAUGHTER', 'BROTHER', 'SISTER', 'GRANDFATHER', 'GRANDMOTHER', 'GRANDSON', 'GRANDDAUGHTER', 'SPOUSE', 'OTHER_RELATIVE', 'FRIEND', 'OTHER'];

export default function LivingNew() {
  const recips = useAsync(() => api.get<any[]>('/recipients?status=ACTIVE&organ=KIDNEY'), []);
  const { busy, run } = useAction();
  const [f, setF] = useState({
    recipientId: '',
    donorName: '',
    donorDob: '',
    donorSex: 'F',
    donorPhone: '',
    donorBloodGroup: 'O+',
    hlaA: '',
    hlaB: '',
    hlaDR: '',
    donorWeightKg: '',
    donorNationality: 'IN',
    donorAadhaar: '',
    relationship: 'MOTHER',
    egfr: '',
    diabetes: false,
    hypertension: false,
  });
  const [result, setResult] = useState<any>(null);
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body: any = {
      recipientId: f.recipientId,
      donorName: f.donorName,
      donorDob: f.donorDob,
      donorSex: f.donorSex,
      donorBloodGroup: f.donorBloodGroup,
      donorHla: { A: parseHla(f.hlaA), B: parseHla(f.hlaB), DR: parseHla(f.hlaDR) },
      donorNationality: f.donorNationality.toUpperCase(),
      relationship: f.relationship,
      donorClinical: { ...(f.egfr ? { egfr: Number(f.egfr) } : {}), diabetes: f.diabetes, hypertension: f.hypertension },
    };
    if (f.donorPhone) body.donorPhone = f.donorPhone;
    if (f.donorWeightKg) body.donorWeightKg = Number(f.donorWeightKg);
    if (f.donorAadhaar) body.donorAadhaar = f.donorAadhaar;
    const r = await run(() => api.post('/living/pairs', body), tr("Pair registered"));
    if (r) setResult(r);
  };

  if (result) {
    return (
      <>
        <PageHeader eyebrow={tr("Living donation")} title={tr("Pair registered")} />
        <div className="grid cols-2">
          <Card title={tr("Compatibility")}>
            <KV
              items={[
                [tr("Relationship category"), <Badge tone={result.category === 'OTHER' ? 'warn' : 'ok'}>{title(result.category)}</Badge>],
                ['ABO', result.compatibility.abo ? <Badge tone="ok">{tr("Compatible")}</Badge> : <Badge tone="danger">{tr("Incompatible")}</Badge>],
                [tr("Virtual crossmatch"), result.compatibility.virtualCrossmatchPositive ? <Badge tone="danger">{trn("Positive ({0})", { 0: result.compatibility.conflicts.join(', ') })}</Badge> : <Badge tone="ok">{tr("Negative")}</Badge>],
                [tr("HLA mismatches (A-B-DR)"), `${result.compatibility.mismatches.A}-${result.compatibility.mismatches.B}-${result.compatibility.mismatches.DR}`],
                [tr("Overall"), result.compatibility.compatible ? tr("Directly compatible") : tr("Incompatible — may join the paired exchange pool after approval")],
              ]}
            />
          </Card>
          <Card title={tr("Documents required before the Authorisation Committee")}>
            <ul style={{ margin: 0, paddingLeft: 16 }}>
              {result.requiredDocuments.map((d: any) => <li key={d.type}>{trs(d.label)}</li>)}
            </ul>
            {result.category === 'OTHER' && <div className="alert-box warn" style={{ marginTop: 12 }}>{tr("Unrelated donor: an integrity flag has been raised. The Committee must establish affection/attachment and absence of any payment; a video recording of the hearing is mandatory.")}</div>}
          </Card>
        </div>
        <div className="row" style={{ marginTop: 16 }}>
          <Link className="btn primary" to={`/staff/living/${result.id}`}>{tr("Open pair & upload documents")}</Link>
          <Link className="btn" to="/staff/living">{tr("Back to list")}</Link>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader eyebrow={tr("Living donation")} title={tr("Register living donor pair")} sub={tr("The recipient must already be on your hospital's kidney waiting list.")} />
      <form onSubmit={submit} className="stack" style={{ '--gap': '16px' } as React.CSSProperties}>
        <Card title={tr("Recipient")}>
          {recips.loading ? <Loading /> : recips.error ? <ErrorBox error={recips.error} /> : (
            <Field label={tr("Recipient (active, kidney)")}>
              <select className="input" required value={f.recipientId} onChange={set('recipientId')}>
                <option value="">{tr("Select…")}</option>
                {recips.data!.map((r) => <option key={r.id} value={r.id}>{r.registry_id} — {r.name} ({r.blood_group}, {r.age}{tr("y)")}</option>)}
              </select>
            </Field>
          )}
        </Card>
        <Card title={tr("Donor")}>
          <div className="form-grid">
            <Field label={tr("Full name")}><input className="input" required minLength={2} value={f.donorName} onChange={set('donorName')} /></Field>
            <Field label={tr("Date of birth")} hint={tr("Donor must be 18+")}><input className="input" type="date" required value={f.donorDob} onChange={set('donorDob')} /></Field>
            <Field label={tr("Sex")}><select className="input" value={f.donorSex} onChange={set('donorSex')}><option value="F">{tr("Female")}</option><option value="M">{tr("Male")}</option><option value="O">{tr("Other")}</option></select></Field>
            <Field label={tr("Mobile")}><input className="input" pattern="[6-9][0-9]{9}" value={f.donorPhone} onChange={set('donorPhone')} /></Field>
            <Field label={tr("Blood group")}><select className="input" value={f.donorBloodGroup} onChange={set('donorBloodGroup')}>{BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}</select></Field>
            <Field label={tr("Weight (kg)")}><input className="input" type="number" min={30} max={200} value={f.donorWeightKg} onChange={set('donorWeightKg')} /></Field>
            <Field label={tr("Nationality (ISO code)")}><input className="input" maxLength={2} value={f.donorNationality} onChange={set('donorNationality')} /></Field>
            <Field label={tr("Relationship to recipient")}>
              <select className="input" value={f.relationship} onChange={set('relationship')}>{RELATIONSHIPS.map((r) => <option key={r} value={r}>{title(r)}</option>)}</select>
            </Field>
            <Field label="HLA-A" hint={tr("e.g. A2, A24")}><input className="input" value={f.hlaA} onChange={set('hlaA')} /></Field>
            <Field label="HLA-B" hint={tr("e.g. B35, B51")}><input className="input" value={f.hlaB} onChange={set('hlaB')} /></Field>
            <Field label="HLA-DR" hint={tr("e.g. DR15, DR7")}><input className="input" value={f.hlaDR} onChange={set('hlaDR')} /></Field>
            <Field label={tr("eGFR (mL/min)")}><input className="input" type="number" value={f.egfr} onChange={set('egfr')} /></Field>
            <Field label={tr("Aadhaar (optional)")} hint={tr("Used only to detect the same donor appearing in several pairs. Only a keyed hash is stored, never the number.")}>
              <input className="input mono" inputMode="numeric" pattern="[0-9]{12}" value={f.donorAadhaar} onChange={set('donorAadhaar')} autoComplete="off" />
            </Field>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <label className="check"><input type="checkbox" checked={f.diabetes} onChange={set('diabetes')} />{" "}{tr("Diabetes")}</label>
            <label className="check"><input type="checkbox" checked={f.hypertension} onChange={set('hypertension')} />{" "}{tr("Hypertension")}</label>
          </div>
        </Card>
        <div className="alert-box info">{tr("Commercial dealing in organs is a criminal offence under THOTA. Pairs are screened automatically for repeat donors, shared contacts, unrelated donors and foreign nationals.")}</div>
        <div className="row">
          <button className="btn primary" disabled={busy || !f.recipientId}>{tr("Register pair")}</button>
          <Link className="btn" to="/staff/living">{tr("Cancel")}</Link>
        </div>
      </form>
    </>
  );
}
