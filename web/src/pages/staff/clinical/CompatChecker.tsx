import { useState } from 'react';
import { api } from '../../../lib/api';
import { ORGANS, organLabel, parseHla, pct, title } from '../../../lib/format';
import { Badge, Card, Empty, ErrorBox, Field, HBar, Loading, PageHeader, Tabs, useAction, useAsync } from '../../../components/ui';
import { BloodSelect, HlaFields, num } from './shared';
import { InsightsPanel, type Insight } from '../../../components/Insights';
import { AiReview } from '../../../components/AiReview';
import { tr, trn, trs } from '../../../lib/i18n';

type Check = { rule: string; pass: boolean; detail: string; warn?: boolean; info?: boolean };
type Result = {
  compatible: boolean;
  checks: Check[];
  ai: { probability: number; contributions: { feature: string; value: number; effect: number }[] } | null;
  featureLabels: Record<string, string>;
  route?: { best: { mode: string; distanceKm: number; etaMinutes: number } };
  expectedCitHours?: number;
  recipient?: { registryId: string; hospital: string };
  insights?: Insight[];
};

export default function CompatChecker() {
  const [mode, setMode] = useState<'manual' | 'pair'>('manual');
  const [result, setResult] = useState<Result | null>(null);
  const [req, setReq] = useState<Record<string, unknown> | null>(null);
  const onResult = (r: Result, q: Record<string, unknown>) => { setResult(r); setReq(q); };
  return (
    <>
      <PageHeader
        eyebrow={tr("Decision support")}
        title={tr("AI compatibility checker")}
        sub={tr("Medical rules (ABO, virtual crossmatch, size) decide eligibility. The AI estimates one year graft survival and explains why. It is advisory and contributes only a small, visible, policy capped number of points in allocation.")}
      />
      <Tabs tabs={[['manual', tr("Manual check")], ['pair', tr("Real donor organ × patient")]]} value={mode} onChange={(m) => { setMode(m); setResult(null); setReq(null); }} />
      <div className="grid cols-2">
        <div className="stack">{mode === 'manual' ? <Manual onResult={onResult} /> : <Pair onResult={onResult} />}</div>
        <div className="stack">
          {result ? <><ResultView r={result} /><AiReview request={req} resetKey={JSON.stringify(req)} /></> : <Card><Empty>{tr("Enter details and run a check to see the rule results and AI explanation.")}</Empty></Card>}
          <ModelCard />
        </div>
      </div>
    </>
  );
}

