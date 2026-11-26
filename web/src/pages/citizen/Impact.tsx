import { Drop, Handshake, Heartbeat, Users } from '@phosphor-icons/react';
import { api } from '../../lib/api';
import { title } from '../../lib/format';
import { OrganIcon } from '../../components/brand';
import { useAsync } from '../../components/ui';
import { tr, trn, trs, locale } from '../../lib/i18n';

type Stats = {
  state: string;
  transplants: number;
  deceasedDonors: number;
  livingTransplants: number;
  pledges: number;
  waiting: number;
  monthly: { month: string; transplants: number; donors: number }[];
  byOrgan: { organ: string; transplanted: number | string; waiting: number | string }[];
  blood: { donations12m: number; unitsGiven12m: number; donors: number };
  generatedAt: string;
};

const num = (v: number | string) => (typeof v === 'number' ? v : 2); // "<5" is shown as text; bar uses a small value
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString(locale(), { month: 'short' });

/** Transplants per month, as a bar chart with the values written on the bars (no colour-only meaning). */
function MonthlyChart({ data }: { data: Stats['monthly'] }) {
  const W = 560;
  const H = 180;
  const pad = { l: 8, r: 8, t: 20, b: 24 };
  const max = Math.max(1, ...data.map((d) => d.transplants));
  const bw = (W - pad.l - pad.r) / data.length;
  const total = data.reduce((s, d) => s + d.transplants, 0);
  return (
    <figure className="cz-chart">
      <figcaption>{trn("{0} in the last 12 months", { 0: <strong>{trn("{0} transplants", { 0: total })}</strong> })}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={tr("Transplants per month: {0}", data.map((d) => `${monthLabel(d.month)} ${d.transplants}`).join(', '))}>
        {data.map((d, i) => {
          const h = ((H - pad.t - pad.b) * d.transplants) / max;
          const x = pad.l + i * bw + bw * 0.18;
          const y = H - pad.b - h;
          const last = i === data.length - 1;
          return (
            <g key={d.month}>
              <rect x={x} y={y} width={bw * 0.64} height={Math.max(2, h)} rx={4} className={last ? 'cz-bar now' : 'cz-bar'} />
              {d.transplants > 0 && <text x={x + bw * 0.32} y={y - 6} textAnchor="middle" className="cz-val">{d.transplants}</text>}
              <text x={x + bw * 0.32} y={H - 6} textAnchor="middle" className="cz-axis">{monthLabel(d.month)}</text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

function OrganBars({ data }: { data: Stats['byOrgan'] }) {
  const rows = [...data].filter((d) => num(d.transplanted) > 0).sort((a, b) => num(b.transplanted) - num(a.transplanted));
  const max = Math.max(1, ...rows.map((r) => num(r.transplanted)));
  return (
    <figure className="cz-chart">
      <figcaption>{trn("{0} since the network began", { 0: <strong>{tr("By organ")}</strong> })}</figcaption>
      <ul className="cz-organ-bars">
        {rows.map((r) => (
          <li key={r.organ}>
            <span className="name"><OrganIcon organ={r.organ} size={18} />{title(r.organ)}</span>
            <span className="track"><span style={{ width: `${(num(r.transplanted) / max) * 100}%` }} /></span>
            <span className="n">{r.transplanted}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** "Together" section of the citizen portal: what donation in the State has achieved. */
export function Impact() {
  const q = useAsync(() => api.get<Stats>('/public/stats'), []);
  if (!q.data) return null;
  const s = q.data;
  const tiles = [
    { icon: Heartbeat, n: s.transplants, label: tr('people received an organ'), tone: 'brand' },
    { icon: Handshake, n: s.deceasedDonors, label: tr('families said yes to donation'), tone: 'gold' },
    { icon: Users, n: s.pledges, label: tr('citizens have pledged'), tone: 'info' },
    { icon: Drop, n: s.blood.unitsGiven12m, label: tr('blood units given to patients this year'), tone: 'red' },
  ];
  return (
    <section className="cz-impact" aria-labelledby="impact-h">
      <div className="cz-section-head">
        <h2 id="impact-h">{trn("Together, across {0}", { 0: trs(s.state) })}</h2>
        <span className="faint small">{tr("Live from the State network · demo data")}</span>
      </div>
      <div className="cz-tiles">
        {tiles.map((t) => (
          <div key={trs(t.label)} className={`cz-tile ${t.tone}`}>
            <t.icon size={22} weight="duotone" aria-hidden />
            <div className="n">{t.n.toLocaleString('en-IN')}</div>
            <div className="l">{trs(t.label)}</div>
          </div>
        ))}
      </div>
      <div className="cz-charts">
        <MonthlyChart data={s.monthly} />
        <OrganBars data={s.byOrgan} />
      </div>
      <p className="faint small">{s.waiting.toLocaleString('en-IN')}{" "}{tr("people are still waiting. Telling your family that you want to donate is the single most helpful thing you can do.")}</p>
    </section>
  );
}
