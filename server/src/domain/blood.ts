/**
 * Blood donation rules, following the NBTC / Ministry of Health "Guidelines for Blood Donor
 * Selection & Blood Donor Referral" (2017) and Drugs & Cosmetics Rules for blood centres.
 * Every value is centralised here so a State can review it in one place.
 */

export const BLOOD_GROUPS_EXT = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'Oh+', 'Oh-'] as const; // Oh = Bombay phenotype
export type BG = (typeof BLOOD_GROUPS_EXT)[number];

export const COMPONENTS = {
  WHOLE_BLOOD: { label: 'Whole blood', shelfDays: 35, storage: '2 to 6 °C' },
  PRBC: { label: 'Packed red cells (SAGM)', shelfDays: 42, storage: '2 to 6 °C' },
  FFP: { label: 'Fresh frozen plasma', shelfDays: 365, storage: '−30 °C or colder' },
  PLATELETS: { label: 'Random donor platelets', shelfDays: 5, storage: '20 to 24 °C with agitation' },
  SDP: { label: 'Single donor platelets (apheresis)', shelfDays: 5, storage: '20 to 24 °C with agitation' },
  CRYO: { label: 'Cryoprecipitate', shelfDays: 365, storage: '−30 °C or colder' },
} as const;
export type Component = keyof typeof COMPONENTS;

export const DONATION_TYPES = {
  WHOLE_BLOOD: { label: 'Whole blood', minWeightKg: 45 },
  PLATELET_APHERESIS: { label: 'Platelet apheresis', minWeightKg: 50 },
  PLASMA_APHERESIS: { label: 'Plasma apheresis', minWeightKg: 50 },
} as const;
export type DonationType = keyof typeof DONATION_TYPES;

/** Mandatory transfusion transmitted infection screening in India. */
export const TTI_TESTS = ['hiv', 'hbv', 'hcv', 'syphilis', 'malaria'] as const;

const abo = (g: string) => (g.startsWith('Oh') ? 'Oh' : g.replace(/[+-]/, ''));
const rhNeg = (g: string) => g.endsWith('-');

/** Red cell compatibility (donor red cells → recipient). */
export function redCellCompatible(donor: string, recipient: string): boolean {
  const d = abo(donor);
  const r = abo(recipient);
  if (r === 'Oh') return d === 'Oh'; // Bombay recipients can only receive Bombay blood
  if (rhNeg(recipient) && !rhNeg(donor)) return false;
  if (d === 'Oh') return true; // Bombay red cells lack H antigen; acceptable to all (rarely used outside Oh)
  if (d === 'O') return true;
  if (r === 'AB') return true;
  return d === r;
}

/** Plasma compatibility (donor plasma → recipient): reverse of red cells; AB plasma is universal. */
export function plasmaCompatible(donor: string, recipient: string): boolean {
  const d = abo(donor);
  const r = abo(recipient);
  if (d === 'AB') return true;
  if (r === 'O' || r === 'Oh') return true;
  return d === r;
}

export function componentCompatible(component: Component, donorGroup: string, recipientGroup: string): boolean {
  if (component === 'FFP' || component === 'CRYO') return plasmaCompatible(donorGroup, recipientGroup);
  if (component === 'PLATELETS' || component === 'SDP') return plasmaCompatible(donorGroup, recipientGroup) || abo(donorGroup) === abo(recipientGroup) || abo(donorGroup) === 'O';
  return redCellCompatible(donorGroup, recipientGroup);
}

/** Donor groups whose red cells a recipient can receive (used for emergency appeals). */
export function donorGroupsFor(recipient: string): BG[] {
  return BLOOD_GROUPS_EXT.filter((d) => redCellCompatible(d, recipient));
}

/** Pre-donation questionnaire items and the deferral each one causes (days; Infinity = permanent). */
export const DEFERRAL_QUESTIONS = {
  feelingUnwell: { q: 'Are you unwell today (fever, cold, infection)?', days: 7 },
  alcohol24h: { q: 'Have you had alcohol in the last 24 hours?', days: 1 },
  tattoo12m: { q: 'Tattoo, piercing or acupuncture in the last 12 months?', days: 365 },
  malaria3m: { q: 'Malaria treated in the last 3 months?', days: 90 },
  majorSurgery12m: { q: 'Major surgery in the last 12 months?', days: 365 },
  minorSurgery6m: { q: 'Minor surgery or dental extraction in the last 6 months?', days: 180 },
  pregnancy: { q: 'Pregnant, or delivered or miscarried in the last 12 months, or breastfeeding?', days: 365 },
  transfusion12m: { q: 'Received a blood transfusion in the last 12 months?', days: 365 },
  vaccine: { q: 'Live vaccine (e.g. rubella, chickenpox) in the last 4 weeks?', days: 28 },
  antibiotics: { q: 'Taking antibiotics now or in the last 7 days?', days: 7 },
  hivHepatitis: { q: 'Ever tested positive for HIV, hepatitis B or hepatitis C?', days: Infinity },
  heartDisease: { q: 'Heart disease, cancer, bleeding disorder or epilepsy needing treatment?', days: Infinity },
} as const;
export type DeferralKey = keyof typeof DEFERRAL_QUESTIONS;

