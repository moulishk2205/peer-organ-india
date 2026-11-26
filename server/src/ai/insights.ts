import { aboIdentical, hlaMismatches, MAX_CIT_HOURS, type Hla } from '../domain/medical.js';
import { FEATURE_LABELS } from './features.js';

/**
 * Clinical insight layer for the compatibility checker and organ offers.
 *
 * Turns the medical facts, the rule checks and the AI explanation into a short, plain-language
 * list of potential benefits, risks and things to consider for a specific donor–recipient pair.
 * Every insight is deterministic and traceable to a data point (no generated free text), and the
 * list is decision support for the transplant team — never a recommendation to accept or decline.
 */
export type Insight = { kind: 'pro' | 'con' | 'consider'; title: string; detail: string; basis: 'rule' | 'ai' };

type D = { age: number; sex?: string; bloodGroup: string; hla?: Hla; weightKg?: number | null; creatinine?: number | null; diabetes?: boolean; hypertension?: boolean; causeOfDeath?: string | null; hcvPositive?: boolean };
type R = { age: number; sex?: string; bloodGroup: string; hla?: Hla; cpra?: number; weightKg?: number | null; dialysisYears?: number; diabetes?: boolean; meld?: number; prevTransplants?: number; urgencyStatus?: string };
type Ai = { probability: number; contributions: { feature: string; value: number; effect: number }[] } | null;

