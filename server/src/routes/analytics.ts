import { Router, type Request } from 'express';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { isStateWide, requirePerm, requireStaff } from '../auth/session.js';
import { DECLINE_CODES } from '../domain/medical.js';


/** Last 12 calendar months: consented donors, organs transplanted (deceased + living), organs not used. */
export function monthlySeries(orgId: string | null) {
  return memo(`monthly:${orgId ?? 'state'}`, 5 * 60_000, () => computeMonthly(orgId));
}

async function computeMonthly(orgId: string | null) {
  const rows = await db.query<any>(
    `WITH months AS (SELECT to_char(date_trunc('month', now()) - (n || ' months')::interval, 'YYYY-MM') AS m FROM generate_series(0, 11) n)
     SELECT m.m AS month,
       (SELECT count(*)::int FROM donor_cases dc WHERE to_char(dc.created_at, 'YYYY-MM') = m.m AND dc.family->>'decision' = 'GRANTED' AND ($1::uuid IS NULL OR dc.hospital_id = $1)) AS donors,
       (SELECT count(*)::int FROM case_organs co JOIN donor_cases dc ON dc.id = co.case_id WHERE co.status = 'TRANSPLANTED' AND to_char(coalesce(dc.cross_clamp_at, co.updated_at), 'YYYY-MM') = m.m AND ($1::uuid IS NULL OR dc.hospital_id = $1 OR co.hospital_id = $1))
       + (SELECT count(*)::int FROM living_pairs lp WHERE lp.status = 'TRANSPLANTED' AND to_char(lp.updated_at, 'YYYY-MM') = m.m AND ($1::uuid IS NULL OR lp.hospital_id = $1)) AS transplants,
       (SELECT count(*)::int FROM case_organs co JOIN donor_cases dc ON dc.id = co.case_id WHERE co.status = 'DISCARDED' AND to_char(co.updated_at, 'YYYY-MM') = m.m AND ($1::uuid IS NULL OR dc.hospital_id = $1)) AS unused
     FROM months m ORDER BY m.m`,
    [orgId],
  );
  return rows;
}

export const publicRouter = Router();
export const analyticsRouter = Router();

/**
 * Tiny in-process cache for expensive aggregate reads. Stores the in-flight promise, so a burst
 * of concurrent requests triggers a single database computation (no stampede).
 */
const cache = new Map<string, { at: number; value: Promise<unknown> }>();
export function memo<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = fn().catch((e) => {
    cache.delete(key);
    throw e;
  });
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** Aggregate, de-identified transparency statistics (small counts are suppressed). */
publicRouter.get('/stats', async (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json(await memo('public-stats', 60_000, computePublicStats));
});

async function computePublicStats() {
  const one = async (sql: string) => (await db.one<{ n: number }>(sql))?.n ?? 0;
  const byOrgan = await db.query<any>(
    `SELECT organ, count(*) FILTER (WHERE status = 'ACTIVE')::int AS waiting,
            count(*) FILTER (WHERE status = 'TRANSPLANTED')::int AS transplanted FROM recipients GROUP BY organ ORDER BY organ`,
  );
  const organs = await db.query<any>(
    `SELECT organ, count(*) FILTER (WHERE status = 'TRANSPLANTED')::int AS used, count(*) FILTER (WHERE status = 'DISCARDED')::int AS discarded, count(*)::int AS total FROM case_organs GROUP BY organ`,
  );
  const suppress = (n: number) => (n > 0 && n < 5 ? '<5' : n);
  return {
    state: config.stateName,
    generatedAt: new Date().toISOString(),
    pledges: await one(`SELECT count(*)::int AS n FROM pledges WHERE status = 'ACTIVE'`),
    hospitals: await one(`SELECT count(*)::int AS n FROM organizations WHERE type = 'HOSPITAL' AND status = 'ACTIVE'`),
    deceasedDonors: await one(`SELECT count(*)::int AS n FROM donor_cases WHERE family->>'decision' = 'GRANTED'`),
    transplants: await one(`SELECT count(*)::int AS n FROM case_organs WHERE status = 'TRANSPLANTED'`) + (await one(`SELECT count(*)::int AS n FROM living_pairs WHERE status = 'TRANSPLANTED'`)),
    waiting: await one(`SELECT count(*)::int AS n FROM recipients WHERE status = 'ACTIVE'`),
    byOrgan: byOrgan.map((r) => ({ organ: r.organ, waiting: suppress(r.waiting), transplanted: suppress(r.transplanted) })),
    monthly: await monthlySeries(null),
    utilisation: organs.map((o) => ({ organ: o.organ, used: suppress(o.used), discarded: suppress(o.discarded), rate: o.total ? Math.round((o.used / o.total) * 100) : null })),
    livingTransplants: await one(`SELECT count(*)::int AS n FROM living_pairs WHERE status = 'TRANSPLANTED'`),
    blood: {
      donations12m: await one(`SELECT count(*)::int AS n FROM blood_donations WHERE collected_at > now() - interval '12 months' AND status <> 'DISCARDED'`),
      unitsGiven12m: await one(`SELECT count(*)::int AS n FROM blood_units WHERE status = 'ISSUED' AND issued_at > now() - interval '12 months'`),
      donors: await one(`SELECT count(*)::int AS n FROM blood_donors WHERE permanent_deferral IS NULL`),
      centres: await one(`SELECT count(*)::int AS n FROM organizations WHERE type = 'BLOOD_BANK' AND status = 'ACTIVE'`),
    },
  };
}

