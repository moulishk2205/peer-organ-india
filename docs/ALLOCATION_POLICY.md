# Allocation policy

The policy is data, not code. It lives in the `policies` table, it is versioned, and a new version becomes active only after a **second SOTTO officer approves it**. Every allocation run stores the policy version it used, so any ranking can be reproduced. The active policy is public (`GET /api/public/policy`).

## Order of operations (`server/src/allocation/engine.ts`)
1. **Hard medical filters.** A candidate is excluded, with the reason shown, when:
   - the listing hospital is not active or not licensed for the organ;
   - the blood groups are ABO incompatible;
   - the virtual crossmatch is positive (donor antigen is on the recipient's unacceptable list);
   - the size ratio is out of range (heart, lungs, liver, intestine);
   - the donor is HIV positive, or HBV/HCV positive without the recipient's consent;
   - the expected cold-ischaemia time (time since clamp, or a retrieval buffer, plus the ETA of the fastest feasible transport) exceeds the organ's limit.
2. **Tiers.** Super-urgent and emergency patients come first. For kidneys, ABO-identical candidates are ranked before ABO-compatible ones, which protects group O patients.
3. **Points.** Each line is shown separately:

| Line | Kidney | Liver | Heart / Lungs | Pancreas | Cornea |
|---|---|---|---|---|---|
| Waiting time | 4/yr from dialysis start (cap 32) | 1/yr (cap 5) | 2/yr (cap 10) | 2/yr (cap 12) | 5/yr (cap 50) |
| Urgency | – | 1.5 × MELD; super-urgent tier | status 1/2/3 = 60/30/5 (lungs 50/25/5) | – | emergency tier |
| HLA match | 10 × (1 − (A+B+2·DR)/8) | – | – | 4 × … | – |
| Sensitisation | cPRA ≥80: 6; ≥95: 12 | – | – | – | – |
| Paediatric (<18) | 12 | 15 | 10 | 10 | 20 |
| Age matching | 3 | – | – | – | – |
| Prior living donor | 10 | 10 | 10 | 10 | – |
| ABO identical | 2 | 2 | 2 | 2 | – |
| Same hospital / district | 3 / 1.5 | 2 / 1 | 2 / 1 | 2 / 1 | 2 / 1 |
| **AI graft survival** | 5 × P(1-yr survival) | same | same | same | off |

4. **Ties.** Broken by earliest listing date, then registry ID.

## What the engine cannot see
The candidate record passed to the engine has **no religion, caste, income, gender-identity, or faith/care-preference fields** (`Candidate` type; a unit test enforces this). Sex is used only by the AI model, as a donor/recipient size and physiology covariate for hearts. Its effect is bounded and visible.

## Offers
- Response windows (minutes): heart and lungs 20, liver, pancreas and intestine 30, kidney 45, cornea 120. Each window is capped at a quarter of the remaining viability.
- Fast-track: if non-utilisation risk ≥ threshold (0.5–0.6) or after 3–4 declines, offers go to 3 centres in parallel. The first to accept wins (row-level locks).
- Overrides need a SOTTO officer, a written reason, and a second officer's approval, and they are audited.
