import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useLiveRefresh } from '../../lib/live';
import { BLOOD_COMPONENTS, BLOOD_GROUPS_EXT, bloodLabel, fmtDate, fmtDateTime, title } from '../../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, Kpi, Loading, Modal, PageHeader, Tabs, useAction, useAsync } from '../../components/ui';
import { BloodForecast, Briefing } from '../../components/AiAssist';
import { GroupingModal, Lookback, Programme, Quality, REQ_LABEL, Reports, Storage, Transfers, Transfusions, UnitsModal } from './BloodOps';
import { tr, trn, trs } from '../../lib/i18n';

type Tab = 'dashboard' | 'collect' | 'inventory' | 'requests' | 'transfusions' | 'programme' | 'transfers' | 'storage' | 'quality' | 'lookback' | 'camps' | 'appeals' | 'haemovigilance' | 'reports';
const TTI = ['hiv', 'hbv', 'hcv', 'syphilis', 'malaria'] as const;

export default function BloodStaff() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const isBank = can('BLOOD_BANK_OFFICER');
  const isState = can('SOTTO_OFFICER', 'SYSTEM_ADMIN');
  const isHospital = can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'HOSPITAL_ADMIN');
  const centre = isBank || isState;
  const T = (on: boolean, list: [Tab, string][]) => (on ? list : []);
  const tabs: [Tab, string][] = [
    ...T(centre, [['dashboard', tr("Dashboard")]]),
    ...T(isBank, [['collect', tr("Collect & test")]]),
    ...T(centre, [['inventory', tr("Inventory")]]),
    ['requests', isHospital && !isBank ? tr("Blood requests") : tr("Hospital requests")],
    ...T(isHospital && !isBank, [['transfusions', tr("Transfusions")]]),
    ['programme', tr("Regular patients")],
    ...T(centre, [['transfers', tr("Transfers")], ['storage', tr("Storage")], ['quality', tr("Quality control")]]),
    ['lookback', tr("Lookback")],
    ...T(centre, [['camps', tr("Camps")], ['appeals', tr("Appeals")]]),
    ['haemovigilance', tr("Reactions")],
    ...T(centre, [['reports', tr("Reports")]]),
  ];
  const tab = (params.get('tab') as Tab) ?? tabs[0][0];
  const active = tabs.some(([k]) => k === tab) ? tab : tabs[0][0];
  return (
    <>
      <PageHeader eyebrow={tr("Blood")} title={isBank ? tr("Blood centre") : tr("Blood services")} sub={isBank ? tr("Collection, laboratory testing, components, storage, stock, issue, transfers and donor appeals for your blood centre.") : isState ? tr("Every blood centre in the State: stock, safety, quality and licences.") : tr("Request blood, record bedside transfusions, run the regular transfusion programme and report reactions.")} />
      <Tabs tabs={tabs} value={active} onChange={(t) => setParams({ tab: t })} />
      {active === 'dashboard' && <Dashboard />}
      {active === 'collect' && <Collect />}
      {active === 'inventory' && <Inventory />}
      {active === 'requests' && <Requests />}
      {active === 'transfusions' && <Transfusions />}
      {active === 'programme' && <Programme />}
      {active === 'transfers' && <Transfers />}
      {active === 'storage' && <Storage />}
      {active === 'quality' && <Quality />}
      {active === 'lookback' && <Lookback />}
      {active === 'reports' && <Reports />}
      {active === 'camps' && <Camps />}
      {active === 'appeals' && <Appeals />}
      {active === 'haemovigilance' && <Reactions />}
    </>
  );
}

