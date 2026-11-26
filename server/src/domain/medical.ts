/**
 * Clinical reference data used by the allocation engine, logistics and validation.
 * Values are conservative textbook figures; every number here is surfaced in the
 * admin "Policy" screen and can be overridden by the state authority per policy version.
 */

/**
 * Solid organs and vascularised composite allografts allocated through the engine.
 * HANDS (upper limb) and UTERUS transplants are performed in India; uterus is matched female to female.
 */
export const ORGANS = ['KIDNEY', 'LIVER', 'HEART', 'LUNGS', 'PANCREAS', 'INTESTINE', 'CORNEA', 'HANDS', 'UTERUS'] as const;
export type Organ = (typeof ORGANS)[number];

/** Tissues can be pledged (THOTA covers tissues) but are banked, not allocated through this engine. */
export const TISSUES = ['CORNEA', 'SKIN', 'HEART_VALVES', 'BONE', 'BLOOD_VESSELS', 'TENDONS', 'CARTILAGE', 'AMNIOTIC_MEMBRANE'] as const;
/** Donated during life: kidney, a liver segment, uterus; amniotic membrane after childbirth; blood and stem cells via the blood module. */
export const LIVING_DONATABLE = ['KIDNEY', 'LIVER', 'UTERUS'] as const;

export const BLOOD_GROUPS = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

export const aboOf = (bg: string) => bg.replace(/[+-]/g, '') as 'O' | 'A' | 'B' | 'AB';

/** ABO compatibility for solid organs (Rh is not a barrier for solid-organ transplant). */
export function aboCompatible(donor: string, recipient: string): boolean {
  const d = aboOf(donor);
  const r = aboOf(recipient);
  if (d === 'O') return true;
  if (r === 'AB') return true;
  return d === r;
}
export const aboIdentical = (donor: string, recipient: string) => aboOf(donor) === aboOf(recipient);

/** Maximum acceptable cold-ischaemia time in hours, by organ. */
export const MAX_CIT_HOURS: Record<Organ, number> = {
  HEART: 6,
  LUNGS: 8,
  LIVER: 12,
  PANCREAS: 18,
  INTESTINE: 8,
  KIDNEY: 36,
  CORNEA: 14 * 24,
  HANDS: 6,
  UTERUS: 8,
};

/** How long a hospital has to respond to an organ offer, in minutes. */
export const OFFER_WINDOW_MIN: Record<Organ, number> = {
  HEART: 20,
  LUNGS: 20,
  LIVER: 30,
  PANCREAS: 30,
  INTESTINE: 30,
  KIDNEY: 45,
  CORNEA: 120,
  HANDS: 30,
  UTERUS: 45,
};

export type Hla = { A?: string[]; B?: string[]; DR?: string[] };

const norm = (a?: string[]) => (a ?? []).map((x) => x.trim().toUpperCase()).filter(Boolean);

/** Count HLA mismatches at A, B, DR (donor antigens not present in recipient). Max 2 per locus. */
export function hlaMismatches(donor: Hla, recipient: Hla) {
  const loci = ['A', 'B', 'DR'] as const;
  const out = { A: 0, B: 0, DR: 0, total: 0, typed: true };
  for (const l of loci) {
    const d = norm(donor[l]);
    const r = new Set(norm(recipient[l]));
    if (d.length === 0 || r.size === 0) {
      out.typed = false;
      out[l] = 2;
    } else {
      const uniqueDonor = [...new Set(d)];
      // homozygous donor at a locus counts as one antigen
      out[l] = Math.min(2, uniqueDonor.filter((x) => !r.has(x)).length);
    }
    out.total += out[l];
  }
  return out;
}

/**
 * Virtual crossmatch: positive if any donor HLA antigen is in the recipient's list of
 * unacceptable antigens (from single-antigen bead testing).
 */
export function virtualCrossmatch(donor: Hla, unacceptable: string[]) {
  const ua = new Set(unacceptable.map((x) => x.trim().toUpperCase()));
  const all = [...norm(donor.A).map((x) => (x.startsWith('A') ? x : `A${x}`)), ...norm(donor.B).map((x) => (x.startsWith('B') ? x : `B${x}`)), ...norm(donor.DR).map((x) => (x.startsWith('DR') ? x : `DR${x}`))];
  const conflicts = all.filter((x) => ua.has(x));
  return { positive: conflicts.length > 0, conflicts };
}

export function ageYears(dob: string | Date, at = new Date()): number {
  const d = new Date(dob);
  let age = at.getFullYear() - d.getFullYear();
  const m = at.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && at.getDate() < d.getDate())) age--;
  return age;
}

export function yearsSince(date: string | Date | null | undefined, at = new Date()): number {
  if (!date) return 0;
  return Math.max(0, (at.getTime() - new Date(date).getTime()) / (365.25 * 24 * 3600 * 1000));
}

