import type { ReactNode } from 'react';
import { BLOOD_GROUPS, title } from '../../../lib/format';
import { Field } from '../../../components/ui';
import { tr } from '../../../lib/i18n';

export type Hla = { A?: string[]; B?: string[]; DR?: string[] };
export type HlaText = { A: string; B: string; DR: string };

export const hlaToText = (h?: Hla | null): HlaText => ({ A: (h?.A ?? []).join(', '), B: (h?.B ?? []).join(', '), DR: (h?.DR ?? []).join(', ') });
export const fmtHla = (h?: Hla | null) => {
  if (!h || (!h.A?.length && !h.B?.length && !h.DR?.length)) return '—';
  return ['A', 'B', 'DR'].map((l) => (h[l as keyof Hla] ?? []).join('/') || '?').join(' · ');
};

/** HLA A/B/DR inputs (comma or space separated antigens). */
export function HlaFields({ value, onChange, label = 'HLA typing' }: { value: HlaText; onChange: (v: HlaText) => void; label?: string }) {
  return (
    <div className="stack" style={{ '--gap': '4px' } as React.CSSProperties}>
      <div className="label">{label}</div>
      <div className="grid cols-3" style={{ gap: 8 }}>
        {(['A', 'B', 'DR'] as const).map((l) => (
          <input
            key={l}
            className="input mono"
            aria-label={`HLA-${l}`}
            placeholder={l === 'A' ? 'A2, A24' : l === 'B' ? 'B35, B51' : 'DR15, DR7'}
            value={value[l]}
            onChange={(e) => onChange({ ...value, [l]: e.target.value })}
          />
        ))}
      </div>
    </div>
  );
}

export function BloodSelect({ value, onChange, allowEmpty, label = tr("Blood group") }: { value: string; onChange: (v: string) => void; allowEmpty?: boolean; label?: string }) {
  return (
    <Field label={label}>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        {allowEmpty && <option value="">{tr("Not yet known")}</option>}
        {BLOOD_GROUPS.map((b) => <option key={b} value={b}>{b}</option>)}
      </select>
    </Field>
  );
}

export type CarePrefs = { faith?: string; faithCounsellor?: boolean; bodyReleaseUrgency?: 'STANDARD' | 'SAME_DAY' | 'BEFORE_SUNSET'; lastRitesNotes?: string; dietary?: string; language?: string; notes?: string };

export const cleanCare = (c: CarePrefs): CarePrefs => {
  const out: CarePrefs = {};
  for (const [k, v] of Object.entries(c)) if (v !== '' && v !== undefined && v !== null) (out as any)[k] = v;
  return out;
};

export function CarePrefsFields({ value, onChange, showRelease = true }: { value: CarePrefs; onChange: (v: CarePrefs) => void; showRelease?: boolean }) {
  return (
    <div className="stack">
      <div className="alert-box info small">{tr("Faith & family care preferences support counselling, last rites and hospital care only. They are never visible to, or used by, the allocation engine.")}</div>
      <div className="form-grid">
        <Field label={tr("Faith / tradition (optional)")}><input className="input" value={value.faith ?? ''} onChange={(e) => onChange({ ...value, faith: e.target.value })} /></Field>
        {showRelease && (
          <Field label={tr("Body release timing")}>
            <select className="input" value={value.bodyReleaseUrgency ?? ''} onChange={(e) => onChange({ ...value, bodyReleaseUrgency: (e.target.value || undefined) as CarePrefs['bodyReleaseUrgency'] })}>
              <option value="">{tr("Not specified")}</option>
              <option value="STANDARD">{tr("Standard")}</option>
              <option value="SAME_DAY">{tr("Same day")}</option>
              <option value="BEFORE_SUNSET">{tr("Before sunset")}</option>
            </select>
          </Field>
        )}
        <Field label={tr("Preferred language")}>
          <select className="input" value={value.language ?? ''} onChange={(e) => onChange({ ...value, language: e.target.value || undefined })}>
            <option value="">—</option>
            {['en', 'hi', 'ta', 'te', 'kn', 'ml', 'mr', 'bn'].map((l) => <option key={l} value={l}>{l.toUpperCase()}</option>)}
          </select>
        </Field>
        <Field label={tr("Dietary needs")}><input className="input" value={value.dietary ?? ''} onChange={(e) => onChange({ ...value, dietary: e.target.value })} /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={!!value.faithCounsellor} onChange={(e) => onChange({ ...value, faithCounsellor: e.target.checked })} />{" "}{tr("Arrange a faith counsellor")}</label>
      {showRelease && (
        <Field label={tr("Last rites notes")}><textarea className="input" value={value.lastRitesNotes ?? ''} maxLength={500} onChange={(e) => onChange({ ...value, lastRitesNotes: e.target.value })} /></Field>
      )}
    </div>
  );
}

export function CareSummary({ care }: { care?: CarePrefs | null }) {
  if (!care || Object.keys(care).length === 0) return <span className="faint">{tr("No preferences recorded")}</span>;
  const items: [string, ReactNode][] = [];
  if (care.faith) items.push([tr("Faith"), care.faith]);
  if (care.faithCounsellor) items.push([tr("Counsellor"), tr("Faith counsellor requested")]);
  if (care.bodyReleaseUrgency) items.push([tr("Body release"), title(care.bodyReleaseUrgency)]);
  if (care.lastRitesNotes) items.push([tr("Last rites"), care.lastRitesNotes]);
  if (care.language) items.push([tr("Language"), care.language.toUpperCase()]);
  if (care.dietary) items.push([tr("Dietary"), care.dietary]);
  if (care.notes) items.push([tr("Notes"), care.notes]);
  return (
    <dl className="kv">
      {items.map(([k, v]) => (
        <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}

export const toLocalInput = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

export const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