// ------------------------------------------------------------------ dashboard
function Dashboard() {
  const [, setParams] = useSearchParams();
  const q = useAsync(() => api.get<any>('/blood/bank/dashboard'), []);
  useLiveRefresh(q.reload);
  if (q.loading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} onRetry={q.reload} />;
  const d = q.data;
  const comps = Object.keys(BLOOD_COMPONENTS);
  const cell = (g: string, c: string) => d.stock.find((s: any) => s.blood_group === g && s.component === c)?.n ?? 0;
  const low = new Set(d.lowStock.map((l: any) => l.group));
  const max = Math.max(1, ...d.monthly.map((m: any) => Math.max(m.collected, m.issued)));
  const go = (tab: string) => setParams({ tab });
  const actions = [
    [d.awaitingGrouping, 'donations awaiting blood grouping', 'collect', 'warn'],
    [d.crossmatchPending, 'emergency releases awaiting their crossmatch', 'requests', 'danger'],
    [d.openExcursions, 'storage temperature excursions to decide on', 'storage', 'danger'],
    [d.openLookbacks, 'open lookbacks', 'lookback', 'warn'],
    [d.activeTransfers, 'transfers in progress', 'transfers', ''],
    [Math.max(0, d.qc.required - d.qc.done), tr("more QC tests needed this month"), 'quality', 'warn'],
    [d.programmeDue, 'regular transfusion patients due this week', 'programme', ''],
  ].filter(([n]) => (n as number) > 0) as [number, string, string, string][];
  return (
    <div className="stack" style={{ gap: 16 }}>
      <Briefing />
      {d.licence?.expired && <div className="alert-box error">{trn("The blood centre licence {0} has expired. Collection and issue are blocked until the State records the renewal.", { 0: d.licence.number })}</div>}
      {d.licence && !d.licence.expired && d.licence.daysLeft !== null && d.licence.daysLeft < 90 && <div className="alert-box warn">{trn("Licence {0} expires in {1} days ({2}). Apply for renewal now.", { 0: d.licence.number, 1: d.licence.daysLeft, 2: fmtDate(d.licence.validUntil) })}</div>}
      {actions.length > 0 && (
        <div className="work-grid">
          {actions.map(([n, text, tab, tone]) => (
            <button key={tab + text} className={`priority ${tone}`} onClick={() => go(tab)}><span className="n">{n}</span><span>{text}</span></button>
          ))}
        </div>
      )}
      <div className="grid cols-4">
        <Kpi label={tr("Units in stock")} value={d.stock.reduce((s: number, r: any) => s + r.n, 0)} />
        <Kpi label={tr("Expiring in 3 days")} value={d.expiring.length} tone={d.expiring.length ? 'warn' : undefined} />
        <Kpi label={tr("Donations awaiting tests")} value={d.quarantine} />
        <Kpi label={tr("Hospital requests open")} value={d.pendingRequests} tone={d.pendingRequests ? 'danger' : undefined} />
      </div>
      {d.lowStock.length > 0 && <div className="alert-box warn">{tr("Low red cell stock:")}{" "}{d.lowStock.map((l: any) => `${bloodLabel(l.group)} (${l.redCells}/${l.threshold})`).join(', ')}{tr(". Consider an appeal or a camp.")}</div>}
      <BloodForecast />
      <Card title={tr("Stock by group and component")} pad={false}>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{tr("Group")}</th>{comps.map((c) => <th key={c} className="right">{BLOOD_COMPONENTS[c]}</th>)}</tr></thead>
            <tbody>
              {BLOOD_GROUPS_EXT.map((g) => (
                <tr key={g}>
                  <td><strong>{bloodLabel(g)}</strong> {low.has(g) && <Badge tone="warn">{tr("Low")}</Badge>}</td>
                  {comps.map((c) => <td key={c} className="right mono">{cell(g, c) || '·'}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {d.storage.length > 0 && (
        <div className="grid cols-3">
          {d.storage.map((s: any) => (
            <button key={s.id} className="card kpi" style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit' }} onClick={() => go('storage')}>
              <div className="label">{s.name}</div>
              <div className="value mono">{s.last_temp_c ?? '—'} °C</div>
              <div className="sub">{s.status === 'NORMAL' ? tr("Within {0} to {1} °C", s.min_c, s.max_c) : s.status === 'ALARM' ? 'OUT OF RANGE' : tr("Monitor offline")}</div>
            </button>
          ))}
        </div>
      )}
      <div className="grid cols-2">
        <Card title={tr("Expiring soon (first expiry, first out)")} pad={false}>
          {!d.expiring.length ? <Empty>{tr("Nothing expires in the next 3 days.")}</Empty> : (
            <table className="table"><tbody>{d.expiring.slice(0, 10).map((u: any) => <tr key={u.id}><td className="mono">{u.unit_no}</td><td>{bloodLabel(u.blood_group)} · {BLOOD_COMPONENTS[u.component]}</td><td className="warn-text">{fmtDateTime(u.expires_at)}</td></tr>)}</tbody></table>
          )}
        </Card>
        <Card title={tr("Today's donor appointments")} pad={false}>
          {!d.todayAppointments.length ? <Empty>{tr("No appointments today.")}</Empty> : (
            <table className="table"><tbody>{d.todayAppointments.map((a: any) => <tr key={a.id}><td>{fmtDateTime(a.slot_at)}</td><td>{a.name}</td><td>{bloodLabel(a.blood_group)}</td><td className="mono">{a.donor_no}</td></tr>)}</tbody></table>
          )}
        </Card>
      </div>
      <Card title={tr("Last 12 months: collected vs issued")}>
        <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
          {d.monthly.map((m: any) => (
            <div key={m.month} className="hbar" style={{ gridTemplateColumns: '64px 1fr 96px' }}>
              <span className="muted">{new Date(`${m.month}-01`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })}</span>
              <div className="bar"><span style={{ width: `${(m.collected / max) * 100}%` }} /></div>
              <span className="mono right">{m.collected} / {m.issued}{m.wasted ? tr(" · {0} lost", m.wasted) : ''}</span>
            </div>
          ))}
        </div>
        <p className="faint" style={{ marginTop: 8 }}>{tr("Bars show donations collected; numbers are collected / units issued, and units lost to expiry or failed tests.")}</p>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ collect, components, screening
function Collect() {
  const [q, setQ] = useState('');
  const [donor, setDonor] = useState<any>(null);
  const found = useAsync(() => (q.trim().length >= 3 ? api.get<any[]>(`/blood/bank/donors?q=${encodeURIComponent(q.trim())}`) : Promise.resolve([])), [q]);
  const recent = useAsync(() => api.get<any[]>('/blood/bank/donations'), []);
  const [f, setF] = useState({ type: 'WHOLE_BLOOD', volumeMl: '350', bagNo: '', hb: '', weightKg: '', systolic: '', diastolic: '', pulse: '', tempC: '36.8', donationMode: 'VOLUNTARY' });
  const [group, setGroup] = useState<any>(null);
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const rules = useAsync(() => api.get<any>('/blood/public/rules'), []);
  const [screen, setScreen] = useState<any>(null);
  const { busy, run } = useAction();
  const collect = async () => {
    const r = await run(() => api.post('/blood/bank/donations', {
      donorId: donor.id, type: f.type, volumeMl: Number(f.volumeMl), bagNo: f.bagNo, answers, donationMode: f.donationMode,
      preScreening: { hb: Number(f.hb), weightKg: Number(f.weightKg), systolic: Number(f.systolic), diastolic: Number(f.diastolic), pulse: Number(f.pulse), tempC: Number(f.tempC) },
    }), tr("Donation recorded with an ISBT 128 number and held in quarantine until tested and grouped"));
    if (r) {
      setDonor(null);
      setQ('');
      setAnswers({});
      await recent.reload();
    }
  };
  return (
    <div className="grid cols-2">
      <div className="stack">
        <Card title={tr("1. Find the donor")}>
          <Field label={tr("Donor ID, mobile number or name")}><input className="input" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
          <div className="stack" style={{ '--gap': '4px', marginTop: 8 } as React.CSSProperties}>
            {(found.data ?? []).map((d) => (
              <button key={d.id} className={`btn sm ${donor?.id === d.id ? 'primary' : ''}`} style={{ justifyContent: 'space-between', height: 'auto', padding: '8px 12px' }} onClick={() => { setDonor(d); setF((x) => ({ ...x, weightKg: String(d.weight_kg ?? '') })); }}>
                <span>{d.name} · {bloodLabel(d.blood_group)} · {d.donor_no}</span>
                <Badge tone={d.eligibility.eligible ? 'ok' : 'danger'}>{d.eligibility.eligible ? tr("Eligible") : d.permanent_deferral ? tr("Deferred") : tr("From {0}", d.eligibility.nextEligibleDate ?? '—')}</Badge>
              </button>
            ))}
          </div>
        </Card>
        {donor && (
          <Card title={tr("2. Health check: {0}", donor.name)}>
            {!donor.eligibility.eligible && <div className="alert-box error" style={{ marginBottom: 8 }}>{donor.permanent_deferral ? tr("This donor is permanently deferred. Do not collect. Refer for confidential counselling if they ask.") : donor.eligibility.reasons.map((r: string) => trs(r)).join(' · ')}</div>}
            <div className="form-grid">
              <Field label={tr("Donation type")}><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value, volumeMl: e.target.value === 'WHOLE_BLOOD' ? '350' : '250' })}><option value="WHOLE_BLOOD">{tr("Whole blood")}</option><option value="PLATELET_APHERESIS">{tr("Platelet apheresis")}</option><option value="PLASMA_APHERESIS">{tr("Plasma apheresis")}</option></select></Field>
              <Field label={tr("Volume (ml)")}><select className="input" value={f.volumeMl} onChange={(e) => setF({ ...f, volumeMl: e.target.value })}>{(f.type === 'WHOLE_BLOOD' ? ['350', '450'] : ['250', '500']).map((v) => <option key={v}>{v}</option>)}</select></Field>
              <Field label={tr("Bag number")}><input className="input mono" value={f.bagNo} onChange={(e) => setF({ ...f, bagNo: e.target.value })} /></Field>
              <Field label={tr("Haemoglobin (g/dL)")}><input className="input" type="number" step="0.1" value={f.hb} onChange={(e) => setF({ ...f, hb: e.target.value })} /></Field>
              <Field label={tr("Weight (kg)")}><input className="input" type="number" value={f.weightKg} onChange={(e) => setF({ ...f, weightKg: e.target.value })} /></Field>
              <Field label={tr("BP systolic")}><input className="input" type="number" value={f.systolic} onChange={(e) => setF({ ...f, systolic: e.target.value })} /></Field>
              <Field label={tr("BP diastolic")}><input className="input" type="number" value={f.diastolic} onChange={(e) => setF({ ...f, diastolic: e.target.value })} /></Field>
              <Field label={tr("Pulse")}><input className="input" type="number" value={f.pulse} onChange={(e) => setF({ ...f, pulse: e.target.value })} /></Field>
              <Field label={tr("Temperature (°C)")}><input className="input" type="number" step="0.1" value={f.tempC} onChange={(e) => setF({ ...f, tempC: e.target.value })} /></Field>
              <Field label={tr("Donation")}><select className="input" value={f.donationMode} onChange={(e) => setF({ ...f, donationMode: e.target.value })}><option value="VOLUNTARY">{tr("Voluntary")}</option><option value="REPLACEMENT">{tr("Replacement (for a relative)")}</option></select></Field>
            </div>
            <details style={{ marginTop: 8 }}>
              <summary className="small" style={{ cursor: 'pointer' }}>{tr("Donor questionnaire")}</summary>
              <div className="stack" style={{ '--gap': '4px', marginTop: 8 } as React.CSSProperties}>
                {Object.entries(rules.data?.questions ?? {}).map(([k, v]: [string, any]) => <label key={k} className="check"><input type="checkbox" checked={!!answers[k]} onChange={(e) => setAnswers({ ...answers, [k]: e.target.checked })} /> {v.q}</label>)}
              </div>
            </details>
            <button className="btn primary" style={{ marginTop: 12 }} disabled={busy || !f.bagNo || !f.hb || !f.systolic || !f.diastolic || !f.pulse} onClick={collect}>{tr("Record collection")}</button>
          </Card>
        )}
      </div>
      <Card title={tr("3. Recent donations: components and screening")} pad={false}>
        {recent.loading ? <Loading /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{tr("Donation")}</th><th>{tr("Donor")}</th><th>{tr("Status")}</th><th /></tr></thead>
              <tbody>
                {(recent.data ?? []).slice(0, 25).map((d) => (
                  <tr key={d.id}>
                    <td className="mono">{d.din ? `${d.din.slice(0, 5)} ${d.din.slice(5, 7)} ${d.din.slice(7)}` : d.donation_no}<div className="faint">{fmtDateTime(d.collected_at)} · {title(d.type)}{d.donation_mode === 'REPLACEMENT' ? tr(" · replacement") : ''}</div></td>
                    <td>{d.donor_name}<div className="faint">{d.grouping?.group ? tr("{0} (lab)", bloodLabel(d.grouping.group)) : tr("{0} (record)", bloodLabel(d.blood_group))}</div></td>
                    <td>
                      {d.status === 'QUARANTINE' ? (
                        d.grouping?.discrepancy || d.hold_reason ? <Badge tone="danger">{tr("On hold")}</Badge> : <Badge status="PENDING">{!d.screened && !d.grouping?.group ? tr("Awaiting tests and grouping") : !d.screened ? tr("Awaiting infection tests") : tr("Awaiting grouping")}</Badge>
                      ) : <Badge status={d.status === 'RELEASED' ? 'ACTIVE' : 'DISCARDED'}>{d.status === 'RELEASED' ? tr("Released") : tr("Discarded")}</Badge>}
                      <div className="faint">{d.grouping?.discrepancy ?? ((d.units ?? []).map((u: any) => u.component).join(', ') || tr("No components yet"))}</div>
                    </td>
                    <td className="right nowrap">
                      {d.type === 'WHOLE_BLOOD' && !(d.units ?? []).length && <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api.post(`/blood/bank/donations/${d.id}/components`, { components: ['PRBC', 'FFP', 'PLATELETS'] }), tr("Separated into red cells, plasma and platelets"))) recent.reload(); }}>{tr("Separate")}</button>}{' '}
                      {d.status === 'QUARANTINE' && !d.grouping?.group && <button className="btn sm" onClick={() => setGroup(d)}>{tr("Grouping")}</button>}{' '}
                      {d.status === 'QUARANTINE' && !d.screened && <button className="btn sm primary" onClick={() => setScreen(d)}>{tr("Enter tests")}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {screen && <Screening d={screen} onClose={() => setScreen(null)} onDone={() => { setScreen(null); recent.reload(); }} />}
      {group && <GroupingModal d={group} onClose={() => { setGroup(null); recent.reload(); }} onDone={() => recent.reload()} />}
    </div>
  );
}

function Screening({ d, onClose, onDone }: { d: any; onClose: () => void; onDone: () => void }) {
  const [r, setR] = useState<Record<string, string>>(Object.fromEntries(TTI.map((t) => [t, 'NONREACTIVE'])));
  const { busy, run } = useAction();
  const reactive = Object.values(r).includes('REACTIVE');
  return (
    <Modal open onClose={onClose} title={tr("Mandatory screening · {0}", d.donation_no)} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className={`btn ${reactive ? 'danger' : 'primary'}`} disabled={busy} onClick={async () => { const x = await run(() => api.post(`/blood/bank/donations/${d.id}/screening`, r), reactive ? tr("Units discarded, donor confidentially deferred, lookback started") : tr("Infection tests recorded")); if (x) onDone(); }}>{reactive ? tr("Discard and defer donor") : tr("Release units")}</button></>}>
      <div className="stack">
        {TTI.map((t) => (
          <div key={t} className="row between">
            <span>{({ hiv: 'HIV 1 and 2', hbv: 'Hepatitis B (HBsAg)', hcv: 'Hepatitis C', syphilis: 'Syphilis', malaria: 'Malaria' } as Record<string, string>)[t]}</span>
            <select className="input" style={{ width: 180 }} value={r[t]} onChange={(e) => setR({ ...r, [t]: e.target.value })}><option value="NONREACTIVE">{tr("Non reactive")}</option><option value="REACTIVE">{tr("Reactive")}</option></select>
          </div>
        ))}
        {reactive && <div className="alert-box error">{tr("A reactive result discards every unit from this donation, permanently defers the donor and opens a lookback on their donations in the past year. The donor is asked to contact the centre; the reason is never shown to other staff.")}</div>}
        {!reactive && <p className="faint">{tr("Units are released when the blood group is also confirmed.")}</p>}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ inventory
function Inventory() {
  const { can } = useAuth();
  const [f, setF] = useState({ status: 'AVAILABLE', group: '', component: '' });
  const q = useAsync(() => api.get<any[]>(`/blood/bank/inventory?status=${f.status}${f.group ? `&group=${encodeURIComponent(f.group)}` : ''}${f.component ? `&component=${f.component}` : ''}`), [f.status, f.group, f.component]);
  const { busy, run } = useAction();
  return (
    <Card title={tr("Units")} pad={false} actions={
      <div className="row">
        <select className="input" aria-label={tr("Status")} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{['AVAILABLE', 'QUARANTINE', 'IN_TRANSIT', 'ISSUED', 'EXPIRED', 'DISCARDED', 'RECALLED'].map((s) => <option key={s} value={s}>{title(s)}</option>)}</select>
        <select className="input" aria-label={tr("Group")} value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })}><option value="">{tr("All groups")}</option>{BLOOD_GROUPS_EXT.map((g) => <option key={g} value={g}>{bloodLabel(g)}</option>)}</select>
        <select className="input" aria-label={tr("Component")} value={f.component} onChange={(e) => setF({ ...f, component: e.target.value })}><option value="">{tr("All components")}</option>{Object.entries(BLOOD_COMPONENTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div>
    }>
      {q.loading ? <Loading /> : !q.data?.length ? <Empty>{tr("No units match these filters.")}</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{tr("Unit")}</th><th>{tr("Group")}</th><th>{tr("Component")}</th><th>{tr("Volume")}</th><th>{tr("Expires")}</th><th>{tr("Centre")}</th><th /></tr></thead>
            <tbody>
              {q.data.map((u) => {
                const hours = (new Date(u.expires_at).getTime() - Date.now()) / 3_600_000;
                return (
                  <tr key={u.id}>
                    <td className="mono">{u.unit_no}{u.din && <div className="faint">DIN {u.din}</div>}</td>
                    <td>{bloodLabel(u.blood_group)}</td>
                    <td>{BLOOD_COMPONENTS[u.component] ?? u.component} {u.irradiated_at && <Badge tone="info">{tr("Irradiated")}</Badge>} {u.leukoreduced && <Badge tone="info">LR</Badge>}{(u.hold_reason || u.discard_reason) && <div className="faint small">{u.hold_reason ?? u.discard_reason}</div>}</td>
                    <td>{trn("{0} ml", { 0: u.volume_ml })}</td>
                    <td className={hours < 72 && f.status === 'AVAILABLE' ? 'warn-text' : ''}>{fmtDate(u.expires_at)}</td>
                    <td className="small">{u.bank_name}</td>
                    <td className="right nowrap">
                      {can('BLOOD_BANK_OFFICER') && u.status === 'AVAILABLE' && u.din && <a className="btn sm" href={`/api/blood/bank/units/${u.id}/label.pdf`} target="_blank" rel="noreferrer">{tr("Label")}</a>}{' '}
                      {can('BLOOD_BANK_OFFICER') && u.status === 'AVAILABLE' && !u.irradiated_at && !['FFP', 'CRYO'].includes(u.component) && <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api.post(`/blood/bank/units/${u.id}/process`, { process: 'IRRADIATE' }), tr("Irradiated; expiry updated"))) q.reload(); }}>{tr("Irradiate")}</button>}{' '}
                      {can('BLOOD_BANK_OFFICER') && u.status === 'AVAILABLE' && !u.leukoreduced && !['FFP', 'CRYO'].includes(u.component) && <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api.post(`/blood/bank/units/${u.id}/process`, { process: 'LEUKOREDUCE' }), tr("Leukoreduced"))) q.reload(); }}>{tr("Leukoreduce")}</button>}{' '}
                      {can('BLOOD_BANK_OFFICER') && ['AVAILABLE', 'QUARANTINE'].includes(u.status) && <button className="btn sm" disabled={busy} onClick={async () => { const reason = window.prompt(tr("Reason for discarding this unit (for example: bag leak, haemolysis, clots)")); if (reason && reason.length >= 5 && (await run(() => api.post(`/blood/bank/units/${u.id}/discard`, { reason }), tr("Unit discarded")))) q.reload(); }}>{tr("Discard")}</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ requests
function Requests() {
  const { can } = useAuth();
  const isBank = can('BLOOD_BANK_OFFICER');
  const canRequest = can('TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'HOSPITAL_ADMIN');
  const q = useAsync(() => api.get<any[]>('/blood/requests'), []);
  useLiveRefresh(q.reload);
  const [issue, setIssue] = useState<any>(null);
  const [create, setCreate] = useState(false);
  const [units, setUnits] = useState<any>(null);
  const { busy, run } = useAction();
  return (
    <>
      <Card title={tr("Requests")} pad={false} actions={canRequest && <button className="btn sm primary" onClick={() => setCreate(true)}>{tr("Request blood")}</button>}>
        {q.loading ? <Loading /> : !q.data?.length ? <Empty>{tr("No blood requests yet.")}</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{tr("Request")}</th><th>{tr("Patient")}</th><th>{tr("Need")}</th><th>{tr("Urgency")}</th><th>{tr("Status")}</th><th /></tr></thead>
              <tbody>
                {q.data.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.request_no}<div className="faint">{r.hospital_name} · {fmtDateTime(r.created_at)}</div></td>
                    <td>{r.patient_ref}<div className="faint">{r.indication}</div></td>
                    <td>{r.units} × {BLOOD_COMPONENTS[r.component] ?? r.component}<div className="faint">{trn("for {0} · {1} issued", { 0: bloodLabel(r.patient_blood_group), 1: r.units_issued })}{r.units_returned ? tr(" · {0} returned", r.units_returned) : ''}</div>{(r.special_requirements ?? []).map((x: string) => <Badge key={x} tone="info">{REQ_LABEL[x] ?? x}</Badge>)}</td>
                    <td><Badge tone={r.urgency === 'EMERGENCY' ? 'danger' : r.urgency === 'URGENT' ? 'warn' : ''}>{title(r.urgency)}</Badge>{r.emergency_release && <div className="small warn-text">{tr("Uncrossmatched release")}{r.emergency_authorised_by ? tr(" by {0}", r.emergency_authorised_by) : ''}</div>}{r.crossmatch_pending && <div><Badge tone="danger">{tr("Crossmatch pending")}</Badge></div>}</td>
                    <td><Badge status={r.status === 'ISSUED' ? 'ACTIVE' : r.status === 'PENDING' || r.status === 'PARTIAL' ? 'PENDING' : 'CANCELLED'}>{title(r.status)}</Badge></td>
                    <td className="right nowrap">
                      {isBank && r.crossmatch_pending && <><button className="btn sm danger" disabled={busy} onClick={async () => { const ok = window.confirm(tr("Is the crossmatch on the patient sample COMPATIBLE?\n\nOK = compatible. Cancel = incompatible (the hospital is told to stop the transfusion).")); const notes = ok ? undefined : window.prompt(tr("What was found (for example: anti-K detected)")) ?? undefined; if (await run(() => api.post(`/blood/requests/${r.id}/post-crossmatch`, { result: ok ? 'COMPATIBLE' : 'INCOMPATIBLE', notes }), ok ? tr("Crossmatch compatible") : tr("Hospital alerted to stop the transfusion"))) q.reload(); }}>{tr("Record crossmatch")}</button>{' '}</>}
                      {r.units_issued > 0 && <button className="btn sm" onClick={() => setUnits(r)}>{tr("Units")}</button>}{' '}
                      {isBank && ['PENDING', 'PARTIAL'].includes(r.status) && <button className="btn sm primary" onClick={() => setIssue(r)}>{tr("Issue units")}</button>}{' '}
                      {['PENDING', 'PARTIAL'].includes(r.status) && (isBank || canRequest) && (
                        <button className="btn sm" disabled={busy} onClick={async () => { const notes = window.prompt(isBank ? tr("Reason for rejecting") : tr("Reason for cancelling")); if (notes && notes.length >= 3 && (await run(() => api.post(`/blood/requests/${r.id}/close`, { status: isBank ? 'REJECTED' : 'CANCELLED', notes })))) q.reload(); }}>{isBank ? tr("Reject") : tr("Cancel")}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {issue && <Issue r={issue} onClose={() => setIssue(null)} onDone={() => { setIssue(null); q.reload(); }} />}
      {create && <NewRequest onClose={() => setCreate(false)} onDone={() => { setCreate(false); q.reload(); }} />}
      {units && <UnitsModal r={units} onClose={() => { setUnits(null); q.reload(); }} />}
    </>
  );
}

function Issue({ r, onClose, onDone }: { r: any; onClose: () => void; onDone: () => void }) {
  const redCells = r.component === 'PRBC' || r.component === 'WHOLE_BLOOD';
  const canEmergency = redCells && r.urgency === 'EMERGENCY';
  const [em, setEm] = useState({ on: false, authorisedBy: '', groupConfirmed: false });
  const units = useAsync(() => api.get<any[]>(`/blood/requests/${r.id}/compatible${em.on ? `?emergency=1&groupConfirmed=${em.groupConfirmed ? 1 : 0}` : ''}`), [r.id, em.on, em.groupConfirmed]);
  const [sel, setSel] = useState<string[]>([]);
  const [xm, setXm] = useState(redCells ? 'COMPATIBLE' : 'NOT_REQUIRED');
  const { busy, run } = useAction();
  const need = r.units - r.units_issued;
  return (
    <Modal open wide onClose={onClose} title={tr("Issue {0} for {1} ({2})", BLOOD_COMPONENTS[r.component], r.patient_ref, bloodLabel(r.patient_blood_group))} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || !sel.length || (em.on && em.authorisedBy.length < 3)} onClick={async () => { if (await run(() => api.post(`/blood/requests/${r.id}/issue`, em.on ? { unitIds: sel, crossmatch: 'EMERGENCY_UNCROSSMATCHED', emergency: { authorisedBy: em.authorisedBy, groupConfirmed: em.groupConfirmed } } : { unitIds: sel, crossmatch: xm }), em.on ? tr("{0} unit(s) released uncrossmatched; complete the crossmatch now", sel.length) : tr("{0} unit(s) issued", sel.length))) onDone(); }}>{em.on ? tr("Release uncrossmatched") : tr("Issue {0} unit(s)", sel.length)}</button></>}>
      <div className="stack">
        {canEmergency && (
          <div className="alert-box warn stack" style={{ '--gap': '8px' } as React.CSSProperties}>
            <label className="check"><input type="checkbox" checked={em.on} onChange={(e) => { setEm({ ...em, on: e.target.checked }); setSel([]); }} />{" "}{trn("{0} (patient bleeding, cannot wait)", { 0: <strong>{tr("Emergency release without crossmatch")}</strong> })}</label>
            {em.on && <>
              <Field label={tr("Authorising doctor")}><input className="input" value={em.authorisedBy} onChange={(e) => setEm({ ...em, authorisedBy: e.target.value })} /></Field>
              <label className="check"><input type="checkbox" checked={em.groupConfirmed} onChange={(e) => { setEm({ ...em, groupConfirmed: e.target.checked }); setSel([]); }} />{" "}{tr("Patient group confirmed on a current sample (otherwise O negative only)")}</label>
            </>}
          </div>
        )}
        {(r.special_requirements ?? []).length > 0 && <p className="small">{trn("Patient needs: {0}. Only matching units are listed.", { 0: (r.special_requirements ?? []).map((x: string) => REQ_LABEL[x] ?? x).join(', ') })}</p>}
        <p className="muted">{trn("Only compatible, unexpired units are listed: identical group first, then nearest expiry. {0} more unit(s) needed.", { 0: need })}</p>
        {units.loading ? <Loading /> : !units.data?.length ? <div className="alert-box warn">{tr("No compatible units in stock. Consider an emergency appeal or ask another blood centre.")}</div> : (
          <table className="table"><tbody>{units.data.map((u) => (
            <tr key={u.id}>
              <td style={{ width: 32 }}><input type="checkbox" aria-label={tr("Select {0}", u.unit_no)} checked={sel.includes(u.id)} disabled={!sel.includes(u.id) && sel.length >= need} onChange={(e) => setSel(e.target.checked ? [...sel, u.id] : sel.filter((x) => x !== u.id))} /></td>
              <td className="mono">{u.unit_no}</td><td>{bloodLabel(u.blood_group)} {u.irradiated_at && <Badge tone="info">{tr("Irr")}</Badge>} {u.leukoreduced && <Badge tone="info">LR</Badge>}</td><td>{trn("expires {0}", { 0: fmtDateTime(u.expires_at) })}</td>
            </tr>
          ))}</tbody></table>
        )}
        {!em.on && <Field label={tr("Crossmatch")}><select className="input" value={xm} onChange={(e) => setXm(e.target.value)}><option value="COMPATIBLE">{tr("Crossmatch compatible")}</option><option value="NOT_REQUIRED">{tr("Not required (plasma, platelets, cryo)")}</option></select></Field>}
      </div>
    </Modal>
  );
}

function NewRequest({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ patientRef: '', patientBloodGroup: 'O+', component: 'PRBC', units: '1', urgency: 'ROUTINE', indication: '', specialRequirements: [] as string[] });
  const toggle = (k: string) => setF({ ...f, specialRequirements: f.specialRequirements.includes(k) ? f.specialRequirements.filter((x) => x !== k) : [...f.specialRequirements, k] });
  const { busy, run } = useAction();
  return (
    <Modal open onClose={onClose} title={tr("Request blood")} footer={<><button className="btn" onClick={onClose}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || f.patientRef.length < 2 || f.indication.length < 3} onClick={async () => { if (await run(() => api.post('/blood/requests', { ...f, units: Number(f.units) }), tr("Request sent to blood centres"))) onDone(); }}>{tr("Send request")}</button></>}>
      <div className="form-grid">
        <Field label={tr("Patient reference (IP number)")}><input className="input" value={f.patientRef} onChange={(e) => setF({ ...f, patientRef: e.target.value })} /></Field>
        <Field label={tr("Patient blood group")}><select className="input" value={f.patientBloodGroup} onChange={(e) => setF({ ...f, patientBloodGroup: e.target.value })}>{BLOOD_GROUPS_EXT.map((g) => <option key={g} value={g}>{bloodLabel(g)}</option>)}</select></Field>
        <Field label={tr("Component")}><select className="input" value={f.component} onChange={(e) => setF({ ...f, component: e.target.value })}>{Object.entries(BLOOD_COMPONENTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label={tr("Units")}><input className="input" type="number" min={1} max={20} value={f.units} onChange={(e) => setF({ ...f, units: e.target.value })} /></Field>
        <Field label={tr("Urgency")}><select className="input" value={f.urgency} onChange={(e) => setF({ ...f, urgency: e.target.value })}><option value="ROUTINE">{tr("Routine")}</option><option value="URGENT">{tr("Urgent")}</option><option value="EMERGENCY">{tr("Emergency")}</option></select></Field>
        <Field label={tr("Clinical indication")}><input className="input" value={f.indication} onChange={(e) => setF({ ...f, indication: e.target.value })} /></Field>
      </div>
      <fieldset className="quiz" style={{ marginTop: 8 }}>
        <legend>{tr("Special requirements")}</legend>
        <label className="check"><input type="checkbox" checked={f.specialRequirements.includes('IRRADIATED')} onChange={() => toggle('IRRADIATED')} />{" "}{tr("Irradiated (stem cell or bone marrow transplant, intrauterine transfusion, blood from a relative)")}</label>
        <label className="check"><input type="checkbox" checked={f.specialRequirements.includes('LEUKOREDUCED')} onChange={() => toggle('LEUKOREDUCED')} />{" "}{tr("Leukoreduced (regular transfusions, previous febrile reactions, transplant candidates)")}</label>
      </fieldset>
    </Modal>
  );
}

// ------------------------------------------------------------------ camps
function Camps() {
  const { can } = useAuth();
  const q = useAsync(() => api.get<any[]>('/blood/bank/camps'), []);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ title: '', organiser: '', venue: '', district: '', date: '', from: '09:00', to: '16:00', capacity: '120' });
  const { busy, run } = useAction();
  const save = async () => {
    const r = await run(() => api.post('/blood/bank/camps', { title: f.title, organiser: f.organiser || undefined, venue: f.venue, district: f.district, startsAt: new Date(`${f.date}T${f.from}`).toISOString(), endsAt: new Date(`${f.date}T${f.to}`).toISOString(), capacity: Number(f.capacity) }), tr("Camp scheduled and listed publicly"));
    if (r) { setOpen(false); q.reload(); }
  };
  return (
    <>
      <Card title={tr("Donation camps")} pad={false} actions={can('BLOOD_BANK_OFFICER') && <button className="btn sm primary" onClick={() => setOpen(true)}>{tr("Schedule a camp")}</button>}>
        {q.loading ? <Loading /> : !q.data?.length ? <Empty>{tr("No camps yet.")}</Empty> : (
          <table className="table"><thead><tr><th>{tr("Camp")}</th><th>{tr("When")}</th><th>{tr("Booked")}</th><th>{tr("Collected")}</th><th>{tr("Status")}</th><th /></tr></thead>
            <tbody>{q.data.map((c) => (
              <tr key={c.id}>
                <td>{c.title}<div className="faint">{c.venue}, {c.district}{c.organiser ? ` · ${c.organiser}` : ''}</div></td>
                <td>{fmtDateTime(c.starts_at)}</td><td>{c.booked} / {c.capacity}</td><td>{c.collected}</td>
                <td><Badge status={c.status === 'SCHEDULED' ? 'PENDING' : c.status === 'COMPLETED' ? 'ACTIVE' : 'CANCELLED'}>{title(c.status)}</Badge></td>
                <td className="right nowrap">{can('BLOOD_BANK_OFFICER') && c.status === 'SCHEDULED' && <><button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api.post(`/blood/bank/camps/${c.id}/status`, { status: 'COMPLETED' }))) q.reload(); }}>{tr("Complete")}</button> <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api.post(`/blood/bank/camps/${c.id}/status`, { status: 'CANCELLED' }), tr("Camp cancelled; booked donors were released"))) q.reload(); }}>{tr("Cancel")}</button></>}</td>
              </tr>
            ))}</tbody></table>
        )}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={tr("Schedule a donation camp")} footer={<><button className="btn" onClick={() => setOpen(false)}>{tr("Cancel")}</button><button className="btn primary" disabled={busy || !f.title || !f.venue || !f.district || !f.date} onClick={save}>{tr("Schedule")}</button></>}>
        <div className="form-grid">
          <Field label={tr("Title")}><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label={tr("Organiser")}><input className="input" value={f.organiser} onChange={(e) => setF({ ...f, organiser: e.target.value })} /></Field>
          <Field label={tr("Venue")}><input className="input" value={f.venue} onChange={(e) => setF({ ...f, venue: e.target.value })} /></Field>
          <Field label={tr("District")}><input className="input" value={f.district} onChange={(e) => setF({ ...f, district: e.target.value })} /></Field>
          <Field label={tr("Date")}><input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label={tr("From")}><input className="input" type="time" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label={tr("To")}><input className="input" type="time" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          <Field label={tr("Capacity")}><input className="input" type="number" min={10} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
        </div>
      </Modal>
    </>
  );
}

