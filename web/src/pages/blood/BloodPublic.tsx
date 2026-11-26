import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Drop, CalendarBlank, MapPin, CheckCircle, XCircle } from '@phosphor-icons/react';
import { PublicLayout } from '../../components/PublicLayout';
import { api } from '../../lib/api';
import { BLOOD_COMPONENTS, bloodLabel, fmtDateTime } from '../../lib/format';
import { Field, Loading, useAsync } from '../../components/ui';
import '../../landing.css';
import './blood.css';
import { tr, trn, trs } from '../../lib/i18n';

type Avail = { groups: string[]; banks: { id: string; name: string; district: string; phone: string; byGroup: Record<string, { total: number; band: string; components: Record<string, number> }> }[]; generatedAt: string };

function EligibilityCheck() {
  const rules = useAsync(() => api.get<any>('/blood/public/rules'), []);
  const [f, setF] = useState({ age: '', sex: 'F', weightKg: '', lastDonation: '' });
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const check = async () => {
    setError(null);
    try {
      setResult(await api.post('/blood/public/eligibility', { age: Number(f.age), sex: f.sex, weightKg: Number(f.weightKg), lastDonation: f.lastDonation || undefined, answers }));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (rules.loading) return <Loading />;
  return (
    <div className="blood-card stack">
      <h3 className="heading-6">{tr("Can I donate today?")}</h3>
      <p className="body-6 muted">{tr("A quick check against the national donor selection guidelines. The blood centre confirms on the day with a short health check.")}</p>
      <div className="form-grid">
        <Field label={tr("Age")}><input className="input" type="number" min={1} max={100} value={f.age} onChange={(e) => setF({ ...f, age: e.target.value })} /></Field>
        <Field label={tr("Sex")}><select className="input" value={f.sex} onChange={(e) => setF({ ...f, sex: e.target.value })}><option value="F">{tr("Female")}</option><option value="M">{tr("Male")}</option><option value="O">{tr("Other")}</option></select></Field>
        <Field label={tr("Weight (kg)")}><input className="input" type="number" min={20} max={250} value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} /></Field>
        <Field label={tr("Last whole blood donation (if any)")}><input className="input" type="date" value={f.lastDonation} onChange={(e) => setF({ ...f, lastDonation: e.target.value })} /></Field>
      </div>
      <fieldset className="quiz">
        <legend className="title-4">{tr("In the recent past, did any of these apply to you?")}</legend>
        {Object.entries(rules.data?.questions ?? {}).map(([k, v]: [string, any]) => (
          <label key={k} className="check"><input type="checkbox" checked={!!answers[k]} onChange={(e) => setAnswers({ ...answers, [k]: e.target.checked })} /> {v.q}</label>
        ))}
      </fieldset>
      <button className="pbtn primary" disabled={!f.age || !f.weightKg} onClick={check}>{tr("Check my eligibility")}</button>
      {error && <div className="alert-box error">{error}</div>}
      {result && (
        <div className={`result ${result.eligible ? 'yes' : 'no'}`} role="status">
          {result.eligible ? <CheckCircle size={24} weight="fill" aria-hidden /> : <XCircle size={24} weight="fill" aria-hidden />}
          <div>
            <div className="title-3">{result.eligible ? tr("You can likely donate today") : result.permanent ? tr("You should not donate blood") : tr("You can donate from {0}", result.nextEligibleDate)}</div>
            {result.reasons.length > 0 && <ul className="body-6">{result.reasons.map((r: string) => <li key={r}>{trs(r)}</li>)}</ul>}
            {result.eligible && <Link className="tlink" to="/login/citizen">{tr("Register and book a slot")}</Link>}
          </div>
        </div>
      )}
    </div>
  );
}

export default function BloodPublic() {
  const [district, setDistrict] = useState('');
  const [group, setGroup] = useState('');
  const av = useAsync(() => api.get<Avail>(`/blood/public/availability${district ? `?district=${encodeURIComponent(district)}` : ''}`), [district]);
  const camps = useAsync(() => api.get<any[]>('/blood/public/camps'), []);
  useEffect(() => {
    document.title = tr("Blood availability and donation · Peer Organ India");
  }, []);
  const districts = ['Chennai', 'Coimbatore', 'Madurai', 'Vellore'];
  const groups = (av.data?.groups ?? []).filter((g) => !group || g === group);
  return (
    <PublicLayout>
      <div className="lp">
        <section className="block" style={{ paddingTop: 48 }}>
          <p className="caption-3 accent">{tr("Blood donation")}</p>
          <h1 className="heading-2 narrow">{tr("Find blood near you, or give it.")}</h1>
          <p className="title-2 muted narrow">{tr("Live stock from licensed blood centres across the state, upcoming donation camps, and a two minute eligibility check.")}</p>
          <div className="row" style={{ marginTop: 24, gap: 8 }}>
            <Link className="pbtn primary lg" to="/login/citizen"><Drop size={18} weight="fill" aria-hidden />{" "}{tr("Become a blood donor")}</Link>
          </div>
        </section>

        <section className="block" aria-labelledby="avail-h">
          <h2 id="avail-h" className="heading-4">{tr("Blood available now")}</h2>
          <div className="row" style={{ gap: 12, margin: '16px 0' }}>
            <Field label={tr("District")}>
              <select className="input" value={district} onChange={(e) => setDistrict(e.target.value)}><option value="">{tr("All districts")}</option>{districts.map((d) => <option key={d} value={d}>{tr(d)}</option>)}</select>
            </Field>
            <Field label={tr("Blood group")}>
              <select className="input" value={group} onChange={(e) => setGroup(e.target.value)}><option value="">{tr("All groups")}</option>{(av.data?.groups ?? []).map((g) => <option key={g} value={g}>{bloodLabel(g)}</option>)}</select>
            </Field>
          </div>
          {av.loading ? <Loading /> : (
            <div className="table-scroll">
              <table className="avail">
                <thead><tr><th scope="col">{tr("Blood centre")}</th>{groups.map((g) => <th key={g} scope="col">{bloodLabel(g)}</th>)}</tr></thead>
                <tbody>
                  {av.data!.banks.map((b) => (
                    <tr key={b.id}>
                      <th scope="row"><div className="title-4">{b.name}</div><div className="caption-5 muted"><MapPin size={12} aria-hidden /> {b.district} · {b.phone}</div></th>
                      {groups.map((g) => {
                        const c = b.byGroup[g];
                        return (
                          <td key={g} className={`band ${c.band}`} title={Object.entries(c.components).map(([k, n]) => `${BLOOD_COMPONENTS[k] ?? k}: ${n}`).join('\n') || tr("None in stock")}>
                            <span className="mono">{c.total}</span>
                            <span className="sr-only">{c.band === 'OUT' ? tr("out of stock") : c.band === 'LOW' ? tr("low") : tr("available")}</span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="caption-5 muted" style={{ marginTop: 8 }}>{trn("Units of all components (hover for the breakdown). Updated {0}. Call the centre before travelling. Demo data.", { 0: av.data ? fmtDateTime(av.data.generatedAt) : '—' })}</p>
        </section>

        <section className="block" aria-labelledby="camps-h">
          <h2 id="camps-h" className="heading-4">{tr("Upcoming donation camps")}</h2>
          {camps.loading ? <Loading /> : !camps.data?.length ? <p className="muted">{tr("No camps scheduled right now.")}</p> : (
            <div className="camps">
              {camps.data.map((c) => (
                <article key={c.id} className="blood-card">
                  <div className="caption-4 accent"><CalendarBlank size={14} aria-hidden /> {fmtDateTime(c.starts_at)}</div>
                  <h3 className="title-3" style={{ margin: '4px 0' }}>{c.title}</h3>
                  <div className="body-6 muted">{c.venue}, {c.district}</div>
                  <div className="caption-5 muted">{trn("By {0} · {1} of {2} slots booked", { 0: c.organiser ?? c.bank_name, 1: c.booked, 2: c.capacity })}</div>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="block" aria-labelledby="elig-h">
          <h2 id="elig-h" className="heading-4">{tr("Check your eligibility")}</h2>
          <EligibilityCheck />
        </section>
      </div>
    </PublicLayout>
  );
}
