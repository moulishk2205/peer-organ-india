import { config } from './config.js';
import { db } from './db/index.js';
import { expireOffers, getActivePolicy } from './allocation/service.js';
import { hoursSince } from './domain/logistics.js';
import { notifyOrgRoles, notifyState } from './notify/notify.js';
import { audit, SYSTEM_ACTOR } from './audit/audit.js';
import { expireBloodUnits } from './routes/blood.js';
import { donorReminders, simulateStorageProbes, storageWatch, syncERaktKosh } from './blood/service.js';
import { expireSignatureRequests } from './esign/service.js';

let timer: NodeJS.Timeout | null = null;
let running = false;
let lastHourly = 0;

/** Warn once when an organ in the pipeline has less than 25% of its viability window left. */
async function viabilityWatch() {
  const policy = await getActivePolicy();
  const rows = await db.query<any>(
    `SELECT co.id, co.organ, co.status, co.hospital_id, co.quality, dc.cross_clamp_at, dc.case_no, dc.hospital_id AS donor_hospital, dc.id AS case_id
       FROM case_organs co JOIN donor_cases dc ON dc.id = co.case_id
      WHERE co.status IN ('ALLOCATING','ACCEPTED','RETRIEVED','IN_TRANSIT') AND dc.cross_clamp_at IS NOT NULL`,
  );
  for (const r of rows) {
    const max = policy.config.organs[r.organ]?.maxCitHours ?? 24;
    const left = max - hoursSince(r.cross_clamp_at);
    const level = left <= 0 ? 'expired' : left < max * 0.25 ? 'low' : null;
    if (!level || r.quality?.viabilityAlert === level) continue;
    await db.query(`UPDATE case_organs SET quality = quality || $2::jsonb WHERE id = $1`, [r.id, JSON.stringify({ viabilityAlert: level })]);
    const title = level === 'expired' ? `${r.organ} (${r.case_no}) has exceeded its viability window` : `${r.organ} (${r.case_no}) — under ${Math.max(0, left).toFixed(1)} h viability left`;
    const p = { type: 'viability', severity: 'critical' as const, title, link: `/staff/cases/${r.case_id}` };
    await notifyOrgRoles(r.donor_hospital, ['TRANSPLANT_COORDINATOR', 'LOGISTICS'], p, { sms: true });
    if (r.hospital_id) await notifyOrgRoles(r.hospital_id, ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'], p, { sms: true });
    await notifyState(p);
    await audit(SYSTEM_ACTOR, 'viability.alert', 'case_organ', r.id, { level, hoursLeft: left });
  }
}

async function housekeeping() {
  await db.query(`DELETE FROM otp_challenges WHERE expires_at < now() - interval '1 day'`);
  await db.query(`DELETE FROM sessions WHERE expires_at < now() - interval '7 days'`);
}

async function tick() {
  if (running) return;
  running = true;
  try {
    await expireOffers();
    await viabilityWatch();
    await expireBloodUnits();
    await expireSignatureRequests();
    await simulateStorageProbes();
    await storageWatch();
    if (Date.now() - lastHourly > 3600_000) {
      lastHourly = Date.now();
      await donorReminders();
      await syncERaktKosh();
    }
    if (Math.random() < 0.05) await housekeeping();
  } catch (e) {
    console.error('[jobs] tick failed', e);
  } finally {
    running = false;
  }
}

export function startJobs() {
  if (timer || config.isTest) return;
  timer = setInterval(() => void tick(), config.jobIntervalMs);
  void tick();
}
export function stopJobs() {
  if (timer) clearInterval(timer);
  timer = null;
}
export const runJobsOnce = tick;
