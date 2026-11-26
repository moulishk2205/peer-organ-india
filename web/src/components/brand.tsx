import { useEffect, useState } from 'react';
import { fmtDate } from '../lib/format';
import { Check, Pause } from '@phosphor-icons/react';
import { tr, trs } from '../lib/i18n';

/**
 * Peer Organ India visual language:
 *  - Organ glyphs: one consistent line icon per organ, used everywhere an organ is named.
 *  - Viability ring: the organ's cold ischaemia clock — the single most important number in transplantation.
 *  - Lifeline: an ECG pulse that doubles as the path of a journey (donor to recipient, listing to recovery).
 */

const PATHS: Record<string, string> = {
  KIDNEY: 'M14 4c-5 0-9 4.2-9 10.5S8.6 28 14.5 28c3.4 0 5.5-2.2 5.5-5 0-2.1-1.7-3-1.7-5.2 0-2 1.8-3.1 1.8-5.6C20.1 7.6 18 4 14 4z M19 16h4.5c1.6 0 2.5 1 2.5 2.4V28',
  HEART: 'M16 27.5S5 20.6 5 12.6A5.6 5.6 0 0 1 16 10a5.6 5.6 0 0 1 11 2.6c0 8-11 14.9-11 14.9z M13 6V3 M19 6.5V3',
  LIVER: 'M4 11.5C4 8 7.6 6 12 6.6c4 .6 7.2.3 10.6-.8C25.8 4.8 28 6.6 28 9.5c0 5.4-5.3 10.2-12.4 13.4C11 25 8.2 25.6 6.3 23.7 4.6 22 4 17.5 4 11.5z M14 13.5c1.8 1.2 4.6 1.4 7 .6',
  LUNGS: 'M16 4v10 M16 11l-3.5 3 M16 11l3.5 3 M11.5 9C7 9.5 4.5 15 4.5 21.5c0 3.6 1.8 5.5 4.2 5.5 2.6 0 4.3-1.8 4.3-5V11.5c0-1.6-.6-2.6-1.5-2.5z M20.5 9C25 9.5 27.5 15 27.5 21.5c0 3.6-1.8 5.5-4.2 5.5-2.6 0-4.3-1.8-4.3-5V11.5c0-1.6.6-2.6 1.5-2.5z',
  PANCREAS: 'M4 18.5c0-3 2.6-5 6-5 3.2 0 5.3 1.4 8.4.6 3.4-.9 5.3-3.6 7.6-3.6 1.6 0 2 1.7 1 3.1-2.1 3-6.4 6.4-12.4 7.4C9.2 21.8 4 21.4 4 18.5z',
  INTESTINE: 'M9 5h14a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h14a3 3 0 0 1 0 6H9a3 3 0 0 0-3 3',
  CORNEA: 'M3 16s5-8 13-8 13 8 13 8-5 8-13 8S3 16 3 16z M16 11.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z M16 14.5a1.5 1.5 0 1 0 0 3',
  SKIN: 'M5 9c4-3 18-3 22 0v14c-4 3-18 3-22 0z M9 13h.01 M14 17h.01 M20 13h.01 M23 18h.01',
  HEART_VALVES: 'M16 5a11 11 0 1 0 0 22 11 11 0 0 0 0-22z M16 5v11 M16 16l-9.5 5.5 M16 16l9.5 5.5',
  BONE: 'M9 7a3 3 0 1 0-2.6 4.4L20.6 25.6A3 3 0 1 0 25 23a3 3 0 1 0-2.4-4.6L13.6 9.4A3 3 0 0 0 9 7z',
  HANDS: 'M11 28v-6l-4-6.5c-.8-1.3 1-2.7 2.1-1.6L11 16V6.5a1.5 1.5 0 0 1 3 0V14 M14 13V4.5a1.5 1.5 0 0 1 3 0V13 M17 13V5.5a1.5 1.5 0 0 1 3 0V14 M20 14V8.5a1.5 1.5 0 0 1 3 0V19c0 4-2 6-4 7v2',
  UTERUS: 'M16 8c-4 0-6 2.5-6 6s2 5.5 4 7v6h4v-6c2-1.5 4-3.5 4-7s-2-6-6-6z M10 14c-2 0-3.5-1-4.5-3S4 7 6 6.5 M22 14c2 0 3.5-1 4.5-3S28 7 26 6.5',
  BLOOD_VESSELS: 'M4 22c4 0 5-12 9-12s4 12 8 12 5-8 7-8 M4 16c3 0 4-6 7-6',
  TENDONS: 'M6 26 26 6 M9 27l-3-3 M23 9l3-3 M10 18c3 1 4 4 4 4 M14 14c3 1 4 4 4 4',
  CARTILAGE: 'M8 10c0-3 3-5 8-5s8 2 8 5v4c0 3-3 5-8 5s-8-2-8-5z M8 14c0 3 3 5 8 5s8-2 8-5 M16 19v8',
  AMNIOTIC_MEMBRANE: 'M16 4c6.6 0 12 5.4 12 12s-5.4 12-12 12S4 22.6 4 16 9.4 4 16 4z M16 9c3.9 0 7 3.1 7 7s-3.1 7-7 7',
  BLOOD: 'M16 4s-9 10-9 16a9 9 0 0 0 18 0c0-6-9-16-9-16z M12 20a4 4 0 0 0 4 4',
};

export function OrganIcon({ organ, size = 20, className = '', title }: { organ: string; size?: number; className?: string; title?: string }) {
  const d = PATHS[organ] ?? PATHS.HEART;
  return (
    <svg className={`organ-icon ${className}`} width={size} height={size} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <path d={d} />
    </svg>
  );
}