export type Eligibility = { eligible: boolean; reasons: string[]; nextEligibleDate: string | null; permanent: boolean };

/**
 * Computes whether a donor may donate on `on` (default today).
 * Intervals: whole blood every 90 days for men and 120 days for women; apheresis 48 hours
 * after apheresis and 28 days after whole blood (max 24 apheresis per year).
 */
export function checkEligibility(p: {
  age: number;
  sex: string;
  weightKg: number | null;
  type?: DonationType;
  lastWholeBloodAt?: Date | string | null;
  lastApheresisAt?: Date | string | null;
  permanentDeferral?: string | null;
  temporaryDeferralUntil?: Date | string | null;
  hb?: number | null;
  answers?: Partial<Record<DeferralKey, boolean>>;
  firstTime?: boolean;
  on?: Date;
}): Eligibility {
  const on = p.on ?? new Date();
  const type = p.type ?? 'WHOLE_BLOOD';
  const reasons: string[] = [];
  let next = on.getTime();
  let permanent = false;
  const push = (r: string, untilMs: number) => {
    reasons.push(r);
    next = Math.max(next, untilMs);
  };
  if (p.permanentDeferral) {
    reasons.push(`Permanently deferred: ${p.permanentDeferral}`);
    permanent = true;
  }
  if (p.age < 18) push('Donors must be at least 18 years old', on.getTime() + (18 - p.age) * 365.25 * 86400_000);
  const maxAge = p.firstTime ? 60 : 65;
  if (p.age > maxAge) {
    reasons.push(p.firstTime ? 'First time donors must be 60 or younger' : 'Donors must be 65 or younger');
    permanent = true;
  }
  const minW = DONATION_TYPES[type].minWeightKg;
  if (p.weightKg !== null && p.weightKg !== undefined && p.weightKg < minW) reasons.push(`Minimum weight for ${DONATION_TYPES[type].label.toLowerCase()} is ${minW} kg`);
  if (p.hb !== null && p.hb !== undefined && p.hb < 12.5) reasons.push('Haemoglobin must be at least 12.5 g/dL');
  if (p.temporaryDeferralUntil && new Date(p.temporaryDeferralUntil) > on) push('Temporarily deferred', new Date(p.temporaryDeferralUntil).getTime());
  const day = 86400_000;
  if (type === 'WHOLE_BLOOD') {
    const gap = p.sex === 'F' ? 120 : 90;
    if (p.lastWholeBloodAt) {
      const until = new Date(p.lastWholeBloodAt).getTime() + gap * day;
      if (until > on.getTime()) push(`Whole blood can be donated every ${gap} days`, until);
    }
    if (p.lastApheresisAt) {
      const until = new Date(p.lastApheresisAt).getTime() + 2 * day;
      if (until > on.getTime()) push('Wait 48 hours after an apheresis donation', until);
    }
  } else {
    if (p.lastApheresisAt) {
      const until = new Date(p.lastApheresisAt).getTime() + 2 * day;
      if (until > on.getTime()) push('Apheresis can be repeated after 48 hours', until);
    }
    if (p.lastWholeBloodAt) {
      const until = new Date(p.lastWholeBloodAt).getTime() + 28 * day;
      if (until > on.getTime()) push('Wait 28 days after a whole blood donation', until);
    }
  }
  for (const [k, yes] of Object.entries(p.answers ?? {})) {
    if (!yes) continue;
    const rule = DEFERRAL_QUESTIONS[k as DeferralKey];
    if (!rule) continue;
    if (rule.days === Infinity) {
      reasons.push(`Not eligible: ${rule.q.replace(/\?$/, '')}`);
      permanent = true;
    } else push(rule.q.replace(/\?$/, ''), on.getTime() + rule.days * day);
  }
  const eligible = reasons.length === 0;
  return { eligible, reasons, permanent, nextEligibleDate: eligible || permanent ? null : new Date(next).toISOString().slice(0, 10) };
}

/** Stock bands for public availability (avoid exposing exact counts for very small numbers). */
export const stockBand = (n: number) => (n === 0 ? 'OUT' : n < 5 ? 'LOW' : 'AVAILABLE');