// ------------------------------------------------------------------ appeals
function Appeals() {
  const { can } = useAuth();
  const q = useAsync(() => api.get<any[]>('/blood/bank/appeals'), []);
  useLiveRefresh(q.reload);
  const [f, setF] = useState({ bloodGroup: 'O-', unitsNeeded: '2', district: '', message: '' });
  const { busy, run } = useAction();
  return (
    <div className="grid cols-2">
      {can('BLOOD_BANK_OFFICER') && (
        <Card title={tr("Send an emergency appeal")}>
          <p className="muted small" style={{ marginBottom: 8 }}>{tr("Notifies eligible donors of every compatible group in the district by app and SMS. Bombay group appeals go state wide.")}</p>
          <div className="form-grid">
            <Field label={tr("Blood group needed")}><select className="input" value={f.bloodGroup} onChange={(e) => setF({ ...f, bloodGroup: e.target.value })}>{BLOOD_GROUPS_EXT.map((g) => <option key={g} value={g}>{bloodLabel(g)}</option>)}</select></Field>
            <Field label={tr("Units")}><input className="input" type="number" min={1} value={f.unitsNeeded} onChange={(e) => setF({ ...f, unitsNeeded: e.target.value })} /></Field>
            <Field label={tr("District")}><input className="input" value={f.district} onChange={(e) => setF({ ...f, district: e.target.value })} /></Field>
          </div>
          <Field label={tr("Message to donors")}><textarea className="input" value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} placeholder={tr("Explain the need without patient details")} /></Field>
          <button className="btn primary" style={{ marginTop: 8 }} disabled={busy || f.district.length < 2 || f.message.length < 10} onClick={async () => { const r = await run(() => api.post('/blood/bank/appeals', { ...f, unitsNeeded: Number(f.unitsNeeded) })); if (r) { q.reload(); } }}>{tr("Send appeal")}</button>
        </Card>
      )}
      <Card title={tr("Appeals")} pad={false}>
        {q.loading ? <Loading /> : !q.data?.length ? <Empty>{tr("No appeals sent.")}</Empty> : (
          <table className="table"><tbody>{q.data.map((a) => (
            <tr key={a.id}>
              <td><strong>{bloodLabel(a.blood_group)}</strong> × {a.units_needed}<div className="faint">{a.district} · {fmtDateTime(a.created_at)}</div></td>
              <td>{trn("{0} notified · {1} coming", { 0: a.notified, 1: <strong>{a.coming}</strong> })}</td>
              <td><Badge status={a.status === 'OPEN' ? 'PENDING' : 'CLOSED'}>{title(a.status)}</Badge></td>
              <td className="right">{can('BLOOD_BANK_OFFICER') && a.status === 'OPEN' && <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api.post(`/blood/bank/appeals/${a.id}/close`, {}), tr("Appeal closed"))) q.reload(); }}>{tr("Close")}</button>}</td>
            </tr>
          ))}</tbody></table>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ haemovigilance
