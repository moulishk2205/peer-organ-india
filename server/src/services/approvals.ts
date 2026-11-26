import type { Request } from 'express';
import { db } from '../db/index.js';
import { audit, type Actor } from '../audit/audit.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { actorOf, isStateWide } from '../auth/session.js';
import { can, type Permission } from '../auth/roles.js';
import { notifyOrgRoles, notifyState, notifyUsers } from '../notify/notify.js';
import { dispatchOffers, getActivePolicy } from '../allocation/service.js';
import { drafts } from './citizenUpdates.js';

/**
 * Two-person ("four-eyes") rule for irreversible or high-impact actions. The requester can
 * never approve their own request; approvers need the matching permission and scope.
 */
type ActionType = 'ORGAN_DISCARD' | 'ALLOCATION_OVERRIDE' | 'POLICY_ACTIVATE' | 'EXCHANGE_APPROVE';

const PERM: Record<ActionType, Permission> = {
  ORGAN_DISCARD: 'allocation.run',
  ALLOCATION_OVERRIDE: 'allocation.override',
  POLICY_ACTIVATE: 'policy.manage',
  EXCHANGE_APPROVE: 'exchange.run',
};

export async function requestApproval(req: Request, a: { actionType: ActionType; entityType: string; entityId: string; orgScope: string | null; payload: Record<string, unknown>; summary: string }) {
  const dup = await db.one(`SELECT id FROM approvals WHERE action_type = $1 AND entity_id = $2 AND status = 'PENDING'`, [a.actionType, a.entityId]);
  if (dup) throw conflict('An approval request for this action is already pending');
  const row = await db.one<any>(
    `INSERT INTO approvals(action_type, entity_type, entity_id, org_scope, payload, summary, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [a.actionType, a.entityType, a.entityId, a.orgScope, JSON.stringify(a.payload), a.summary, req.user!.id],
  );
  await audit(actorOf(req), 'approval.requested', 'approval', row.id, { actionType: a.actionType, entityId: a.entityId });
  const p = { type: 'approval', severity: 'warning' as const, title: `Second approval needed: ${a.summary.slice(0, 120)}`, link: '/staff/approvals' };
  if (a.orgScope) await notifyOrgRoles(a.orgScope, ['TRANSPLANT_COORDINATOR', 'HOSPITAL_ADMIN'], p);
  else await notifyState(p);
  return row;
}

export async function listApprovals(req: Request) {
  return db.query(
    `SELECT a.*, u.name AS requested_by_name, d.name AS decided_by_name FROM approvals a JOIN users u ON u.id = a.requested_by LEFT JOIN users d ON d.id = a.decided_by
      WHERE ($1::boolean OR a.org_scope = $2 OR a.requested_by = $3) ORDER BY a.status = 'PENDING' DESC, a.requested_at DESC LIMIT 200`,
    [isStateWide(req), req.user!.orgId, req.user!.id],
  );
}

export async function decideApproval(req: Request, id: string, approve: boolean, reason?: string) {
  const a = await db.one<any>('SELECT * FROM approvals WHERE id = $1', [id]);
  if (!a) throw notFound('Approval');
  if (a.status !== 'PENDING') throw conflict('Already decided');
  if (a.requested_by === req.user!.id) throw forbidden('You cannot approve your own request (two-person rule)');
  if (!can(req.user!.roles, PERM[a.action_type as ActionType])) throw forbidden();
  if (a.org_scope && a.org_scope !== req.user!.orgId && !isStateWide(req)) throw forbidden();
  const actor = actorOf(req);
  if (approve) await execute(a, actor);
  await db.query(`UPDATE approvals SET status = $2, decided_by = $3, decided_at = now(), reason = $4 WHERE id = $1`, [id, approve ? 'APPROVED' : 'REJECTED', req.user!.id, reason ?? null]);
  await audit(actor, approve ? 'approval.approved' : 'approval.rejected', 'approval', id, { actionType: a.action_type, entityId: a.entity_id, reason: reason ?? null });
  await notifyUsers([a.requested_by], { type: 'approval', title: `Your request was ${approve ? 'approved' : 'rejected'}: ${a.summary.slice(0, 100)}`, link: '/staff/approvals' });
  return { status: approve ? 'APPROVED' : 'REJECTED' };
}

async function execute(a: any, actor: Actor) {
  switch (a.action_type as ActionType) {
    case 'ORGAN_DISCARD': {
      await db.tx(async () => {
        await db.query(`UPDATE offers SET status = 'WITHDRAWN', responded_at = now() WHERE case_organ_id = $1 AND status = 'PENDING'`, [a.entity_id]);
        await db.query(`UPDATE case_organs SET status = 'DISCARDED', discard_reason = $2, updated_at = now() WHERE id = $1`, [a.entity_id, a.payload.reason]);
      });
      await audit(actor, 'organ.discarded', 'case_organ', a.entity_id, { reason: a.payload.reason, approvalId: a.id });
      break;
    }
    case 'ALLOCATION_OVERRIDE': {
      const organ = await db.one<any>('SELECT * FROM case_organs WHERE id = $1', [a.entity_id]);
      const r = await db.one<any>('SELECT id, registry_id, hospital_id FROM recipients WHERE id = $1', [a.payload.recipientId]);
      if (!organ || !r) throw notFound('Organ or recipient');
      const policy = await getActivePolicy();
      await db.tx(async () => {
        await db.query(`UPDATE offers SET status = 'WITHDRAWN', responded_at = now() WHERE case_organ_id = $1 AND status = 'PENDING'`, [organ.id]);
        const entry = { rank: 1, recipientId: r.id, registryId: r.registry_id, hospitalId: r.hospital_id, tier: -1, tierLabel: 'Manual override', total: 0, breakdown: {}, ai: null, notes: [`Override approved: ${a.payload.reason}`] };
        await db.query(`INSERT INTO allocation_runs(case_organ_id, policy_version, ranked, excluded, fast_track, created_by) VALUES ($1,$2,$3,'[]',false,$4)`, [organ.id, policy.version, JSON.stringify([entry]), a.requested_by]);
        await db.query(`UPDATE case_organs SET status = 'ALLOCATING', updated_at = now() WHERE id = $1`, [organ.id]);
      });
      await audit(actor, 'allocation.override', 'case_organ', organ.id, { recipient: r.registry_id, reason: a.payload.reason, approvalId: a.id });
      await dispatchOffers(organ.id, actor);
      break;
    }
    case 'POLICY_ACTIVATE': {
      await db.tx(async () => {
        await db.query('UPDATE policies SET active = false WHERE active');
        await db.query('UPDATE policies SET active = true, approved_by = $2, activated_at = now() WHERE id = $1', [a.entity_id, actor.userId]);
      });
      await audit(actor, 'policy.activated', 'policy', a.entity_id, { version: a.payload.version });
      break;
    }
    case 'EXCHANGE_APPROVE': {
      const run = await db.one<any>('SELECT * FROM exchange_runs WHERE id = $1', [a.entity_id]);
      if (!run || run.status !== 'PROPOSED') throw conflict('Exchange proposal is no longer open');
      const ids: string[] = (run.cycles as any[]).flatMap((c) => c.pairs);
      const busy = await db.one<{ n: number }>(`SELECT count(*)::int AS n FROM living_pairs WHERE id = ANY($1) AND status <> 'IN_EXCHANGE_POOL'`, [ids]);
      if ((busy?.n ?? 0) > 0) throw conflict('Some pairs left the pool after this proposal was made; run the solver again');
      await db.tx(async () => {
        await db.query(`UPDATE exchange_runs SET status = 'APPROVED', approved_by = $2, approved_at = now() WHERE id = $1`, [run.id, actor.userId]);
        await db.query(`UPDATE living_pairs SET status = 'EXCHANGE_MATCHED', updated_at = now() WHERE id = ANY($1)`, [ids]);
      });
      for (const lp of await db.query<any>('SELECT id, recipient_id, hospital_id FROM living_pairs WHERE id = ANY($1)', [ids])) await drafts.exchangeMatched(lp.id, lp.recipient_id, lp.hospital_id);
      const hospitals = await db.query<{ hospital_id: string }>('SELECT DISTINCT hospital_id FROM living_pairs WHERE id = ANY($1)', [ids]);
      for (const h of hospitals) await notifyOrgRoles(h.hospital_id, ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'], { type: 'exchange', severity: 'warning', title: 'Paired kidney exchange approved — coordinate simultaneous surgeries', link: '/staff/exchange' });
      await audit(actor, 'exchange.approved', 'exchange_run', run.id, { cycles: run.cycles.length, pairs: ids.length });
      break;
    }
  }
}