export function bmi(weightKg?: number | null, heightCm?: number | null): number | null {
  if (!weightKg || !heightCm) return null;
  return weightKg / (heightCm / 100) ** 2;
}

/** MELD (UNOS 2016 MELD-Na simplified) from labs; used when the hospital supplies labs instead of a score. */
export function meldNa(bilirubin: number, inr: number, creatinine: number, sodium: number): number {
  const b = Math.max(1, bilirubin);
  const i = Math.max(1, inr);
  const c = Math.min(4, Math.max(1, creatinine));
  const meld = 0.957 * Math.log(c) + 0.378 * Math.log(b) + 1.12 * Math.log(i) + 0.643;
  let m = Math.round(meld * 10);
  if (m > 11) {
    const na = Math.min(137, Math.max(125, sodium));
    m = Math.round(m + 1.32 * (137 - na) - 0.033 * m * (137 - na));
  }
  return Math.min(40, Math.max(6, m));
}

/** Decline reason codes for organ offers (aligned with common registry reporting categories). */
export const DECLINE_CODES = {
  DONOR_QUALITY: 'Donor organ quality / function',
  DONOR_AGE: 'Donor age',
  DONOR_HISTORY: 'Donor medical / social history',
  SIZE_MISMATCH: 'Size mismatch',
  RECIPIENT_UNFIT: 'Recipient medically unfit at this time',
  RECIPIENT_UNREACHABLE: 'Recipient could not be contacted',
  PATIENT_DECLINED: 'Patient declined the offer',
  POSITIVE_CROSSMATCH: 'Positive crossmatch',
  LOGISTICS: 'Transport / distance / ischaemia time',
  OT_UNAVAILABLE: 'Operating theatre or team unavailable',
  OTHER: 'Other (explain in note)',
} as const;
export type DeclineCode = keyof typeof DECLINE_CODES;

/**
 * Statutory documents (Transplantation of Human Organs and Tissues Rules, 2014).
 * Form numbers that are well established are included; administrators can rename labels
 * from the Policy screen if a state notification differs. Verify against the current
 * gazette before go-live.
 */
export const DOC_TYPES = {
  FORM_7_PLEDGE: 'Form 7 — Organ / tissue donor pledge',
  FORM_8_FAMILY_CONSENT: 'Form 8 — Declaration & consent by person lawfully in possession of the body',
  FORM_10_BRAIN_STEM_DEATH: 'Form 10 — Certificate of brain-stem death (Board of Medical Experts)',
  POLICE_NOC: 'Police / medico-legal clearance (MLC cases)',
  POST_MORTEM_WAIVER: 'Post-mortem arrangement / forensic presence (MLC cases)',
  DONOR_WORKUP: 'Donor work-up report (labs, virology, imaging)',
  HLA_REPORT: 'HLA typing report',
  CROSSMATCH_REPORT: 'Crossmatch report',
  FORM_1_NEAR_RELATIVE: 'Form 1 — Living donation by near relative',
  FORM_2_SPOUSE: 'Form 2 — Living donation by spouse',
  FORM_3_OTHER: 'Form 3 — Living donation other than near relative',
  RELATIONSHIP_PROOF: 'Proof of relationship (documents / genetic test)',
  DONOR_FITNESS: 'Medical fitness certificate of living donor',
  IDENTITY_PROOF: 'Identity proof (donor and recipient)',
  EMBASSY_CERT: 'Embassy / High Commission certificate (foreign nationals)',
  COMMITTEE_APPROVAL: 'Authorisation Committee approval order',
  HOSPITAL_REGISTRATION: 'THOTA hospital registration certificate',
  OTHER: 'Other supporting document',
} as const;
export type DocType = keyof typeof DOC_TYPES;

/** Documents that must be VERIFIED before a deceased-donor case may move to allocation. */
export function requiredDeceasedDocs(isMlc: boolean): DocType[] {
  const base: DocType[] = ['FORM_10_BRAIN_STEM_DEATH', 'FORM_8_FAMILY_CONSENT'];
  if (isMlc) base.push('POLICE_NOC');
  return base;
}

/** Documents required before a living pair can be approved. */
export function requiredLivingDocs(category: 'NEAR_RELATIVE' | 'SPOUSE' | 'OTHER', foreign: boolean): DocType[] {
  const form: DocType = category === 'NEAR_RELATIVE' ? 'FORM_1_NEAR_RELATIVE' : category === 'SPOUSE' ? 'FORM_2_SPOUSE' : 'FORM_3_OTHER';
  const docs: DocType[] = [form, 'RELATIONSHIP_PROOF', 'DONOR_FITNESS', 'IDENTITY_PROOF'];
  if (foreign) docs.push('EMBASSY_CERT');
  return docs;
}

export const NEAR_RELATIVES = ['MOTHER', 'FATHER', 'SON', 'DAUGHTER', 'BROTHER', 'SISTER', 'GRANDFATHER', 'GRANDMOTHER', 'GRANDSON', 'GRANDDAUGHTER'] as const;
