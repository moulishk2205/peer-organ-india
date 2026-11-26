import { predictGraft, type DonorFacts } from '../ai/features.js';
import { aboCompatible, aboIdentical, ageYears, hlaMismatches, virtualCrossmatch, yearsSince, type Hla, type Organ } from '../domain/medical.js';
import { estimate } from '../domain/logistics.js';
import type { OrganPolicy, Policy } from './policy.js';

export type Virology = { hiv?: string; hbsag?: string; hcv?: string; hbcab?: string };

export type OrganContext = {
  organ: Organ;
  donor: DonorFacts & { virology: Virology };
  donorHospital: { id: string; district: string | null; lat: number; lng: number };
  hoursSinceClamp: number;
};

export type Candidate = {
  id: string;
  registryId: string;
  hospitalId: string;
  organ: string;
  status: string;
  bloodGroup: string;
  hla: Hla;
  unacceptable: string[];
  cpra: number;
  dob: string | Date;
  sex: string;
  weightKg: number | null;
  listingDate: string | Date;
  dialysisStart: string | Date | null;
  urgency: { meld?: number; status?: string };
  clinical: { diabetes?: boolean; prevTransplants?: number; priorLivingDonor?: boolean };
  consents: { hcvPositiveDonor?: boolean; hbvPositiveDonor?: boolean };
};

export type Hospital = { id: string; name: string; district: string | null; lat: number; lng: number; status: string; organs: string[] };

export type RankedEntry = {
  rank: number;
  recipientId: string;
  registryId: string;
  hospitalId: string;
  hospitalName: string;
  tier: number;
  tierLabel: string;
  total: number;
  breakdown: Record<string, number>;
  ai: { probability: number; contributions: { feature: string; value: number; effect: number }[] } | null;
  distanceKm: number;
  etaMinutes: number;
  transportMode: string;
  expectedCitHours: number;
  hla: { A: number; B: number; DR: number; total: number; typed: boolean } | null;
  notes: string[];
};

export type ExcludedEntry = { recipientId: string; registryId: string; hospitalId: string; reasons: string[] };

const pos = (v?: string) => (v ?? '').toUpperCase().startsWith('POS');
const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Deterministic, explainable ranking.
 *   1. Hard medical filters (ABO, virtual crossmatch, size, virology consent, ischaemia time,
 *      hospital licensed for the organ). Failing candidates are listed with reasons.
 *   2. Tiering (e.g. super-urgent liver; ABO-identical before ABO-compatible for kidneys).
 *   3. Policy points, each shown separately so any coordinator can verify the order.
 *   4. Ties broken by earliest listing date, then registry ID.
 * The AI score is one bounded, visible line item (policy.aiWeight × predicted 1-yr graft
 * survival); it can be set to zero by the state authority.
 */