function Reactions() {
  const { can } = useAuth();
  const q = useAsync(() => api.get<any[]>('/blood/haemovigilance'), []);
  const [f, setF] = useState({ kind: can('BLOOD_BANK_OFFICER') ? 'DONOR_REACTION' : 'TRANSFUSION_REACTION', severity: 'MILD', unitNo: '', donationNo: '', description: '' });
  const { busy, run } = useAction();
  return (
    <div className="grid cols-2">
      {can('BLOOD_BANK_OFFICER', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'HOSPITAL_ADMIN') && (
        <Card title={tr("Report a reaction (haemovigilance)")}>
          <div className="form-grid">
            <Field label={tr("Type")}><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="DONOR_REACTION">{tr("Donor reaction")}</option><option value="TRANSFUSION_REACTION">{tr("Transfusion reaction")}</option></select></Field>
            <Field label={tr("Severity")}><select className="input" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}><option value="MILD">{tr("Mild")}</option><option value="MODERATE">{tr("Moderate")}</option><option value="SEVERE">{tr("Severe")}</option></select></Field>
            {f.kind === 'TRANSFUSION_REACTION' ? <Field label={tr("Unit number (optional)")}><input className="input mono" value={f.unitNo} onChange={(e) => setF({ ...f, unitNo: e.target.value })} /></Field> : <Field label={tr("Donation number (optional)")}><input className="input mono" value={f.donationNo} onChange={(e) => setF({ ...f, donationNo: e.target.value })} /></Field>}
          </div>
          <Field label={tr("What happened")}><textarea className="input" value={trs(f.description)} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <button className="btn primary" style={{ marginTop: 8 }} disabled={busy || f.description.length < 10} onClick={async () => { if (await run(() => api.post('/blood/haemovigilance', { kind: f.kind, severity: f.severity, description: f.description, unitNo: f.unitNo || undefined, donationNo: f.donationNo || undefined }), tr("Reaction reported"))) { setF({ ...f, description: '', unitNo: '', donationNo: '' }); q.reload(); } }}>{tr("Submit report")}</button>
          <p className="faint" style={{ marginTop: 8 }}>{tr("Severe reactions alert the State authority immediately.")}</p>
        </Card>
      )}
      <Card title={tr("Reports")} pad={false}>
        {q.loading ? <Loading /> : !q.data?.length ? <Empty>{tr("No reactions reported.")}</Empty> : (
          <table className="table"><tbody>{q.data.map((h) => (
            <tr key={h.id}><td><Badge tone={h.severity === 'SEVERE' ? 'danger' : h.severity === 'MODERATE' ? 'warn' : ''}>{title(h.severity)}</Badge></td><td>{title(h.kind)}<div className="faint">{trs(h.description)}</div></td><td className="faint nowrap">{h.org_name}<div>{fmtDate(h.created_at)}</div></td></tr>
          ))}</tbody></table>
        )}
      </Card>
    </div>
  );
}
