import { useState, type FormEvent } from 'react';
import { PublicLayout } from '../../components/PublicLayout';
import { api } from '../../lib/api';
import { ORGANS, title } from '../../lib/format';
import { Field } from '../../components/ui';
import { tr, trs } from '../../lib/i18n';

export default function HospitalApply() {
  const [f, setF] = useState({
    name: '', hfrId: '', thotaRegNo: '', thotaValidUntil: '', district: '', city: '', address: '', lat: '', lng: '', phone: '', email: '',
    organs: [] as string[], retrieval: true, icuBeds: '20', hlaLab: false, helipad: false,
    adminName: '', adminEmail: '', adminHpr: '', adminDesignation: 'Medical Superintendent',
  });
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const locate = () => navigator.geolocation?.getCurrentPosition((p) => setF((x) => ({ ...x, lat: p.coords.latitude.toFixed(5), lng: p.coords.longitude.toFixed(5) })));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post('/orgs/apply', {
        name: f.name, hfrId: f.hfrId.trim().toUpperCase(), thotaRegNo: f.thotaRegNo, thotaValidUntil: f.thotaValidUntil, district: f.district, city: f.city, address: f.address,
        lat: Number(f.lat), lng: Number(f.lng), phone: f.phone, email: f.email,
        capabilities: { transplant_organs: f.organs, retrieval_centre: f.retrieval, icu_beds: Number(f.icuBeds), hla_lab: f.hlaLab, helipad: f.helipad },
        admin: { name: f.adminName, email: f.adminEmail, hprId: f.adminHpr || undefined, designation: f.adminDesignation },
      });
      setDone(trs(r.message));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicLayout>
      <section className="public-section" style={{ maxWidth: 880 }}>
        <h2>{tr("Join the state transplant network")}</h2>
        <p className="muted" style={{ marginBottom: 16 }}>
          {tr("For hospitals registered under THOTA as transplant or retrieval centres. The State authority verifies your Health Facility Registry (HFR) ID and THOTA licence, then invites your administrator, who invites the rest of your team.")}
        </p>
        {done ? (
          <div className="pcard"><h3>{tr("Application received")}</h3><p>{done}</p></div>
        ) : (
          <form className="pcard stack" onSubmit={submit} style={{ gap: 16 }}>
            <div className="form-grid">
              <Field label={tr("Hospital name")}><input className="input" required value={f.name} onChange={set('name')} /></Field>
              <Field label="HFR ID" hint={tr("e.g. IN3310000123")}><input className="input mono" required value={f.hfrId} onChange={set('hfrId')} /></Field>
              <Field label={tr("THOTA registration no.")}><input className="input" required value={f.thotaRegNo} onChange={set('thotaRegNo')} /></Field>
              <Field label={tr("THOTA valid until")}><input className="input" type="date" required value={f.thotaValidUntil} onChange={set('thotaValidUntil')} /></Field>
              <Field label={tr("City")}><input className="input" required value={f.city} onChange={set('city')} /></Field>
              <Field label={tr("District")}><input className="input" required value={f.district} onChange={set('district')} /></Field>
              <Field label={tr("Phone")}><input className="input" required value={f.phone} onChange={set('phone')} /></Field>
              <Field label={tr("Official email")}><input className="input" type="email" required value={f.email} onChange={set('email')} /></Field>
            </div>
            <Field label={tr("Address")}><input className="input" required value={f.address} onChange={set('address')} /></Field>
            <div className="form-grid">
              <Field label={tr("Latitude")}><input className="input" required value={f.lat} onChange={set('lat')} /></Field>
              <Field label={tr("Longitude")}><input className="input" required value={f.lng} onChange={set('lng')} /></Field>
              <div className="field"><label>&nbsp;</label><button type="button" className="btn" onClick={locate}>{tr("Use my location")}</button></div>
            </div>
            <div className="field">
              <label>{tr("Licensed to transplant")}</label>
              <div className="chips">
                {ORGANS.map((o) => (
                  <button type="button" key={o} className="chip" aria-pressed={f.organs.includes(o)} onClick={() => setF({ ...f, organs: f.organs.includes(o) ? f.organs.filter((x) => x !== o) : [...f.organs, o] })}>{title(o)}</button>
                ))}
              </div>
            </div>
            <div className="row" style={{ gap: 16 }}>
              <label className="check"><input type="checkbox" checked={f.retrieval} onChange={(e) => setF({ ...f, retrieval: e.target.checked })} />{" "}{tr("Retrieval centre")}</label>
              <label className="check"><input type="checkbox" checked={f.hlaLab} onChange={(e) => setF({ ...f, hlaLab: e.target.checked })} />{" "}{tr("HLA laboratory")}</label>
              <label className="check"><input type="checkbox" checked={f.helipad} onChange={(e) => setF({ ...f, helipad: e.target.checked })} />{" "}{tr("Helipad")}</label>
              <Field label={tr("ICU beds")}><input className="input" type="number" min={0} value={f.icuBeds} onChange={set('icuBeds')} style={{ width: 100 }} /></Field>
            </div>
            <h3>{tr("Administrator")}</h3>
            <div className="form-grid">
              <Field label={tr("Name")}><input className="input" required value={f.adminName} onChange={set('adminName')} /></Field>
              <Field label={tr("Email")}><input className="input" type="email" required value={f.adminEmail} onChange={set('adminEmail')} /></Field>
              <Field label={tr("Designation")}><input className="input" value={f.adminDesignation} onChange={set('adminDesignation')} /></Field>
              <Field label={tr("HPR ID (if a doctor)")}><input className="input mono" value={f.adminHpr} onChange={set('adminHpr')} /></Field>
            </div>
            {error && <div className="alert-box error">{error}</div>}
            <button className="btn primary lg" disabled={busy}>{tr("Submit application")}</button>
          </form>
        )}
      </section>
    </PublicLayout>
  );
}