publicRouter.get('/hospitals', async (_req, res) => {
  res.json(await db.query(`SELECT id, name, city, district, lat, lng, capabilities FROM organizations WHERE type = 'HOSPITAL' AND status = 'ACTIVE' ORDER BY name`));
});

publicRouter.get('/verify-pledge/:no', async (req, res) => {
  const p = await db.one<any>(`SELECT p.pledge_no, p.status, p.created_at, u.name FROM pledges p JOIN users u ON u.id = p.user_id WHERE p.pledge_no = $1`, [req.params.no]);
  if (!p) return void res.json({ valid: false });
  const masked = p.name.split(' ').map((w: string) => w[0] + '•'.repeat(Math.max(1, w.length - 1))).join(' ');
  res.json({ valid: p.status === 'ACTIVE', pledgeNo: p.pledge_no, name: masked, since: p.created_at });
});

/** The allocation policy is public: anyone can see how patients are prioritised. */
publicRouter.get('/policy', async (_req, res) => {
  const { getActivePolicy } = await import('../allocation/service.js');
  res.json(await getActivePolicy());
});

publicRouter.get('/config', (_req, res) => {
  res.json({ state: config.stateName, stateCode: config.stateCode, demo: config.demoLogin || config.devShowOtp });
});

// ---------------- Operational analytics (SOTTO / hospital admin) ----------------
analyticsRouter.get('/overview', requireStaff, requirePerm('analytics.read'), async (req, res) => {
  const all = isStateWide(req);
  const org = req.user!.orgId;
  const scope = (col: string) => (all ? 'true' : `${col} = '${org}'`); // org is a server-side uuid, never user input
  const q = (sql: string) => db.query<any>(sql);

  const funnel = await q(
    `SELECT count(*)::int AS alerts,
            count(*) FILTER (WHERE stage NOT IN ('ALERT','BRAIN_DEATH_TESTING') OR EXISTS (SELECT 1 FROM brain_death_tests t WHERE t.case_id = dc.id AND t.test_no = 2 AND t.result = 'CONFIRMED'))::int AS certified,
            count(*) FILTER (WHERE family->>'decision' = 'GRANTED')::int AS consented,
            count(*) FILTER (WHERE family->>'decision' = 'REFUSED')::int AS refused,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM case_organs co WHERE co.case_id = dc.id AND co.status = 'TRANSPLANTED'))::int AS utilised
       FROM donor_cases dc WHERE ${scope('dc.hospital_id')}`,
  );
  const organs = await q(
    `SELECT co.organ, count(*)::int AS total, count(*) FILTER (WHERE co.status = 'TRANSPLANTED')::int AS transplanted,
            count(*) FILTER (WHERE co.status = 'DISCARDED')::int AS discarded, count(*) FILTER (WHERE co.status = 'ESCALATED')::int AS escalated,
            round(avg(co.non_util_risk)::numeric, 3) AS avg_risk
       FROM case_organs co JOIN donor_cases dc ON dc.id = co.case_id WHERE ${scope('dc.hospital_id')} GROUP BY co.organ ORDER BY co.organ`,
  );
  const declines = await q(`SELECT decline_code AS code, count(*)::int AS n FROM offers f WHERE f.status = 'DECLINED' AND ${scope('f.hospital_id')} GROUP BY decline_code ORDER BY n DESC`);
  const responseTimes = await q(
    `SELECT co.organ, round(avg(extract(epoch FROM (f.responded_at - f.sent_at)) / 60)::numeric, 1) AS avg_minutes, count(*)::int AS n
       FROM offers f JOIN case_organs co ON co.id = f.case_organ_id WHERE f.responded_at IS NOT NULL AND ${scope('f.hospital_id')} GROUP BY co.organ`,
  );
  const timeToPlacement = await q(
    `SELECT co.organ, round(avg(extract(epoch FROM (f.responded_at - ar.created_at)) / 60)::numeric, 1) AS avg_minutes
       FROM offers f JOIN allocation_runs ar ON ar.id = f.run_id JOIN case_organs co ON co.id = f.case_organ_id
      WHERE f.status = 'ACCEPTED' AND ${scope('f.hospital_id')} GROUP BY co.organ`,
  );
  // Equity monitoring: who gets transplanted relative to who is waiting.
  const equitySex = await q(
    `SELECT sex, count(*) FILTER (WHERE status = 'ACTIVE')::int AS waiting, count(*) FILTER (WHERE status = 'TRANSPLANTED')::int AS transplanted FROM recipients r WHERE ${scope('r.hospital_id')} GROUP BY sex`,
  );
  const equityDistrict = await q(
    `SELECT coalesce(district, 'Unknown') AS district, count(*) FILTER (WHERE status = 'ACTIVE')::int AS waiting, count(*) FILTER (WHERE status = 'TRANSPLANTED')::int AS transplanted
       FROM recipients r WHERE ${scope('r.hospital_id')} GROUP BY 1 ORDER BY waiting DESC LIMIT 15`,
  );
  const livingDonorSex = await q(`SELECT donor_sex AS sex, count(*)::int AS n FROM living_pairs lp WHERE ${scope('lp.hospital_id')} GROUP BY donor_sex`);
  const pendingWork = all
    ? await q(
        `SELECT (SELECT count(*)::int FROM approvals WHERE status = 'PENDING') AS approvals,
                (SELECT count(*)::int FROM risk_flags WHERE resolved_at IS NULL) AS open_flags,
                (SELECT count(*)::int FROM break_glass WHERE reviewed_at IS NULL) AS unreviewed_break_glass,
                (SELECT count(*)::int FROM organizations WHERE status = 'PENDING') AS pending_hospitals`,
      )
    : await db.query<any>(
        `SELECT (SELECT count(*)::int FROM approvals WHERE status = 'PENDING' AND org_scope = $1) AS approvals,
                NULL::int AS open_flags,
                (SELECT count(*)::int FROM break_glass g JOIN users u ON u.id = g.user_id WHERE g.reviewed_at IS NULL AND u.org_id = $1) AS unreviewed_break_glass,
                NULL::int AS pending_hospitals`,
        [org],
      );
  res.json({
    scope: all ? 'STATE' : 'HOSPITAL',
    funnel: funnel[0],
    organs,
    declines: declines.map((d) => ({ ...d, label: DECLINE_CODES[d.code as keyof typeof DECLINE_CODES] ?? d.code })),
    responseTimes,
    timeToPlacement,
    equity: { sex: equitySex, district: equityDistrict, livingDonorSex },
    pendingWork: pendingWork[0],
    monthly: await monthlySeries(all ? null : org),
  });
});

