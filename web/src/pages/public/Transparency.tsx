import { PublicLayout } from '../../components/PublicLayout';
import { api } from '../../lib/api';
import { fmtDateTime, title } from '../../lib/format';
import { useAsync } from '../../components/ui';
import { tr, trn } from '../../lib/i18n';

export default function Transparency() {
  const s = useAsync(() => api.get('/public/stats'), []);
  const p = useAsync(() => api.get('/public/policy').catch(() => null), []);
  const d = s.data;
  return (
    <PublicLayout>
      <section className="public-section">
        <h2>{trn("Transparency report — {0}", { 0: d?.state ?? '' })}</h2>
        <p className="muted">{trn("Aggregate figures only. Counts below five are suppressed to protect privacy. Generated {0}.", { 0: fmtDateTime(d?.generatedAt) })}</p>
        <div className="grid cols-4" style={{ marginTop: 16 }}>
          {[[tr("Active pledges"), d?.pledges], [tr("Patients waiting"), d?.waiting], [tr("Deceased donors (consented)"), d?.deceasedDonors], [tr("Transplants coordinated"), d?.transplants]].map(([l, v]) => (
            <div key={l as string} className="pcard">
              <div className="stat-num">{(v as number) ?? '—'}</div>
              <div className="muted">{l}</div>
            </div>
          ))}
        </div>
      </section>
      <section className="public-section">
        <div className="grid cols-2">
          <div className="pcard">
            <h3>{tr("Waiting list by organ")}</h3>
            <table className="table" style={{ marginTop: 8 }}>
              <thead><tr><th>{tr("Organ")}</th><th className="right">{tr("Waiting")}</th><th className="right">{tr("Transplanted")}</th></tr></thead>
              <tbody>{(d?.byOrgan ?? []).map((r: any) => <tr key={r.organ}><td>{title(r.organ)}</td><td className="right">{r.waiting}</td><td className="right">{r.transplanted}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="pcard">
            <h3>{tr("Organ utilisation")}</h3>
            <p className="faint">{tr("Share of retrieved organs that were transplanted.")}</p>
            <table className="table" style={{ marginTop: 8 }}>
              <thead><tr><th>{tr("Organ")}</th><th className="right">{tr("Used")}</th><th className="right">{tr("Not used")}</th><th className="right">{tr("Rate")}</th></tr></thead>
              <tbody>{(d?.utilisation ?? []).map((r: any) => <tr key={r.organ}><td>{title(r.organ)}</td><td className="right">{r.used}</td><td className="right">{r.discarded}</td><td className="right">{r.rate === null ? '—' : `${r.rate}%`}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      </section>
      <section className="public-section">
        <h2>{tr("How patients are prioritised")}</h2>
        <p className="muted" style={{ marginBottom: 12 }}>{tr("The allocation policy is public and versioned")}{p.data ? tr(" (current version v{0})", p.data.version) : ''}{tr(". Only medical and logistical factors are used. The engine has no access to religion, caste, income or gender.")}</p>
        <div className="grid cols-3">
          {[
            [tr("Hard medical rules"), tr("Blood-group compatibility, negative virtual crossmatch, size match, infection safety consent, and whether the organ can arrive within its safe cold ischaemia time.")],
            [tr("Priority points"), tr("Medical urgency (e.g. MELD for liver), time waiting or on dialysis, HLA match for kidneys, highly sensitised patients, children, and prior living donors.")],
            ['AI (bounded)', tr("Predicted one year graft survival adds at most a few points and can be switched off by the State. Every prediction is explained.")],
          ].map(([h, t]) => <div key={h} className="pcard"><h3>{h}</h3><p>{t}</p></div>)}
        </div>
      </section>
    </PublicLayout>
  );
}
