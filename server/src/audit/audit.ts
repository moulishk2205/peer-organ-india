import { db } from '../db/index.js';
import { sha256 } from '../lib/crypto.js';

export type Actor = { userId: string | null; orgId: string | null; ip?: string | null };
export const SYSTEM_ACTOR: Actor = { userId: null, orgId: null, ip: null };

export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(',')}}`;
}

const GENESIS = '0'.repeat(64);

function entryHash(prev: string, e: { ts: string; actor_id: string | null; actor_org_id: string | null; action: string; entity_type: string | null; entity_id: string | null; data: unknown }) {
  return sha256(prev + stableStringify({ ts: e.ts, actor: e.actor_id, org: e.actor_org_id, action: e.action, et: e.entity_type, eid: e.entity_id, data: e.data }));
}

/**
 * Append a tamper-evident audit entry. Each entry's hash covers the previous entry's hash,
 * so altering or deleting any historical row breaks verification from that point on.
 * An advisory lock serialises writers so the chain never forks.
 */
export async function audit(actor: Actor, action: string, entityType: string | null, entityId: string | null, data: Record<string, unknown> = {}) {
  await db.tx(async () => {
    await db.query('SELECT pg_advisory_xact_lock(7243001)');
    const last = await db.one<{ hash: string }>('SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1');
    const prev = last?.hash ?? GENESIS;
    const ts = new Date().toISOString();
    const e = { ts, actor_id: actor.userId, actor_org_id: actor.orgId, action, entity_type: entityType, entity_id: entityId, data };
    const hash = entryHash(prev, e);
    await db.query(
      `INSERT INTO audit_log(ts, actor_id, actor_org_id, action, entity_type, entity_id, data, ip, prev_hash, hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [ts, actor.userId, actor.orgId, action, entityType, entityId, JSON.stringify(data), actor.ip ?? null, prev, hash],
    );
  });
}

/** Re-computes the whole chain. Returns the first broken sequence number, if any. */
export async function verifyAuditChain() {
  let prev = GENESIS;
  let checked = 0;
  let lastSeq = 0;
  const batch = 2000;
  for (;;) {
    const rows = await db.query<any>(
      'SELECT seq, ts, actor_id, actor_org_id, action, entity_type, entity_id, data, prev_hash, hash FROM audit_log WHERE seq > $1 ORDER BY seq LIMIT $2',
      [lastSeq, batch],
    );
    if (rows.length === 0) break;
    for (const r of rows) {
      const ts = new Date(r.ts).toISOString();
      const expected = entryHash(prev, { ...r, ts });
      if (r.prev_hash !== prev || r.hash !== expected) {
        return { ok: false, checked, brokenAt: Number(r.seq), headHash: prev };
      }
      prev = r.hash;
      checked++;
      lastSeq = Number(r.seq);
    }
  }
  return { ok: true, checked, brokenAt: null as number | null, headHash: prev };
}