function Manual({ onResult }: { onResult: (r: Result, q: Record<string, unknown>) => void }) {
  const { busy, run } = useAction();
  const [organ, setOrgan] = useState('KIDNEY');
  const [cit, setCit] = useState('8');
  const [d, setD] = useState({ age: '45', sex: 'M', bloodGroup: 'O+', weightKg: '70', heightCm: '170', creatinine: '1.0', diabetes: false, hypertension: false, causeOfDeath: 'Trauma', hcvPositive: false });
  const [dh, setDh] = useState({ A: 'A2, A24', B: 'B35, B51', DR: 'DR15, DR7' });
  const [r, setR] = useState({ age: '40', sex: 'F', bloodGroup: 'B+', weightKg: '62', cpra: '0', unacceptable: '', dialysisYears: '2', diabetes: false, meld: '', prevTransplants: '0' });
  const [rh, setRh] = useState({ A: 'A2, A11', B: 'B35, B44', DR: 'DR15, DR4' });

  const submit = async () => {
    const body = {
      organ,
      citHours: Number(cit || 0),
      donor: { age: Number(d.age), sex: d.sex, bloodGroup: d.bloodGroup, weightKg: num(d.weightKg), heightCm: num(d.heightCm), hla: { A: parseHla(dh.A), B: parseHla(dh.B), DR: parseHla(dh.DR) }, creatinine: num(d.creatinine), diabetes: d.diabetes, hypertension: d.hypertension, causeOfDeath: d.causeOfDeath || undefined, hcvPositive: d.hcvPositive },
      recipient: { age: Number(r.age), sex: r.sex, bloodGroup: r.bloodGroup, weightKg: num(r.weightKg), hla: { A: parseHla(rh.A), B: parseHla(rh.B), DR: parseHla(rh.DR) }, unacceptableAntigens: parseHla(r.unacceptable), cpra: Number(r.cpra || 0), dialysisYears: Number(r.dialysisYears || 0), diabetes: r.diabetes, meld: num(r.meld), prevTransplants: Number(r.prevTransplants || 0) },
    };
    const res = await run(() => api.post<Result>('/compat/check', body));
    if (res) onResult(res, { manual: body });
  };

  return (
    <>
      <Card title={tr("Organ & logistics")}>
        <div className="form-grid">
          <Field label={tr("Organ")}><select className="input" value={organ} onChange={(e) => setOrgan(e.target.value)}>{ORGANS.filter((o) => o !== 'CORNEA').map((o) => <option key={o} value={o}>{title(o)}</option>)}</select></Field>
          <Field label={tr("Expected cold ischaemia (h)")}><input className="input" type="number" min={0} step="0.5" value={cit} onChange={(e) => setCit(e.target.value)} /></Field>
        </div>
      </Card>
      <Card title={tr("Donor")}>
        <div className="stack">
          <div className="form-grid">
            <Field label={tr("Age")}><input className="input" type="number" value={d.age} onChange={(e) => setD({ ...d, age: e.target.value })} /></Field>
            <Field label={tr("Sex")}><select className="input" value={d.sex} onChange={(e) => setD({ ...d, sex: e.target.value })}><option value="M">M</option><option value="F">F</option><option value="O">O</option></select></Field>
            <BloodSelect value={d.bloodGroup} onChange={(v) => setD({ ...d, bloodGroup: v })} />
            <Field label={tr("Weight (kg)")}><input className="input" type="number" value={d.weightKg} onChange={(e) => setD({ ...d, weightKg: e.target.value })} /></Field>
            <Field label={tr("Height (cm)")}><input className="input" type="number" value={d.heightCm} onChange={(e) => setD({ ...d, heightCm: e.target.value })} /></Field>
            <Field label={tr("Creatinine")}><input className="input" type="number" step="0.1" value={d.creatinine} onChange={(e) => setD({ ...d, creatinine: e.target.value })} /></Field>
            <Field label={tr("Cause of death")}><input className="input" value={d.causeOfDeath} onChange={(e) => setD({ ...d, causeOfDeath: e.target.value })} /></Field>
          </div>
          <HlaFields value={dh} onChange={setDh} label={tr("Donor HLA")} />
          <div className="row">
            <label className="check"><input type="checkbox" checked={d.diabetes} onChange={(e) => setD({ ...d, diabetes: e.target.checked })} />{" "}{tr("Diabetes")}</label>
            <label className="check"><input type="checkbox" checked={d.hypertension} onChange={(e) => setD({ ...d, hypertension: e.target.checked })} />{" "}{tr("Hypertension")}</label>
            <label className="check"><input type="checkbox" checked={d.hcvPositive} onChange={(e) => setD({ ...d, hcvPositive: e.target.checked })} />{" "}{tr("HCV positive")}</label>
          </div>
        </div>
      </Card>
      <Card title={tr("Recipient")}>
        <div className="stack">
          <div className="form-grid">
            <Field label={tr("Age")}><input className="input" type="number" value={r.age} onChange={(e) => setR({ ...r, age: e.target.value })} /></Field>
            <Field label={tr("Sex")}><select className="input" value={r.sex} onChange={(e) => setR({ ...r, sex: e.target.value })}><option value="M">M</option><option value="F">F</option><option value="O">O</option></select></Field>
            <BloodSelect value={r.bloodGroup} onChange={(v) => setR({ ...r, bloodGroup: v })} />
            <Field label={tr("Weight (kg)")}><input className="input" type="number" value={r.weightKg} onChange={(e) => setR({ ...r, weightKg: e.target.value })} /></Field>
            <Field label={tr("cPRA (%)")}><input className="input" type="number" min={0} max={100} value={r.cpra} onChange={(e) => setR({ ...r, cpra: e.target.value })} /></Field>
            {organ === 'KIDNEY' || organ === 'PANCREAS' ? (
              <Field label={tr("Years on dialysis")}><input className="input" type="number" step="0.5" value={r.dialysisYears} onChange={(e) => setR({ ...r, dialysisYears: e.target.value })} /></Field>
            ) : null}
            {organ === 'LIVER' && <Field label="MELD"><input className="input" type="number" value={r.meld} onChange={(e) => setR({ ...r, meld: e.target.value })} /></Field>}
            <Field label={tr("Previous transplants")}><input className="input" type="number" min={0} value={r.prevTransplants} onChange={(e) => setR({ ...r, prevTransplants: e.target.value })} /></Field>
          </div>
          <HlaFields value={rh} onChange={setRh} label={tr("Recipient HLA")} />
          <Field label={tr("Unacceptable antigens")} hint={tr("Comma separated, e.g. B51, DR17")}><input className="input mono" value={r.unacceptable} onChange={(e) => setR({ ...r, unacceptable: e.target.value })} /></Field>
          <label className="check"><input type="checkbox" checked={r.diabetes} onChange={(e) => setR({ ...r, diabetes: e.target.checked })} />{" "}{tr("Diabetes")}</label>
          <button className="btn primary" disabled={busy} onClick={submit}>{tr("Run compatibility check")}</button>
        </div>
      </Card>
    </>
  );
}

