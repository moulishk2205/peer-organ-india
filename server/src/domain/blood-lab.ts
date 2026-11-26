/**
 * Blood centre laboratory and quality rules: ABO/Rh grouping (forward and reverse), ISBT 128
 * donation numbers, irradiation and leukoreduction, component quality control, storage
 * equipment ranges, unit returns, emergency release and lookback. Values follow the DGHS /
 * NBTC standards for blood centres; each State should confirm them against its own SOPs.
 */
import { componentCompatible, type BG, type Component } from './blood.js';

const day = 86400_000;

// ===================================================================== grouping
/** Agglutination results. Forward: patient cells against reagents. Reverse: patient plasma against reagent cells. */
export type GroupingReactions = { antiA: boolean; antiB: boolean; antiD: boolean; aCells: boolean; bCells: boolean; oCells?: boolean };
export type GroupingResult = { group: BG | null; forward: string; reverse: string; discrepancy: string | null };

export function interpretGrouping(r: GroupingReactions): GroupingResult {
  const forward = r.antiA && r.antiB ? 'AB' : r.antiA ? 'A' : r.antiB ? 'B' : 'O';
  const reverse = r.aCells && r.bCells ? 'O' : r.aCells ? 'B' : r.bCells ? 'A' : 'AB';
  const rh = r.antiD ? '+' : '-';
  // Bombay phenotype: cells type as O, plasma also reacts with O cells (anti-H).
  if (forward === 'O' && reverse === 'O' && r.oCells) return { group: `Oh${rh}` as BG, forward, reverse, discrepancy: null };
  if (r.oCells) return { group: null, forward, reverse, discrepancy: 'Plasma reacted with O cells: investigate for an irregular or cold antibody' };
  if (forward !== reverse) return { group: null, forward, reverse, discrepancy: `Forward group ${forward} does not match reverse group ${reverse}` };
  return { group: `${forward}${rh}` as BG, forward, reverse, discrepancy: null };
}

/** Components containing a meaningful amount of donor plasma, withheld when the antibody screen is positive. */
export const PLASMA_RICH: Component[] = ['WHOLE_BLOOD', 'FFP', 'CRYO', 'PLATELETS', 'SDP'];

// ===================================================================== ISBT 128
const ISBT_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ*';

/** ISO 7064 Mod 37-2 check character for a 13 character Donation Identification Number. */
export function isbtCheckChar(din: string): string {
  let s = 0;
  for (const ch of din.toUpperCase()) {
    const v = ISBT_CHARS.indexOf(ch);
    if (v < 0 || v > 35) throw new Error(`Invalid DIN character ${ch}`);
    s = ((s + v) * 2) % 37;
  }
  return ISBT_CHARS[(38 - s) % 37];
}

/** DIN = facility identification number (5) + year (2) + sequence (6). */
export function makeDin(fin: string, year: number, seq: number): string {
  if (!/^[A-Z][0-9A-Z]{4}$/.test(fin)) throw new Error('Facility identification number must be 5 characters');
  return `${fin}${String(year % 100).padStart(2, '0')}${String(seq).padStart(6, '0')}`;
}

export const formatDin = (din: string) => `${din.slice(0, 5)} ${din.slice(5, 7)} ${din.slice(7)}`;

// ===================================================================== processing
export const SPECIAL_REQUIREMENTS = { IRRADIATED: 'Irradiated', LEUKOREDUCED: 'Leukoreduced' } as const;
export type SpecialRequirement = keyof typeof SPECIAL_REQUIREMENTS;

/** Irradiation prevents transfusion-associated graft versus host disease. Returns a reason it is not allowed, or null. */
export function irradiationBlocker(component: Component, collectedAt: Date, now = new Date()): string | null {
  if (component === 'FFP' || component === 'CRYO') return 'Plasma and cryoprecipitate do not need irradiation';
  if ((component === 'PRBC' || component === 'WHOLE_BLOOD') && now.getTime() - collectedAt.getTime() > 14 * day) return 'Red cells can be irradiated only within 14 days of collection';
  return null;
}

/** Irradiated red cells expire 14 days after irradiation and never more than 28 days after collection. */
export function expiryAfterIrradiation(component: Component, collectedAt: Date, irradiatedAt: Date, currentExpiry: Date): Date {
  if (component !== 'PRBC' && component !== 'WHOLE_BLOOD') return currentExpiry;
  return new Date(Math.min(currentExpiry.getTime(), irradiatedAt.getTime() + 14 * day, collectedAt.getTime() + 28 * day));
}

/** Pre-storage leukoreduction must be done within 48 hours of collection. */
export function leukoreductionBlocker(component: Component, collectedAt: Date, now = new Date()): string | null {
  if (component === 'FFP' || component === 'CRYO') return 'Leukoreduction applies to red cells and platelets';
  if (now.getTime() - collectedAt.getTime() > 48 * 3600_000) return 'Pre-storage leukoreduction must be done within 48 hours of collection';
  return null;
}

export function meetsRequirements(unit: { irradiated_at?: string | Date | null; leukoreduced?: boolean }, reqs: readonly string[]): string | null {
  if (reqs.includes('IRRADIATED') && !unit.irradiated_at) return 'needs irradiated blood';
  if (reqs.includes('LEUKOREDUCED') && !unit.leukoreduced) return 'needs leukoreduced blood';
  return null;
}

