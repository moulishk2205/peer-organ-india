import { db } from '../db/index.js';
import { notifyState } from '../notify/notify.js';
import { audit, SYSTEM_ACTOR } from '../audit/audit.js';

/**
 * Anti-trafficking and integrity flags. Raised automatically by rules; reviewed and
 * resolved (with a written resolution) by SOTTO officers. Every flag is audited.
 */
export async function raiseFlag(entityType: string, entityId: string, code: string, severity: 'LOW' | 'MEDIUM' | 'HIGH', details: string) {
  const existing = await db.one('SELECT id FROM risk_flags WHERE entity_type = $1 AND entity_id = $2 AND code = $3 AND resolved_at IS NULL', [entityType, entityId, code]);
  if (existing) return;
  const f = await db.one<any>('INSERT INTO risk_flags(entity_type, entity_id, code, severity, details) VALUES ($1,$2,$3,$4,$5) RETURNING id', [entityType, entityId, code, severity, details]);
  await audit(SYSTEM_ACTOR, 'flag.raised', entityType, entityId, { flagId: f.id, code, severity });
  if (severity !== 'LOW') await notifyState({ type: 'flag', severity: severity === 'HIGH' ? 'critical' : 'warning', title: `Integrity flag (${severity}): ${code.replace(/_/g, ' ').toLowerCase()}`, body: details, link: '/staff/admin/flags' });
}

export const flagRecipient = (id: string, code: string, sev: 'LOW' | 'MEDIUM' | 'HIGH', details: string) => raiseFlag('recipient', id, code, sev, details);

export async function hasOpenHighFlags(entityType: string, entityId: string) {
  const r = await db.one(`SELECT id FROM risk_flags WHERE entity_type = $1 AND entity_id = $2 AND severity = 'HIGH' AND resolved_at IS NULL`, [entityType, entityId]);
  return !!r;
}