export function rankCandidates(ctx: OrganContext, candidates: Candidate[], hospitals: Map<string, Hospital>, policy: Policy, now = new Date()) {
  const op: OrganPolicy | undefined = policy.organs[ctx.organ];
  if (!op || !op.enabled) throw new Error(`No active allocation policy for ${ctx.organ}`);
  const ranked: Omit<RankedEntry, 'rank'>[] = [];
  const excluded: ExcludedEntry[] = [];
  const d = ctx.donor;
  const v = d.virology ?? {};

  for (const c of candidates) {
    const reasons: string[] = [];
    const notes: string[] = [];
    const h = hospitals.get(c.hospitalId);
    if (c.organ !== ctx.organ) continue;
    if (c.status !== 'ACTIVE') continue;
    if (!h || h.status !== 'ACTIVE') reasons.push('Listing hospital is not active on the network');
    else if (!h.organs.includes(ctx.organ)) reasons.push(`Listing hospital is not licensed to transplant ${ctx.organ.toLowerCase()}`);

    if (!d.bloodGroup) reasons.push('Donor blood group not recorded');
    else if (!aboCompatible(d.bloodGroup, c.bloodGroup)) reasons.push(`ABO incompatible (donor ${d.bloodGroup} → recipient ${c.bloodGroup})`);

    if (pos(v.hiv)) reasons.push('Donor HIV positive');
    if (pos(v.hbsag) && !c.consents?.hbvPositiveDonor) reasons.push('Donor HBsAg positive and recipient has not consented to HBV-positive organs');
    if (pos(v.hcv) && !c.consents?.hcvPositiveDonor) reasons.push('Donor HCV positive and recipient has not consented to HCV-positive organs');

    let mm: RankedEntry['hla'] = null;
    if (ctx.organ !== 'CORNEA') {
      mm = hlaMismatches(d.hla ?? {}, c.hla ?? {});
      if (op.requireNegativeVirtualCrossmatch) {
        const xm = virtualCrossmatch(d.hla ?? {}, c.unacceptable ?? []);
        if (xm.positive) reasons.push(`Virtual crossmatch positive (unacceptable antigens: ${xm.conflicts.join(', ')})`);
      }
    }

    // Organ specific eligibility: uterus is female to female.
    if (ctx.organ === 'UTERUS' && (d.sex !== 'F' || c.sex !== 'F')) reasons.push('Uterus transplant requires a female donor and a female recipient');

    if (op.sizeRatio && d.weightKg && c.weightKg) {
      const ratio = d.weightKg / c.weightKg;
      if (ratio < op.sizeRatio.min || ratio > op.sizeRatio.max) reasons.push(`Size mismatch (donor/recipient weight ratio ${ratio.toFixed(2)}, allowed ${op.sizeRatio.min}–${op.sizeRatio.max})`);
    }

    const route = h ? estimate(ctx.donorHospital, h) : null;
    const etaH = route ? route.best.etaMinutes / 60 : 0;
    const expectedCit = ctx.hoursSinceClamp + (ctx.hoursSinceClamp > 0 ? 0 : policy.retrievalBufferHours) + etaH;
    if (route && expectedCit > op.maxCitHours) reasons.push(`Expected cold-ischaemia ${expectedCit.toFixed(1)} h exceeds ${op.maxCitHours} h limit`);

    if (reasons.length) {
      excluded.push({ recipientId: c.id, registryId: c.registryId, hospitalId: c.hospitalId, reasons });
      continue;
    }

    const p = op.points;
    const b: Record<string, number> = {};
    const age = ageYears(c.dob, now);

    // Waiting time
    const waitStart = p.waitingFrom === 'DIALYSIS' && c.dialysisStart ? c.dialysisStart : c.listingDate;
    const waitYears = yearsSince(waitStart, now);
    if (p.waitingPerYear) b.waiting = round(Math.min(p.waitingCap, waitYears * p.waitingPerYear));

    // Medical urgency
    if (p.meldFactor && c.urgency?.meld) b.meld = round(c.urgency.meld * p.meldFactor);
    const statusPts = c.urgency?.status ? p.urgencyStatus[c.urgency.status] : undefined;
    if (statusPts) b.urgency = statusPts;

    // Immunology
    if (p.hlaMax && mm) {
      const weighted = mm.A + mm.B + 2 * mm.DR; // 0..8, DR counts double
      b.hla = round(p.hlaMax * (1 - weighted / 8));
      if (!mm.typed) notes.push('HLA typing incomplete; mismatches assumed worst-case');
    }
    if (c.cpra >= 95 && p.cpra95) b.sensitisation = p.cpra95;
    else if (c.cpra >= 80 && p.cpra80) b.sensitisation = p.cpra80;

    // Equity / special categories
    if (age < 18 && p.pediatric) b.paediatric = p.pediatric;
    if (p.ageMatch && ((d.age >= 60 && age >= 55) || (d.age < 35 && age < 35))) b.ageMatch = p.ageMatch;
    if (c.clinical?.priorLivingDonor && p.priorLivingDonor) b.priorLivingDonor = p.priorLivingDonor;
    if (p.aboIdentical && d.bloodGroup && aboIdentical(d.bloodGroup, c.bloodGroup)) b.aboIdentical = p.aboIdentical;

    // Locality (minimises ischaemia time)
    if (c.hospitalId === ctx.donorHospital.id && p.sameHospital) b.sameHospital = p.sameHospital;
    else if (h && h.district && h.district === ctx.donorHospital.district && p.sameDistrict) b.sameDistrict = p.sameDistrict;

    // AI: predicted 1-year graft survival
    let ai: RankedEntry['ai'] = null;
    if (policy.aiEnabled && p.aiWeight > 0) {
      ai = predictGraft(
        ctx.organ,
        d,
        {
          age,
          sex: c.sex,
          bloodGroup: c.bloodGroup,
          hla: c.hla ?? {},
          cpra: c.cpra,
          weightKg: c.weightKg,
          dialysisYears: c.dialysisStart ? yearsSince(c.dialysisStart, now) : 0,
          diabetes: c.clinical?.diabetes,
          meld: c.urgency?.meld,
          prevTransplants: c.clinical?.prevTransplants,
        },
        expectedCit,
      );
      if (ai) b.aiGraftSurvival = round(p.aiWeight * ai.probability);
    }

    let tier = 2;
    let tierLabel = 'Standard';
    if (c.urgency?.status === 'SUPER_URGENT' || c.urgency?.status === 'EMERGENCY') {
      tier = 0;
      tierLabel = 'Super-urgent';
    } else if (op.aboMode === 'IDENTICAL_FIRST' && d.bloodGroup && aboIdentical(d.bloodGroup, c.bloodGroup)) {
      tier = 1;
      tierLabel = 'ABO identical';
    } else if (op.aboMode === 'IDENTICAL_FIRST') {
      tierLabel = 'ABO compatible';
    }

    const total = round(Object.values(b).reduce((s, x) => s + x, 0));
    ranked.push({
      recipientId: c.id,
      registryId: c.registryId,
      hospitalId: c.hospitalId,
      hospitalName: h!.name,
      tier,
      tierLabel,
      total,
      breakdown: b,
      ai,
      distanceKm: route?.best.distanceKm ?? 0,
      etaMinutes: route?.best.etaMinutes ?? 0,
      transportMode: route?.best.mode ?? 'ROAD',
      expectedCitHours: round(expectedCit),
      hla: mm,
      notes,
    });
  }

  const listing = new Map(candidates.map((c) => [c.id, new Date(c.listingDate).getTime()]));
  ranked.sort(
    (a, b) =>
      a.tier - b.tier ||
      b.total - a.total ||
      listing.get(a.recipientId)! - listing.get(b.recipientId)! ||
      a.registryId.localeCompare(b.registryId),
  );
  return { ranked: ranked.map((r, i) => ({ ...r, rank: i + 1 })) as RankedEntry[], excluded };
}
