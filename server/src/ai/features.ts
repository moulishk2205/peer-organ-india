import { aboIdentical, bmi, hlaMismatches, type Hla, MAX_CIT_HOURS, type Organ } from '../domain/medical.js';
import { models } from './model.js';

export type DonorFacts = {
  age: number;
  sex: string;
  bloodGroup: string;
  weightKg?: number | null;
  heightCm?: number | null;
  hla: Hla;
  creatinine?: number | null;
  diabetes?: boolean;
  hypertension?: boolean;
  causeOfDeath?: string | null;
  hcvPositive?: boolean;
};

export type RecipientFacts = {
  age: number;
  sex: string;
  bloodGroup: string;
  hla: Hla;
  cpra: number;
  weightKg?: number | null;
  dialysisYears?: number;
  diabetes?: boolean;
  meld?: number;
  prevTransplants?: number;
};

const organOneHot = (organ: string) => ({
  organ_kidney: +(organ === 'KIDNEY'),
  organ_liver: +(organ === 'LIVER'),
  organ_heart: +(organ === 'HEART'),
  organ_lungs: +(organ === 'LUNGS'),
  organ_pancreas: +(organ === 'PANCREAS'),
  organ_intestine: +(organ === 'INTESTINE'),
});

export const AI_ORGANS = ['KIDNEY', 'LIVER', 'HEART', 'LUNGS', 'PANCREAS', 'INTESTINE'];

export function graftFeatures(organ: string, d: DonorFacts, r: RecipientFacts, citHours: number) {
  const mm = hlaMismatches(d.hla, r.hla);
  return {
    ...organOneHot(organ),
    donor_age: d.age,
    recipient_age: r.age,
    hla_mm_a: mm.A,
    hla_mm_b: mm.B,
    hla_mm_dr: mm.DR,
    abo_identical: +aboIdentical(d.bloodGroup, r.bloodGroup),
    cpra: r.cpra ?? 0,
    cold_ischemia_h: citHours,
    donor_creatinine: d.creatinine ?? NaN,
    donor_diabetes: +!!d.diabetes,
    donor_hypertension: +!!d.hypertension,
    donor_cva: +/stroke|cva|haemorrhage|hemorrhage|ich|sah/i.test(d.causeOfDeath ?? ''),
    donor_bmi: bmi(d.weightKg, d.heightCm) ?? NaN,
    donor_hcv: +!!d.hcvPositive,
    size_ratio: d.weightKg && r.weightKg ? d.weightKg / r.weightKg : NaN,
    recipient_dialysis_years: r.dialysisYears ?? 0,
    recipient_diabetes: +!!r.diabetes,
    recipient_meld: organ === 'LIVER' ? r.meld ?? 0 : 0,
    recipient_prev_transplants: r.prevTransplants ?? 0,
    donor_female: +(d.sex === 'F'),
    recipient_female: +(r.sex === 'F'),
  };
}

export function predictGraft(organ: string, d: DonorFacts, r: RecipientFacts, citHours: number) {
  const m = models.graft;
  if (!m || !AI_ORGANS.includes(organ)) return null;
  return m.explain(graftFeatures(organ, d, r, citHours));
}

export function predictNonUtilization(organ: Organ, d: DonorFacts, opts: { declines: number; hoursElapsed: number; candidates: number }) {
  const m = models.util;
  if (!m || !AI_ORGANS.includes(organ)) return null;
  const max = MAX_CIT_HOURS[organ];
  return m.explain({
    ...organOneHot(organ),
    donor_age: d.age,
    donor_creatinine: d.creatinine ?? NaN,
    donor_diabetes: +!!d.diabetes,
    donor_hypertension: +!!d.hypertension,
    donor_cva: +/stroke|cva|haemorrhage|hemorrhage|ich|sah/i.test(d.causeOfDeath ?? ''),
    donor_bmi: bmi(d.weightKg, d.heightCm) ?? NaN,
    donor_hcv: +!!d.hcvPositive,
    declines_so_far: opts.declines,
    viability_remaining_frac: Math.max(0, (max - opts.hoursElapsed) / max),
    compatible_candidates: opts.candidates,
  });
}

/** Human-readable labels for explanation UI. */
export const FEATURE_LABELS: Record<string, string> = {
  donor_age: 'Donor age',
  recipient_age: 'Recipient age',
  hla_mm_a: 'HLA-A mismatches',
  hla_mm_b: 'HLA-B mismatches',
  hla_mm_dr: 'HLA-DR mismatches',
  abo_identical: 'ABO identical',
  cpra: 'Recipient sensitisation (cPRA)',
  cold_ischemia_h: 'Expected cold-ischaemia time (h)',
  donor_creatinine: 'Donor creatinine',
  donor_diabetes: 'Donor diabetes',
  donor_hypertension: 'Donor hypertension',
  donor_cva: 'Donor death from stroke',
  donor_bmi: 'Donor BMI',
  donor_hcv: 'Donor HCV positive',
  size_ratio: 'Donor / recipient weight ratio',
  recipient_dialysis_years: 'Years on dialysis',
  recipient_diabetes: 'Recipient diabetes',
  recipient_meld: 'Recipient MELD',
  recipient_prev_transplants: 'Previous transplants',
  donor_female: 'Donor female',
  recipient_female: 'Recipient female',
  declines_so_far: 'Declines so far',
  viability_remaining_frac: 'Viability window remaining',
  compatible_candidates: 'Compatible candidates',
};
