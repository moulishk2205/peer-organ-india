import { locale, tr } from './i18n';

export const ORGANS = ['KIDNEY', 'LIVER', 'HEART', 'LUNGS', 'PANCREAS', 'INTESTINE', 'CORNEA', 'HANDS', 'UTERUS'] as const;
export const TISSUES = ['CORNEA', 'SKIN', 'HEART_VALVES', 'BONE', 'BLOOD_VESSELS', 'TENDONS', 'CARTILAGE', 'AMNIOTIC_MEMBRANE'] as const;
export const BLOOD_GROUPS_EXT = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Oh+', 'Oh-'] as const;
export const BLOOD_COMPONENTS: Record<string, string> = { WHOLE_BLOOD: tr("Whole blood"), PRBC: tr("Packed red cells"), FFP: tr("Fresh frozen plasma"), PLATELETS: tr("Random donor platelets"), SDP: tr("Single donor platelets"), CRYO: tr("Cryoprecipitate") };
export const bloodLabel = (g: string) => (g.startsWith('Oh') ? `Bombay ${g.slice(2)}` : g);
export const BLOOD_GROUPS = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'] as const;

/** Enum to label: IN_TRANSIT → In transit (then translated). */
export const title = (s?: string | null) => (s ? tr(s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())) : '');
export const organLabel = (o?: string | null, lat?: string | null) => `${title(o)}${lat ? ` (${title(lat)})` : ''}`;

export const fmtDate = (d?: string | Date | null) => (d ? new Date(d).toLocaleDateString(locale(), { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const fmtDateTime = (d?: string | Date | null) =>
  d ? new Date(d).toLocaleString(locale(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
export const fmtRelative = (d?: string | Date | null) => {
  if (!d) return '—';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return tr('just now');
  if (s < 3600) return tr('{0} min ago', Math.floor(s / 60));
  if (s < 86400) return tr('{0} h ago', Math.floor(s / 3600));
  return tr('{0} d ago', Math.floor(s / 86400));
};
export const fmtHours = (h?: number | null) => {
  if (h === null || h === undefined) return '—';
  if (h < 0) return tr('expired');
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  return `${hh}h ${String(mm).padStart(2, '0')}m`;
};
export const pct = (p?: number | null) => (p === null || p === undefined ? '—' : `${Math.round(p * 100)}%`);
export const ageFrom = (dob?: string) => (dob ? Math.floor((Date.now() - new Date(dob).getTime()) / (365.25 * 86400_000)) : null);

type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'brand' | '';
const TONES: Record<string, Tone> = {
  ACTIVE: 'ok', APPROVED: 'ok', VERIFIED: 'ok', ACCEPTED: 'ok', TRANSPLANTED: 'ok', DELIVERED: 'ok', CONFIRMED: 'ok', GRANTED: 'ok', NEGATIVE: 'ok', ARRIVED: 'ok', RECEIVED: 'ok', JUSTIFIED: 'ok', EXCHANGE_MATCHED: 'ok', CLOSED: '',
  PENDING: 'warn', ALLOCATING: 'warn', UPLOADED: 'warn', ON_HOLD: 'warn', DOCS_PENDING: 'warn', COMMITTEE_SCHEDULED: 'info', IN_EXCHANGE_POOL: 'info', REQUESTED: 'warn', MEDIUM: 'warn', PROPOSED: 'warn',
  ALERT: 'danger', DECLINED: 'danger', EXPIRED: 'danger', REJECTED: 'danger', DISCARDED: 'danger', ESCALATED: 'danger', SUSPENDED: 'danger', POSITIVE: 'danger', CROSSMATCH_POSITIVE: 'danger', HIGH: 'danger', NOT_PROCEEDING: '', DENIED: 'danger', DECEASED: '', NOT_JUSTIFIED: 'danger',
  BRAIN_DEATH_TESTING: 'info', BRAIN_DEATH_CONFIRMED: 'info', FAMILY_CONSENT: 'info', WORKUP: 'info', ALLOCATION: 'brand', RETRIEVAL: 'brand', IN_TRANSIT: 'brand', RETRIEVED: 'brand', DISPATCHED: 'brand', PLANNED: 'info', SEALED: 'info', AVAILABLE: 'info', LOW: 'info', WITHDRAWN: '', OPENED: 'ok', CANCELLED: '',
};
export const toneOf = (s?: string | null): Tone => (s ? TONES[s] ?? '' : '');

export const STAGES = [
  ['ALERT', 'ICU alert'],
  ['BRAIN_DEATH_TESTING', tr("Brain-stem death tests")],
  ['FAMILY_CONSENT', tr("Family consent")],
  ['WORKUP', tr("Work-up")],
  ['ALLOCATION', tr("Allocation")],
  ['RETRIEVAL', tr("Retrieval & transport")],
  ['CLOSED', tr("Closed")],
] as const;

export const ROLE_LABELS: Record<string, string> = {
  SYSTEM_ADMIN: tr("Platform admin"),
  SOTTO_OFFICER: 'SOTTO officer',
  HOSPITAL_ADMIN: tr("Hospital admin"),
  TRANSPLANT_COORDINATOR: tr("Transplant coordinator"),
  TRANSPLANT_SURGEON: tr("Transplant surgeon"),
  ICU_PHYSICIAN: 'ICU physician',
  BRAIN_DEATH_BOARD: tr("Brain-death board"),
  HLA_LAB: 'HLA laboratory',
  AUTH_COMMITTEE: tr("Authorisation committee"),
  LOGISTICS: tr("Logistics"),
  BLOOD_BANK_OFFICER: tr("Blood centre officer"),
  CITIZEN: tr("Citizen"),
};

export const parseHla = (s: string) => s.split(/[\s,]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
