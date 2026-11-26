import { z } from 'zod';
import { MAX_CIT_HOURS, OFFER_WINDOW_MIN, type Organ } from '../domain/medical.js';

/**
 * Allocation policy. Versioned and stored in the `policies` table; the state authority edits
 * it from the Policy screen and every change needs a second officer's approval. Each
 * allocation run stores the policy version it used, so rankings can be reproduced later.
 *
 * Defaults follow the structure of NOTTO's national allocation guidelines (medical urgency,
 * waiting time, HLA matching for kidneys, paediatric priority, prior living donors, locality)
 * with explicit point values that a state can tune.
 *
 * NOTE: Allocation never uses religion, caste, income, gender or any non-medical attribute.
 * The engine has no access to such fields.
 */
export const organPolicySchema = z.object({
  enabled: z.boolean(),
  aboMode: z.enum(['IDENTICAL_FIRST', 'COMPATIBLE']),
  sizeRatio: z.object({ min: z.number().positive(), max: z.number().positive() }).nullable(),
  requireNegativeVirtualCrossmatch: z.boolean(),
  requirePhysicalCrossmatch: z.boolean(),
  maxCitHours: z.number().positive(),
  offerWindowMin: z.number().int().positive(),
  points: z.object({
    waitingPerYear: z.number().min(0),
    waitingCap: z.number().min(0),
    waitingFrom: z.enum(['DIALYSIS', 'LISTING']),
    hlaMax: z.number().min(0),
    cpra80: z.number().min(0),
    cpra95: z.number().min(0),
    pediatric: z.number().min(0),
    ageMatch: z.number().min(0),
    meldFactor: z.number().min(0),
    urgencyStatus: z.record(z.string(), z.number().min(0)),
    aboIdentical: z.number().min(0),
    sameHospital: z.number().min(0),
    sameDistrict: z.number().min(0),
    priorLivingDonor: z.number().min(0),
    aiWeight: z.number().min(0).max(20),
  }),
  fastTrack: z.object({ riskThreshold: z.number().min(0).max(1), afterDeclines: z.number().int().min(1), parallelOffers: z.number().int().min(1).max(10) }),
});
export type OrganPolicy = z.infer<typeof organPolicySchema>;

export const policySchema = z.object({
  aiEnabled: z.boolean(),
  retrievalBufferHours: z.number().min(0),
  organs: z.record(z.string(), organPolicySchema),
});
export type Policy = z.infer<typeof policySchema>;

type Overrides = Partial<Omit<OrganPolicy, 'points'>> & { points?: Partial<OrganPolicy['points']> };
const base = (organ: Organ, over: Overrides): OrganPolicy => ({
  enabled: true,
  aboMode: 'COMPATIBLE',
  sizeRatio: null,
  requireNegativeVirtualCrossmatch: true,
  requirePhysicalCrossmatch: false,
  maxCitHours: MAX_CIT_HOURS[organ],
  offerWindowMin: OFFER_WINDOW_MIN[organ],
  fastTrack: { riskThreshold: 0.6, afterDeclines: 4, parallelOffers: 3 },
  ...over,
  points: {
    waitingPerYear: 2,
    waitingCap: 20,
    waitingFrom: 'LISTING',
    hlaMax: 0,
    cpra80: 0,
    cpra95: 0,
    pediatric: 10,
    ageMatch: 0,
    meldFactor: 0,
    urgencyStatus: {},
    aboIdentical: 2,
    sameHospital: 2,
    sameDistrict: 1,
    priorLivingDonor: 10,
    aiWeight: 5,
    ...(over.points ?? {}),
  },
});

export const DEFAULT_POLICY: Policy = {
  aiEnabled: true,
  retrievalBufferHours: 2,
  organs: {
    KIDNEY: base('KIDNEY', {
      aboMode: 'IDENTICAL_FIRST',
      requirePhysicalCrossmatch: true,
      points: { waitingPerYear: 4, waitingCap: 32, waitingFrom: 'DIALYSIS', hlaMax: 10, cpra80: 6, cpra95: 12, pediatric: 12, ageMatch: 3, sameHospital: 3, sameDistrict: 1.5 },
    }),
    LIVER: base('LIVER', {
      sizeRatio: { min: 0.5, max: 2.0 },
      requireNegativeVirtualCrossmatch: false,
      points: { meldFactor: 1.5, urgencyStatus: { SUPER_URGENT: 100 }, waitingPerYear: 1, waitingCap: 5, pediatric: 15 },
    }),
    HEART: base('HEART', {
      sizeRatio: { min: 0.8, max: 1.4 },
      fastTrack: { riskThreshold: 0.5, afterDeclines: 3, parallelOffers: 3 },
      points: { urgencyStatus: { '1': 60, '2': 30, '3': 5 }, waitingPerYear: 2, waitingCap: 10 },
    }),
    LUNGS: base('LUNGS', {
      sizeRatio: { min: 0.75, max: 1.3 },
      fastTrack: { riskThreshold: 0.5, afterDeclines: 3, parallelOffers: 3 },
      points: { urgencyStatus: { '1': 50, '2': 25, '3': 5 }, waitingPerYear: 2, waitingCap: 10 },
    }),
    PANCREAS: base('PANCREAS', { requirePhysicalCrossmatch: true, points: { hlaMax: 4, waitingPerYear: 2, waitingCap: 12 } }),
    INTESTINE: base('INTESTINE', { sizeRatio: { min: 0.6, max: 1.5 }, points: { urgencyStatus: { '1': 40, '2': 20 } } }),
    HANDS: base('HANDS', {
      sizeRatio: { min: 0.8, max: 1.25 },
      fastTrack: { riskThreshold: 1, afterDeclines: 2, parallelOffers: 2 },
      points: { waitingPerYear: 4, waitingCap: 20, pediatric: 0, aboIdentical: 2, aiWeight: 0 },
    }),
    UTERUS: base('UTERUS', {
      fastTrack: { riskThreshold: 1, afterDeclines: 2, parallelOffers: 2 },
      points: { waitingPerYear: 4, waitingCap: 20, pediatric: 0, priorLivingDonor: 0, aiWeight: 0 },
    }),
    CORNEA: base('CORNEA', {
      requireNegativeVirtualCrossmatch: false,
      fastTrack: { riskThreshold: 1, afterDeclines: 3, parallelOffers: 5 },
      points: { waitingPerYear: 5, waitingCap: 50, pediatric: 20, aboIdentical: 0, priorLivingDonor: 0, aiWeight: 0, urgencyStatus: { EMERGENCY: 50 } },
    }),
  },
};