export function buildInsights(input: { organ: string; donor: D; recipient: R; citHours: number; ai: Ai; compatible: boolean; nonUtilRisk?: number | null }): Insight[] {
  const { organ, donor: d, recipient: r, citHours, ai } = input;
  const out: Insight[] = [];
  const add = (kind: Insight['kind'], title: string, detail: string, basis: Insight['basis'] = 'rule') => out.push({ kind, title, detail, basis });
  const kidneyLike = organ === 'KIDNEY' || organ === 'PANCREAS';
  const max = MAX_CIT_HOURS[organ as keyof typeof MAX_CIT_HOURS] ?? 24;

  if (!input.compatible) {
    add('con', 'Fails a hard medical rule', 'This pair would not be offered: see the failed rule above. Insights below are informational only.');
  }

  // --- Immunology ---
  if (d.hla && r.hla && organ !== 'CORNEA') {
    const mm = hlaMismatches(d.hla, r.hla);
    if (kidneyLike) {
      if (mm.typed && mm.DR === 0) add('pro', 'No HLA-DR mismatch', 'DR matching has the strongest effect on long-term kidney graft survival and lowers the risk of rejection.');
      if (mm.typed && mm.total <= 2) add('pro', `Well matched (${mm.total}/6 mismatches)`, 'Fewer mismatches reduce the risk of sensitisation, which matters if the patient ever needs another transplant.');
      if (mm.DR === 2) add('con', 'Two HLA-DR mismatches', 'Higher risk of acute rejection; the team may consider stronger induction immunosuppression.');
      if (!mm.typed) add('consider', 'HLA typing incomplete', 'Mismatch counts assume the worst case until full typing is available.');
    }
  }
  if ((r.cpra ?? 0) >= 80 && input.compatible) add('pro', `Rare opportunity for a highly sensitised patient (cPRA ${r.cpra}%)`, 'Most donors are incompatible for this patient; a negative virtual crossmatch makes this an uncommon chance. A physical crossmatch is still required.');
  if ((r.prevTransplants ?? 0) > 0) add('consider', 'Previous transplant', 'Re-transplant recipients carry higher immunological risk; review donor-specific antibody history.');

  // --- ABO ---
  if (aboIdentical(d.bloodGroup, r.bloodGroup)) add('pro', 'ABO identical', `Donor and recipient share blood group ${d.bloodGroup.replace(/[+-]/, '')}.`);

  // --- Donor quality ---
  if (d.age < 40) add('pro', `Young donor (${d.age} y)`, 'Organs from younger donors generally function for longer.');
  const ecd = d.age >= 60 || (d.age >= 50 && [d.hypertension, (d.creatinine ?? 0) > 1.5, /stroke|cva|haemorrhage|hemorrhage/i.test(d.causeOfDeath ?? '')].filter(Boolean).length >= 2);
  if (ecd && kidneyLike) add('con', 'Expanded-criteria donor profile', 'Expected graft lifespan is shorter. These kidneys often still give a clear survival benefit to older recipients or those who have waited long on dialysis.');
  if ((d.creatinine ?? 0) > 1.5) add('consider', `Donor creatinine ${d.creatinine} mg/dL`, 'Often reflects acute injury around brain death and may recover, but raises the chance of delayed graft function (temporary dialysis after transplant).');
  if (d.diabetes) add('consider', 'Donor had diabetes', 'Review biopsy or organ assessment where available.');
  if (d.hcvPositive) add('consider', 'HCV-positive donor', 'Requires the recipient’s informed consent; modern antivirals cure transmitted HCV in almost all cases. Accepting can shorten waiting time substantially.');

  // --- Recipient benefit ---
  if (kidneyLike && (r.dialysisYears ?? 0) >= 5) add('pro', `${r.dialysisYears} years on dialysis`, 'Long dialysis exposure steadily raises mortality; transplantation offers a large survival benefit for this patient.');
  if (organ === 'LIVER' && (r.meld ?? 0) >= 30) add('pro', `High MELD (${r.meld})`, 'Very high short-term mortality without transplant, so the expected benefit is large.');
  if (r.urgencyStatus === 'SUPER_URGENT' || r.urgencyStatus === '1') add('pro', 'Highest medical urgency', 'The patient is at immediate risk without a transplant.');
  if (r.age < 30 && d.age >= 60) add('consider', 'Large donor–recipient age gap', 'A young recipient may outlive an older graft and need a second transplant later.');
  if (r.diabetes) add('consider', 'Recipient has diabetes', 'Plan tight glucose control after transplant; steroid-sparing protocols may help.');

  // --- Size & logistics ---
  if (d.weightKg && r.weightKg) {
    const ratio = d.weightKg / r.weightKg;
    if ((organ === 'HEART' || organ === 'LUNGS') && ratio < 0.85) add('con', `Smaller donor (weight ratio ${ratio.toFixed(2)})`, 'Undersized hearts and lungs carry a higher risk of early graft dysfunction.');
    if ((organ === 'HEART' || organ === 'LUNGS') && d.sex === 'F' && r.sex === 'M') add('consider', 'Female donor to male recipient', 'Check predicted heart mass / lung capacity, not weight alone.');
    if (organ === 'LIVER' && (ratio < 0.6 || ratio > 1.8)) add('consider', `Weight ratio ${ratio.toFixed(2)}`, 'Assess graft-to-recipient size (small-for-size or large-for-size risk).');
  }
  const frac = citHours / max;
  if (frac <= 0.35) add('pro', `Short expected cold-ischaemia (${citHours.toFixed(1)} h)`, 'Less ischaemic injury and a lower chance of delayed function.');
  else if (frac >= 0.7) add('con', `Long expected cold-ischaemia (${citHours.toFixed(1)} of ${max} h)`, 'Every extra hour adds injury. Expedite transport (green corridor / air) and theatre readiness.');

  if (input.nonUtilRisk !== undefined && input.nonUtilRisk !== null && input.nonUtilRisk >= 0.5)
    add('consider', `High risk this organ goes unused (${Math.round(input.nonUtilRisk * 100)}%)`, 'Several centres may decline it. For a suitable patient, accepting can turn a likely discard into a transplant.', 'ai');

  // --- AI summary ---
  if (ai) {
    const p = Math.round(ai.probability * 100);
    if (ai.probability >= 0.85) add('pro', `AI: predicted 1-year graft survival ${p}%`, 'Above the typical range for this organ.', 'ai');
    else if (ai.probability < 0.7) add('con', `AI: predicted 1-year graft survival ${p}%`, 'Below the typical range. Review the factors driving the estimate before deciding.', 'ai');
    const worst = ai.contributions.filter((c) => c.effect <= -0.02).slice(0, 2);
    for (const c of worst) add('consider', `AI flags: ${FEATURE_LABELS[c.feature] ?? c.feature}`, `This factor lowers the predicted survival by about ${Math.abs(Math.round(c.effect * 100))} percentage points.`, 'ai');
  }

  const order = { pro: 0, con: 1, consider: 2 };
  return out.sort((a, b) => order[a.kind] - order[b.kind]).slice(0, 12);
}