function Pair({ onResult }: { onResult: (r: Result, q: Record<string, unknown>) => void }) {
  const { busy, run } = useAction();
  const cases = useAsync(() => api.get<any[]>('/cases'), []);
  const [caseId, setCaseId] = useState('');
  const [organId, setOrganId] = useState('');
  const [recipientId, setRecipientId] = useState('');
  const detail = useAsync(() => (caseId ? api.get<any>(`/cases/${caseId}`) : Promise.resolve(null)), [caseId]);
  const organ = (detail.data?.organs ?? []).find((o: any) => o.id === organId);
  const recips = useAsync(() => (organ ? api.get<any[]>(`/recipients?organ=${organ.organ}&status=ACTIVE`) : Promise.resolve([])), [organ?.organ]);

  const open = (cases.data ?? []).filter((c) => !['CLOSED', 'NOT_PROCEEDING'].includes(c.stage) && (c.organs ?? []).length > 0);
  const submit = async () => {
    const res = await run(() => api.post<Result>('/compat/check-pair', { caseOrganId: organId, recipientId }));
    if (res) onResult(res, { caseOrganId: organId, recipientId });
  };
  return (
    <Card title={tr("Choose a donor organ and a waiting list patient")}>
      {cases.loading ? <Loading /> : cases.error ? <ErrorBox error={cases.error} /> : (
        <div className="stack">
          <Field label={tr("Donor case")}>
            <select className="input" value={caseId} onChange={(e) => { setCaseId(e.target.value); setOrganId(''); setRecipientId(''); }}>
              <option value="">{tr("Select…")}</option>
              {open.map((c) => <option key={c.id} value={c.id}>{c.case_no} · {c.hospital_name} · {c.age}{tr("y")}{" "}{c.sex} {c.blood_group ?? ''}</option>)}
            </select>
          </Field>
          {caseId && (detail.loading ? <Loading /> : (
            <Field label={tr("Organ")}>
              <select className="input" value={organId} onChange={(e) => { setOrganId(e.target.value); setRecipientId(''); }}>
                <option value="">{tr("Select…")}</option>
                {(detail.data?.organs ?? []).filter((o: any) => o.organ !== 'CORNEA').map((o: any) => <option key={o.id} value={o.id}>{organLabel(o.organ, o.laterality)} — {title(o.status)}</option>)}
              </select>
            </Field>
          ))}
          {organId && (recips.loading ? <Loading /> : (
            <Field label={tr("Patient")} hint={tr("Only patients you are allowed to see are listed.")}>
              <select className="input" value={recipientId} onChange={(e) => setRecipientId(e.target.value)}>
                <option value="">{tr("Select…")}</option>
                {(recips.data ?? []).map((r) => <option key={r.id} value={r.id}>{r.registry_id} · {r.name} · {r.blood_group} · {r.age}{tr("y")}{r.hospital_name ? ` · ${r.hospital_name}` : ''}</option>)}
              </select>
            </Field>
          ))}
          <button className="btn primary" disabled={busy || !organId || !recipientId} onClick={submit}>{tr("Check this pair")}</button>
          <p className="faint">{tr("Checks are recorded in the audit log.")}</p>
        </div>
      )}
    </Card>
  );
}

