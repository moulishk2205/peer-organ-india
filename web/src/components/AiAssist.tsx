import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowClockwise, CheckCircle, MagnifyingGlass, Microphone, MicrophoneSlash, Sparkle, WarningCircle, XCircle } from '@phosphor-icons/react';
import { api } from '../lib/api';
import { fmtDateTime, fmtRelative } from '../lib/format';
import { Badge, Card, Loading, Modal, useAction, useAsync } from './ui';
import { tr, trn, trs, getLang } from '../lib/i18n';

type Finding = { severity: 'ok' | 'warn' | 'error'; text: string };

const SeverityIcon = ({ s }: { s: Finding['severity'] }) =>
  s === 'ok' ? <CheckCircle size={18} weight="fill" className="ok-text" aria-label="OK" /> : s === 'warn' ? <WarningCircle size={18} weight="fill" className="warn-text" aria-label={tr("Check")} /> : <XCircle size={18} weight="fill" className="danger-text" aria-label={tr("Problem")} />;

function Findings({ items }: { items: Finding[] }) {
  return (
    <ul className="findings">
      {items.map((f, i) => (
        <li key={i} className={f.severity}><SeverityIcon s={f.severity} /><span>{trs(f.text)}</span></li>
      ))}
    </ul>
  );
}

/** A small, honest label on every AI result: what produced it. */
export function AiSource({ source, model }: { source: string; model?: string | null }) {
  return source === 'gemini'
    ? <span className="ai-chip" title={model ?? undefined}><Sparkle size={12} weight="fill" aria-hidden />{" "}{tr("Gemini")}</span>
    : <span className="ai-chip rules" title={tr("Generative AI is not configured; rules only")}>{tr("Rules")}</span>;
}

// ===================================================================== 1. ICU notes → donor case form
export type CaseFields = { age?: number | null; sex?: string | null; gcs?: number | null; bloodGroup?: string | null; heightCm?: number | null; weightKg?: number | null; causeOfDeath?: string | null; isMlc?: boolean | null; flags?: string[] };