/** Dashboard counters for the signed-in staff member's workspace (also used by the AI briefing). */
export async function workspaceCounts(req: Request) {
  const all = isStateWide(req);
  const org = req.user!.orgId;
  const one = async (sql: string, p: unknown[]) => (await db.one<{ n: number }>(sql, p))?.n ?? 0;
  return {
    pendingOffers: await one(`SELECT count(*)::int AS n FROM offers WHERE status = 'PENDING' AND ($1::boolean OR hospital_id = $2)`, [all, org]),
    activeCases: await one(`SELECT count(*)::int AS n FROM donor_cases WHERE stage NOT IN ('CLOSED','NOT_PROCEEDING') AND ($1::boolean OR hospital_id = $2)`, [all, org]),
    waitingList: await one(`SELECT count(*)::int AS n FROM recipients WHERE status = 'ACTIVE' AND ($1::boolean OR hospital_id = $2)`, [all, org]),
    inTransit: await one(`SELECT count(*)::int AS n FROM case_organs co JOIN donor_cases dc ON dc.id = co.case_id WHERE co.status IN ('ACCEPTED','RETRIEVED','IN_TRANSIT') AND ($1::boolean OR dc.hospital_id = $2 OR co.hospital_id = $2)`, [all, org]),
    pendingApprovals: await one(`SELECT count(*)::int AS n FROM approvals WHERE status = 'PENDING' AND requested_by <> $3 AND ($1::boolean OR org_scope = $2)`, [all, org, req.user!.id]),
    pendingCrossmatches: await one(`SELECT count(*)::int AS n FROM offers WHERE status = 'ACCEPTED' AND crossmatch->>'status' = 'PENDING' AND ($1::boolean OR hospital_id = $2)`, [all, org]),
    livingPairs: await one(`SELECT count(*)::int AS n FROM living_pairs WHERE status NOT IN ('TRANSPLANTED','REJECTED','WITHDRAWN') AND ($1::boolean OR hospital_id = $2)`, [all, org]),
    pendingUpdates: await one(`SELECT count(*)::int AS n FROM citizen_updates WHERE status = 'DRAFT' AND ($1::boolean OR hospital_id = $2)`, [all, org]),
    awaitingTests: await one(`SELECT count(*)::int AS n FROM donor_cases WHERE stage IN ('ALERT','BRAIN_DEATH_TESTING') AND ($1::boolean OR hospital_id = $2)`, [all, org]),
    awaitingConsent: await one(`SELECT count(*)::int AS n FROM donor_cases WHERE stage = 'FAMILY_CONSENT' AND ($1::boolean OR hospital_id = $2)`, [all, org]),
    upcomingHearings: await one(`SELECT count(*)::int AS n FROM committee_hearings WHERE decision IS NULL AND scheduled_at > now() - interval '1 day'`, []),
    escalated: all ? await one(`SELECT count(*)::int AS n FROM case_organs WHERE status = 'ESCALATED'`, []) : 0,
    openFlags: all ? await one(`SELECT count(*)::int AS n FROM risk_flags WHERE resolved_at IS NULL`, []) : 0,
    pendingHospitals: all ? await one(`SELECT count(*)::int AS n FROM organizations WHERE status = 'PENDING'`, []) : 0,
    unreviewedBreakGlass: await one(`SELECT count(*)::int AS n FROM break_glass g JOIN users u ON u.id = g.user_id WHERE g.reviewed_at IS NULL AND ($1::boolean OR u.org_id = $2)`, [all, org]),
    thotaDaysLeft: org ? ((await db.one<{ d: number | null }>(`SELECT (thota_valid_until - current_date)::int AS d FROM organizations WHERE id = $1`, [org]))?.d ?? null) : null,
    pendingSignatures: await one(`SELECT count(*)::int AS n FROM esign_signatures s JOIN esign_requests r ON r.id = s.request_id WHERE s.signer_user_id = $1 AND s.status = 'PENDING' AND r.status = 'PENDING'`, [req.user!.id]),
    staffWithoutMfa: await one(`SELECT count(*)::int AS n FROM users WHERE kind = 'STAFF' AND status = 'ACTIVE' AND NOT mfa_enabled AND ($1::boolean OR org_id = $2)`, [all, org]),
  };
}

analyticsRouter.get('/workspace', requireStaff, async (req, res) => {
  res.json(await workspaceCounts(req));
});