function ResultView({ r }: { r: Result }) {
  const max = r.ai ? Math.max(0.01, ...r.ai.contributions.map((c) => Math.abs(c.effect))) : 0.01;
  return (
    <>
      <Card title={tr("Medical rules")} className={r.compatible ? 'accent' : 'alert'}>
        <div className="stack">
          <div className="row">
            <Badge tone={r.compatible ? 'ok' : 'danger'}>{r.compatible ? tr("Eligible on medical rules") : tr("Not eligible")}</Badge>
            {r.recipient && <span className="small muted">{trn("{0} at {1}", { 0: <span className="mono">{r.recipient.registryId}</span>, 1: r.recipient.hospital })}</span>}
          </div>
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {r.checks.map((c) => (
                  <tr key={c.rule}>
                    <td style={{ width: 90 }}><Badge tone={c.info ? 'info' : c.warn ? 'warn' : c.pass ? 'ok' : 'danger'}>{c.info ? tr("Info") : c.warn ? tr("Caution") : c.pass ? tr("Pass") : tr("Fail")}</Badge></td>
                    <td><strong>{c.rule}</strong><div className="faint">{trs(c.detail)}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.route && <p className="small muted">{trn("Fastest route: {0} · {1} km · {2} min · expected cold ischaemia {3} h", { 0: title(r.route.best.mode), 1: r.route.best.distanceKm, 2: r.route.best.etaMinutes, 3: r.expectedCitHours })}</p>}
        </div>
      </Card>
      <InsightsPanel insights={r.insights} title={tr("Insights: possible benefits & risks of this donation")} />
      <Card title={tr("AI: predicted one year graft survival")}>
        {!r.ai ? <p className="muted">{tr("No AI prediction for this organ.")}</p> : (
          <div className="stack">
            <div className="row">
              <div style={{ fontSize: 36, fontWeight: 600 }} className={r.ai.probability >= 0.85 ? 'ok-text' : r.ai.probability >= 0.7 ? 'warn-text' : 'danger-text'}>{pct(r.ai.probability)}</div>
              <span className="faint">{tr("Each bar shows how much a factor moves this estimate compared with an average donor–recipient pair.")}</span>
            </div>
            <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
              {r.ai.contributions.length === 0 && <span className="faint">{tr("No factor moves the estimate noticeably.")}</span>}
              {r.ai.contributions.map((c) => (
                <HBar key={c.feature} label={`${r.featureLabels[c.feature] ?? c.feature} (${Number.isInteger(c.value) ? c.value : c.value.toFixed(2)})`} value={c.effect} max={max} tone={c.effect < 0 ? 'danger' : ''} display={`${c.effect > 0 ? '+' : ''}${(c.effect * 100).toFixed(1)}%`} />
              ))}
            </div>
            {!r.compatible && <div className="alert-box warn small">{tr("The AI estimate is shown for information only; this pair fails a hard medical rule and would not be offered.")}</div>}
          </div>
        )}
      </Card>
    </>
  );
}

function ModelCard() {
  const q = useAsync(() => api.get<any>('/compat/model-card'), []);
  if (q.loading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const m = q.data?.graftSurvival;
  const u = q.data?.nonUtilization;
  if (!m) return <Card title={tr("Model card")}><p className="muted">{tr("Model not loaded on the server.")}</p></Card>;
  const maxShare = Math.max(0.01, ...m.importance.map((i: any) => i.share));
  const labels = Object.fromEntries((m.features as { key: string; label: string }[]).map((f) => [f.key, f.label]));
  return (
    <Card title={tr("Model card")}>
      <div className="stack">
        <div className="alert-box warn small">{trn("{0} {1}. Retrain and validate on NOTTO / SOTTO registry outcomes before giving it weight in live allocation.", { 0: <strong>{tr("Data provenance:")}</strong>, 1: m.data })}</div>
        <div className="grid cols-3">
          <div><div className="label">{tr("Graft model AUC")}</div><div style={{ fontSize: 20, fontWeight: 600 }}>{m.metrics.auc}</div></div>
          <div><div className="label">{tr("Brier score")}</div><div style={{ fontSize: 20, fontWeight: 600 }}>{m.metrics.brier}</div></div>
          <div><div className="label">{tr("Non-use model AUC")}</div><div style={{ fontSize: 20, fontWeight: 600 }}>{u?.metrics?.auc ?? '—'}</div></div>
        </div>
        <p className="faint">{trn("{0} · {1} trees · target: {2} · trained on {3} / tested on {4}. Monotonic constraints keep the model clinically sensible (e.g. older donor age never increases predicted survival).", { 0: m.framework, 1: m.trees, 2: m.target, 3: m.metrics.n_train, 4: m.metrics.n_test })}</p>
        <div>
          <div className="label" style={{ marginBottom: 4 }}>{tr("Top factors (share of model gain)")}</div>
          <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
            {m.importance.filter((i: any) => !i.feature.startsWith('organ_')).slice(0, 8).map((i: any) => <HBar key={i.feature} label={labels[i.feature] ?? i.feature} value={i.share} max={maxShare} display={`${(i.share * 100).toFixed(1)}%`} />)}
          </div>
        </div>
        <details>
          <summary className="small" style={{ cursor: 'pointer' }}>{tr("Calibration (predicted vs observed)")}</summary>
          <table className="table" style={{ marginTop: 4 }}>
            <thead><tr><th>{tr("Bin")}</th><th className="right">{tr("n")}</th><th className="right">{tr("Predicted")}</th><th className="right">{tr("Observed")}</th></tr></thead>
            <tbody>
              {(m.metrics.calibration ?? []).map((c: any) => <tr key={c.bin}><td className="mono">{c.bin}</td><td className="right">{c.n}</td><td className="right mono">{pct(c.predicted)}</td><td className="right mono">{pct(c.observed)}</td></tr>)}
            </tbody>
          </table>
        </details>
      </div>
    </Card>
  );
}