/** Circular cold ischaemia clock. Colour shifts as the window closes. */
export function ViabilityRing({ hoursLeft, maxHours, size = 64, label }: { hoursLeft: number | null | undefined; maxHours: number; size?: number; label?: string }) {
  const r = size / 2 - 5;
  const c = 2 * Math.PI * r;
  const frac = hoursLeft === null || hoursLeft === undefined ? 1 : Math.max(0, Math.min(1, hoursLeft / maxHours));
  const tone = hoursLeft === null || hoursLeft === undefined ? 'idle' : frac < 0.25 ? 'danger' : frac < 0.5 ? 'warn' : 'ok';
  const text = hoursLeft === null || hoursLeft === undefined ? `${maxHours}h` : hoursLeft <= 0 ? '0h' : hoursLeft >= 10 ? `${Math.round(hoursLeft)}h` : `${hoursLeft.toFixed(1)}h`;
  return (
    <div className={`vring ${tone}`} style={{ width: size, height: size }} title={label ?? (hoursLeft == null ? tr("Clock starts at cross clamp (max {0} h)", maxHours) : tr("{0} of {1} hours of viability left", hoursLeft.toFixed(1), maxHours))}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} className="vring-track" />
        <circle cx={size / 2} cy={size / 2} r={r} className="vring-fill" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <span className="vring-text" style={{ fontSize: Math.max(11, size / 4.6) }}>{text}</span>
    </div>
  );
}

/** An ECG pulse line — used as a section divider and as a "living" accent. */
export function Lifeline({ width = '100%', height = 40, animated = true, className = '' }: { width?: number | string; height?: number; animated?: boolean; className?: string }) {
  return (
    <svg className={`lifeline ${animated ? 'animated' : ''} ${className}`} width={width} height={height} viewBox="0 0 600 40" preserveAspectRatio="none" aria-hidden>
      <path d="M0 20 H210 L225 20 L235 6 L248 34 L258 12 L266 24 L274 20 H600" />
    </svg>
  );
}

export type JourneyStep = { label: string; state: 'done' | 'current' | 'todo' | 'paused'; note?: string };

/** Step notes are often dates the server wrote in English ("11 Jul 2026"): show them in the interface language. */
const noteText = (n: string) => (/^\d{1,2} [A-Z][a-z]{2,3} \d{4}$/.test(n) && !Number.isNaN(Date.parse(n)) ? fmtDate(new Date(n)) : trs(n));

/** A journey drawn as a lifeline: completed segments carry a pulse, the current step beats. */
export function JourneyPath({ steps, compact }: { steps: JourneyStep[]; compact?: boolean }) {
  return (
    <ol className={`journey ${compact ? 'compact' : ''}`}>
      {steps.map((s, i) => (
        <li key={i} className={`jstep ${s.state}`}>
          <span className="jdot" aria-hidden>{s.state === 'done' ? <Check size={16} weight="bold" /> : s.state === 'paused' ? <Pause size={16} weight="bold" /> : i + 1}</span>
          <span className="jlabel">{trs(s.label)}</span>
          {s.note && <span className="jnote">{noteText(s.note)}</span>}
          <span className="sr-only">{s.state === 'done' ? tr("completed") : s.state === 'current' ? tr("in progress") : s.state === 'paused' ? tr("paused") : tr("not started")}</span>
        </li>
      ))}
    </ol>
  );
}

/** Illustrative live "gift in motion" used on the landing page (clearly marked as an illustration). */
export function GiftInMotion() {
  const [t, setT] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const i = setInterval(() => setT((x) => (x + 1) % 120), 250);
    return () => clearInterval(i);
  }, []);
  const progress = t / 120;
  const hoursLeft = 31.5 - progress * 2.2;
  const stages = [tr("Retrieved · Coimbatore"), tr("Green corridor · NH-544"), tr("Received · Chennai")];
  const stage = progress < 0.2 ? 0 : progress < 0.85 ? 1 : 2;
  return (
    <div className="gift-card" aria-label={tr("Illustration of an organ in transit")}>
      <div className="row between">
        <span className="mono gift-eyebrow">{tr("Live gift · illustration")}</span>
        <span className="gift-pill"><span className="pulse-dot" />{" "}{tr("In transit")}</span>
      </div>
      <div className="row" style={{ gap: 16, marginTop: 12 }}>
        <ViabilityRing hoursLeft={hoursLeft} maxHours={36} size={86} />
        <div>
          <div className="row" style={{ gap: 8 }}><OrganIcon organ="KIDNEY" size={22} /><strong style={{ color: '#ffffff', fontSize: 18 }}>{tr("Kidney · B+")}</strong></div>
          <div className="faint" style={{ marginTop: 4 }}>{tr("Offer accepted in 11 min · crossmatch negative")}</div>
          <div className="faint">{tr("Cold box 4.2 °C · seal intact")}</div>
        </div>
      </div>
      <div className="gift-track">
        <div className="gift-route"><span style={{ transform: `scaleX(${progress})` }} /></div>
        <span className="gift-runner-track" style={{ transform: `translateX(${progress * 100}%)` }}><span className="gift-runner" /></span>
      </div>
      <div className="row between faint" style={{ fontSize: 12 }}>
        {stages.map((s, i) => <span key={s} style={{ color: i === stage ? '#4fe0c0' : undefined }}>{s}</span>)}
      </div>
    </div>
  );
}