// ===================================================================== quality control
type Spec = { key: string; label: string; min?: number; max?: number };
/** Component quality specifications (DGHS standards, Drugs & Cosmetics Rules Schedule F Part XII-B). */
export const QC_SPECS: Record<Component, Spec[]> = {
  WHOLE_BLOOD: [{ key: 'hbPerUnit', label: 'Haemoglobin (g per unit)', min: 45 }, { key: 'volumeMl', label: 'Volume (ml)', min: 315, max: 495 }],
  PRBC: [{ key: 'haematocrit', label: 'Haematocrit (%)', min: 50, max: 70 }, { key: 'hbPerUnit', label: 'Haemoglobin (g per unit)', min: 40 }],
  PLATELETS: [{ key: 'plateletCount', label: 'Platelets (× 10¹⁰ per unit)', min: 4.5 }, { key: 'pH', label: 'pH at expiry', min: 6.4 }],
  SDP: [{ key: 'plateletCount', label: 'Platelets (× 10¹¹ per unit)', min: 3 }, { key: 'pH', label: 'pH at expiry', min: 6.4 }],
  FFP: [{ key: 'factorVIII', label: 'Factor VIII (IU per ml)', min: 0.7 }],
  CRYO: [{ key: 'factorVIII', label: 'Factor VIII (IU per bag)', min: 80 }, { key: 'fibrinogen', label: 'Fibrinogen (mg per bag)', min: 150 }],
};

/** Test 1% of units prepared, at least 4 a month (or all if fewer were made). */
export const qcRequired = (prepared: number) => Math.min(prepared, Math.max(4, Math.ceil(prepared * 0.01)));

export function evaluateQc(component: Component, values: Record<string, number>): { pass: boolean; failures: string[] } {
  const failures: string[] = [];
  for (const s of QC_SPECS[component]) {
    const v = values[s.key];
    if (v === undefined || Number.isNaN(v)) failures.push(`${s.label}: not measured`);
    else if (s.min !== undefined && v < s.min) failures.push(`${s.label} ${v} is below ${s.min}`);
    else if (s.max !== undefined && v > s.max) failures.push(`${s.label} ${v} is above ${s.max}`);
  }
  return { pass: failures.length === 0, failures };
}

// ===================================================================== storage
export const STORAGE_KINDS = {
  RED_CELL_FRIDGE: { label: 'Blood bank refrigerator', minC: 2, maxC: 6, components: ['WHOLE_BLOOD', 'PRBC'] as Component[] },
  PLATELET_AGITATOR: { label: 'Platelet incubator and agitator', minC: 20, maxC: 24, components: ['PLATELETS', 'SDP'] as Component[] },
  PLASMA_FREEZER: { label: 'Plasma deep freezer', minC: -80, maxC: -30, components: ['FFP', 'CRYO'] as Component[] },
} as const;
export type StorageKind = keyof typeof STORAGE_KINDS;

export const outOfRange = (kind: StorageKind, tempC: number) => tempC < STORAGE_KINDS[kind].minC || tempC > STORAGE_KINDS[kind].maxC;

// ===================================================================== returns
/** Whether an issued, untransfused unit sent back to the blood centre can go back into stock. */
export function returnDecision(component: Component, r: { minutesOut: number; storedCorrectly: boolean; sealIntact: boolean }): { restock: boolean; reason: string } {
  if (!r.sealIntact) return { restock: false, reason: 'Seal broken or bag entered' };
  if (component === 'FFP' || component === 'CRYO') return { restock: false, reason: 'Thawed plasma and cryoprecipitate cannot be refrozen' };
  if (component === 'PLATELETS' || component === 'SDP') {
    return r.minutesOut <= 30 && r.storedCorrectly ? { restock: true, reason: 'Returned within 30 minutes at room temperature' } : { restock: false, reason: 'Platelets out of controlled storage too long or refrigerated' };
  }
  if (r.minutesOut <= 30) return { restock: true, reason: 'Returned within 30 minutes' };
  if (r.storedCorrectly) return { restock: true, reason: 'Kept in a validated 2 to 10 °C transport box' };
  return { restock: false, reason: 'Red cells out of controlled storage for more than 30 minutes' };
}

// ===================================================================== emergency release
/**
 * Uncrossmatched red cells for a bleeding patient. Without a group confirmed on a current sample
 * only O negative may be given (Bombay patients only Bombay). With a confirmed group, any
 * ABO/Rh compatible unit may be given while the crossmatch is completed afterwards.
 */
export function emergencyUnitBlocker(component: Component, unitGroup: string, patientGroup: string, groupConfirmed: boolean): string | null {
  const redCells = component === 'PRBC' || component === 'WHOLE_BLOOD';
  if (redCells && patientGroup.startsWith('Oh') && !unitGroup.startsWith('Oh')) return 'Bombay patients can only receive Bombay red cells';
  if (!componentCompatible(component, unitGroup, patientGroup)) return `${unitGroup} is not compatible with ${patientGroup}`;
  if (!redCells) return null;
  if (!groupConfirmed && unitGroup !== 'O-') return 'Without a confirmed patient group only O negative red cells can be released';
  return null;
}

// ===================================================================== lookback
/** Earlier donations from a donor who now tests reactive are traced for this many days. */
export const LOOKBACK_DAYS = 365;