export function NotesToCase({ onApply }: { onApply: (f: CaseFields, filled: string[]) => void }) {
  const [notes, setNotes] = useState('');
  const [listening, setListening] = useState(false);
  const [result, setResult] = useState<any>(null);
  const rec = useRef<any>(null);
  const { busy, run } = useAction();
  const Speech = typeof window !== 'undefined' ? ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) : null;
  useEffect(() => () => rec.current?.stop?.(), []);

  const toggleMic = () => {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const r = new Speech();
    r.lang = 'en-IN';
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e: any) => {
      const text = Array.from(e.results as ArrayLike<any>).slice(e.resultIndex).map((x: any) => x[0].transcript).join(' ');
      setNotes((n) => `${n}${n && !n.endsWith(' ') ? ' ' : ''}${text}`);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    rec.current = r;
    r.start();
    setListening(true);
  };

  const extract = async () => {
    const r = await run(() => api.post<any>('/ai/extract-case', { notes }));
    if (!r) return;
    setResult(r);
    const filled = Object.entries(r.fields).filter(([k, v]) => k !== 'flags' && v !== null && v !== undefined).map(([k]) => k);
    onApply(r.fields, filled);
  };

  return (
    <Card title={<span className="row" style={{ gap: 8 }}><Sparkle size={18} weight="fill" className="brand-text" aria-hidden />{" "}{tr("Fill from ICU notes")}</span>} className="ai-card">
      <div className="stack">
        <p className="muted small">{tr("Paste or dictate the ICU notes. Names, phone numbers and record numbers are removed before anything is sent. Every value lands in the form below for you to check; nothing is submitted for you.")}</p>
        <div className="notes-box">
          <textarea className="input" rows={5} aria-label={tr("ICU notes")} placeholder={tr("e.g. 34 y/M, RTA last night, diffuse axonal injury. GCS 3 off sedation, pupils fixed. On noradrenaline. B +ve, 70 kg, 172 cm. MLC registered.")} value={notes} onChange={(e) => setNotes(e.target.value)} />
          {Speech && (
            <button type="button" className={`btn sm mic ${listening ? 'live' : ''}`} onClick={toggleMic} aria-pressed={listening} aria-label={listening ? tr("Stop dictation") : tr("Dictate notes")}>
              {listening ? <MicrophoneSlash size={16} aria-hidden /> : <Microphone size={16} aria-hidden />}{listening ? tr("Listening…") : tr("Dictate")}
            </button>
          )}
        </div>
        <div className="row">
          <button type="button" className="btn primary" disabled={busy || notes.trim().length < 10} onClick={extract}><Sparkle size={16} aria-hidden /> {busy ? tr("Reading notes…") : tr("Fill the form")}</button>
          {result && <AiSource source={result.source} model={result.model} />}
        </div>
        {result && (
          <div className="stack" style={{ '--gap': '8px' } as React.CSSProperties}>
            {result.notice && <div className="alert-box info">{result.notice}</div>}
            {result.disagreed?.length > 0 && <div className="alert-box warn">{trn("The AI and the pattern check disagree on {0}. Confirm these against the chart.", { 0: result.disagreed.join(', ') })}</div>}
            {result.fields.flags?.length > 0 && (
              <div>
                <div className="label">{tr("Points for the coordinator")}</div>
                <ul className="findings">{result.fields.flags.map((f: string) => <li key={f} className="warn"><WarningCircle size={18} weight="fill" className="warn-text" aria-hidden /><span>{f}</span></li>)}</ul>
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

// ===================================================================== 2. statutory form checker
export function FormCheckButton({ documentId, label = 'AI check' }: { documentId: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const [r, setR] = useState<any>(null);
  const { busy, run } = useAction();
  const go = async () => {
    setOpen(true);
    setR(null);
    const x = await run(() => api.post<any>('/ai/check-form', { documentId }));
    if (x) setR(x);
  };
  return (
    <>
      <button className="btn sm" onClick={go}><MagnifyingGlass size={14} aria-hidden /> {label}</button>
      <Modal open={open} onClose={() => setOpen(false)} wide title={tr("Form check before verification")}>
        {busy || !r ? <Loading label={tr("Reading the form and the case record…")} /> : (
          <div className="stack" style={{ gap: 16 }}>
            <div className={`alert-box ${r.summary.startsWith('No problems') ? 'info' : 'error'}`}><strong>{trs(r.summary)}</strong></div>
            <div>
              <div className="label">{tr("The case record")}</div>
              <Findings items={r.record} />
            </div>
            <div>
              <div className="label row" style={{ gap: 8 }}>{trn("What is written on the form {0}", { 0: r.reading.read && <AiSource source="gemini" model={r.reading.model} /> })}</div>
              {r.reading.read ? (r.reading.findings.length ? <Findings items={r.reading.findings} /> : <p className="faint">{tr("Nothing on the form contradicts the record.")}</p>) : <p className="faint">{trs(r.reading.reason)}</p>}
            </div>
            <p className="faint small">{tr("The checker helps the second person; it does not verify. Open the original and check it yourself before signing.")}</p>
          </div>
        )}
      </Modal>
    </>
  );
}

// ===================================================================== 3. daily briefing
/**
 * The rule-based briefing is written by the server in English. In Tamil, rebuild it from the facts
 * so each line is a whole translated sentence (the AI-written one already arrives in Tamil).
 */
function localBriefing(b: any) {
  if (getLang() === 'en' || b.source !== 'rules' || !Array.isArray(b.facts)) return b;
  const active = b.facts.filter((f: any) => f.n > 0);
  const hour = new Date().getHours();
  const greet = hour < 12 ? tr('Good morning') : hour < 17 ? tr('Good afternoon') : tr('Good evening');
  const first = b.firstName ?? '';
  const urgent = active.filter((f: any) => f.tone === 'danger').length;
  const rest = !active.length ? tr('Nothing needs your attention right now.') : urgent ? tr('{0} urgent item{1} first.', urgent, '') : tr('{0} item{1} to look at.', active.length, '');
  return {
    ...b,
    headline: `${greet}, ${first}. ${rest}`,
    bullets: active.slice(0, 6).map((f: any) => ({ text: `${f.n} ${trs(f.text)}`, link: f.link })),
  };
}

export function Briefing() {
  const q = useAsync(() => api.get<any>(`/ai/briefing?lang=${getLang()}`), []);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      q.setData(await api.get<any>(`/ai/briefing?refresh=1&lang=${getLang()}`));
    } finally {
      setRefreshing(false);
    }
  };
  const b = q.data ? localBriefing(q.data) : null;
  return (
    <section className="briefing" aria-label={tr("Today's briefing")}>
      <div className="briefing-head">
        <span className="briefing-kicker"><Sparkle size={14} weight="fill" aria-hidden />{" "}{tr("Briefing")}</span>
        {b && <AiSource source={b.source} model={b.model} />}
        <span className="grow" />
        {b && <span className="faint small">{trn("Updated {0}", { 0: fmtRelative(b.generatedAt) })}</span>}
        <button className="btn ghost sm" onClick={refresh} disabled={refreshing || q.loading} aria-label={tr("Refresh briefing")}><ArrowClockwise size={16} aria-hidden /></button>
      </div>
      {q.loading || !b ? <div className="skeleton" aria-label={tr("Loading briefing")}><i /><i /></div> : (
        <>
          <p className="briefing-headline">{trs(b.headline)}</p>
          {b.bullets.length > 0 && (
            <ul className="briefing-list">
              {b.bullets.map((x: any) => <li key={trs(x.text)}><Link to={x.link}>{trs(x.text)}</Link></li>)}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

// ===================================================================== 4. blood shortage forecast
const label = (g: string) => g;
function Projection({ now, points, risk }: { now: number; points: number[]; risk: string }) {
  const W = 132;
  const H = 32;
  const vals = [now, ...points];
  const max = Math.max(4, ...vals);
  const pts = vals.map((v, i) => `${(i / 7) * W},${(H - (v / max) * (H - 4) - 2).toFixed(1)}`).join(' ');
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden style={{ display: 'block' }}>
      <polyline points={pts} fill="none" stroke={risk === 'HIGH' ? 'var(--danger)' : risk === 'MEDIUM' ? 'var(--warn)' : 'var(--brand)'} strokeWidth={2} strokeLinejoin="round" />
      <circle cx={W} cy={H - (vals[7] / max) * (H - 4) - 2} r={3} fill={risk === 'HIGH' ? 'var(--danger)' : risk === 'MEDIUM' ? 'var(--warn)' : 'var(--brand)'} />
    </svg>
  );
}

function outlook(g: any) {
  if (g.risk === 'HIGH') return g.stockOutDay === 0 ? tr("Out now") : tr("Runs out in {0} d", g.stockOutDay);
  if (g.risk === 'MEDIUM') {
    if (g.stockOutDay) return tr("May run out by day {0}", g.stockOutDay);
    if (g.belowMinimumDay === 0) return tr("Below minimum ({0})", g.minimum);
    if (g.belowMinimumDay) return tr("Below minimum by day {0}", g.belowMinimumDay);
    return tr("Falling");
  }
  return g.perDayDemand > g.perDaySupply + 0.05 ? tr("Slowly falling") : tr("Steady");
}

export function BloodForecast() {
  const nav = useNavigate();
  const q = useAsync(() => api.get<any>('/blood/bank/forecast'), []);
  if (q.loading) return <Card title={tr("7 day shortage forecast")}><Loading /></Card>;
  if (!q.data) return null;
  const f = q.data;
  const order = { HIGH: 0, MEDIUM: 1, LOW: 2 } as Record<string, number>;
  const groups = [...f.groups].sort((a: any, b: any) => order[a.risk] - order[b.risk]);
  return (
    <Card title={<span className="row" style={{ gap: 8 }}><Sparkle size={18} weight="fill" className="brand-text" aria-hidden />{" "}{tr("7 day red cell forecast")}</span>} actions={<span className="faint small" title={f.method}>{trn("Forecast model · {0}", { 0: fmtDateTime(f.generatedAt) })}</span>} className="ai-card">
      {f.actions.length > 0 && (
        <div className="stack" style={{ '--gap': '8px', marginBottom: 16 } as React.CSSProperties}>
          {f.actions.map((a: any, i: number) => (
            <div key={i} className={`forecast-action ${a.kind.toLowerCase()}`}>
              <span>{trs(a.text)}</span>
              <button className="btn sm primary" onClick={() => nav(`/staff/blood?tab=${a.kind === 'APPEAL' ? 'appeals' : a.kind === 'CAMP' ? 'camps' : 'transfers'}`)}>
                {a.kind === 'APPEAL' ? tr("Send appeal") : a.kind === 'CAMP' ? tr("Plan camp") : tr("Request transfer")}
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="table-wrap">
        <table className="table forecast-table">
          <caption className="sr-only">{tr("Projected red cell units per blood group over the next 7 days")}</caption>
          <thead><tr><th>{tr("Group")}</th><th className="right">{tr("Now")}</th><th>{tr("Next 7 days")}</th><th className="right">{tr("In 7 days")}</th><th className="right">{tr("Use / collect per day")}</th><th>{tr("Outlook")}</th></tr></thead>
          <tbody>
            {groups.map((g: any) => (
              <tr key={g.group}>
                <td><strong>{label(g.group)}</strong></td>
                <td className="right mono">{g.now}</td>
                <td><Projection now={g.now} points={g.projection} risk={g.risk} /></td>
                <td className="right mono">{Math.round(g.projection[6])}</td>
                <td className="right mono small">{g.perDayDemand.toFixed(1)} / {g.perDaySupply.toFixed(1)}</td>
                <td>
                  <Badge tone={g.risk === 'HIGH' ? 'danger' : g.risk === 'MEDIUM' ? 'warn' : 'ok'}>{outlook(g)}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="faint small" style={{ marginTop: 8 }}>{f.method}</p>
    </Card>
  );
}
