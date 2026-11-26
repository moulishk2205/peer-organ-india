import { db } from '../db/index.js';
import { audit, type Actor } from '../audit/audit.js';
import { notifyOrgRoles } from '../notify/notify.js';
import { sms } from '../integrations/index.js';

/**
 * Hospital-approved communication with patients, living donors and donor families.
 *
 * Principle: citizens must know what is happening, but nothing about a donor, an offer or
 * another family is disclosed unless a hospital coordinator decides to share it. System events
 * therefore only create DRAFT updates; a coordinator reviews, edits and publishes them.
 * SMS alerts never carry clinical content, only "you have a new update".
 */
export type Audience = 'RECIPIENT' | 'LIVING_DONOR' | 'DONOR_FAMILY';
export type Kind = 'INFO' | 'ACTION' | 'MILESTONE' | 'URGENT';

export async function draftUpdate(u: { audience: Audience; entityId: string; hospitalId: string; kind: Kind; title: string; body: string; trigger: string }) {
  const dup = await db.one(`SELECT id FROM citizen_updates WHERE entity_id = $1 AND trigger = $2 AND status = 'DRAFT'`, [u.entityId, u.trigger]);
  if (dup) return;
  await db.query(`INSERT INTO citizen_updates(audience, entity_id, hospital_id, kind, title, body, trigger) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [u.audience, u.entityId, u.hospitalId, u.kind, u.title, u.body, u.trigger]);
  await notifyOrgRoles(u.hospitalId, ['TRANSPLANT_COORDINATOR'], {
    type: 'update',
    severity: u.kind === 'URGENT' ? 'warning' : 'info',
    title: `Update for ${u.audience === 'RECIPIENT' ? 'a patient' : u.audience === 'LIVING_DONOR' ? 'a living donor' : 'a donor family'} awaits your approval`,
    body: u.title,
    link: '/staff/updates',
  });
}

/** Phone number of the citizen an update is addressed to (used only for a content-free SMS nudge). */
export async function audiencePhone(audience: Audience, entityId: string): Promise<string | null> {
  if (audience === 'RECIPIENT') return (await db.one<any>('SELECT phone FROM recipients WHERE id = $1', [entityId]))?.phone ?? null;
  if (audience === 'LIVING_DONOR') return (await db.one<any>('SELECT donor_phone FROM living_pairs WHERE id = $1', [entityId]))?.donor_phone ?? null;
  return (await db.one<any>(`SELECT family->>'consenterPhone' AS phone FROM donor_cases WHERE id = $1`, [entityId]))?.phone ?? null;
}

export async function publishUpdate(id: string, actor: Actor) {
  const u = await db.one<any>(`UPDATE citizen_updates SET status = 'PUBLISHED', published_by = $2, published_at = now() WHERE id = $1 AND status = 'DRAFT' RETURNING *`, [id, actor.userId]);
  if (!u) return null;
  await afterPublish(u, actor);
  return u;
}

export async function afterPublish(u: any, actor: Actor) {
  await audit(actor, 'citizen_update.published', u.audience.toLowerCase(), u.entity_id, { updateId: u.id, title: u.title, kind: u.kind });
  const phone = await audiencePhone(u.audience, u.entity_id);
  if (phone) await sms.send(phone, `Peer Organ India: you have a new ${u.kind === 'URGENT' ? 'URGENT ' : ''}update from your hospital. Please sign in to read it.`).catch(() => {});
}

// ---------------- Templates used by system events ----------------
export const drafts = {
  offerAccepted: (recipientId: string, hospitalId: string, hospitalPhone: string | null) =>
    draftUpdate({
      audience: 'RECIPIENT', entityId: recipientId, hospitalId, kind: 'URGENT', trigger: 'offer_accepted',
      title: 'Please contact your transplant team now',
      body: `Your transplant team may have an organ for you. Keep your phone switched on and call your coordinator${hospitalPhone ? ` at ${hospitalPhone}` : ''} straight away. Do not eat or drink anything until the team tells you. Final tests are still needed, so the transplant is not yet certain.`,
    }),
  recipientTransplanted: (recipientId: string, hospitalId: string, organ: string) =>
    draftUpdate({
      audience: 'RECIPIENT', entityId: recipientId, hospitalId, kind: 'MILESTONE', trigger: 'transplanted',
      title: `Your ${organ.toLowerCase()} transplant is complete`,
      body: 'Your transplant has been recorded. Follow-up visits are planned at 1 week, 1 month, 3 months, 6 months and 1 year. Take your anti-rejection medicines exactly as prescribed and report fever, pain or reduced urine immediately.',
    }),
  familyGiftUsed: (caseId: string, hospitalId: string, organ: string) =>
    draftUpdate({
      audience: 'DONOR_FAMILY', entityId: caseId, hospitalId, kind: 'MILESTONE', trigger: `gift_used_${organ}`,
      title: 'Your family’s gift has saved a life',
      body: `A ${organ.toLowerCase()} donated by your loved one has been transplanted successfully. The recipient and their family remain anonymous, as the law requires. With deepest gratitude from the hospital and the State transplant network.`,
    }),
  committeeDecision: (pairId: string, recipientId: string, hospitalId: string, decision: string) => {
    const text = decision === 'APPROVED'
      ? 'The Authorisation Committee has approved the donation. Your coordinator will contact you to plan the next steps.'
      : decision === 'REJECTED'
        ? 'The Authorisation Committee did not approve the donation. Your coordinator will explain the reasons and your options.'
        : 'The Authorisation Committee has asked for more information before deciding. Your coordinator will tell you what is needed.';
    return Promise.all([
      draftUpdate({ audience: 'LIVING_DONOR', entityId: pairId, hospitalId, kind: 'MILESTONE', trigger: `committee_${decision}`, title: 'Authorisation Committee decision', body: text }),
      draftUpdate({ audience: 'RECIPIENT', entityId: recipientId, hospitalId, kind: 'MILESTONE', trigger: `committee_${decision}`, title: 'Authorisation Committee decision', body: text }),
    ]);
  },
  exchangeMatched: (pairId: string, recipientId: string, hospitalId: string) =>
    Promise.all([
      draftUpdate({ audience: 'LIVING_DONOR', entityId: pairId, hospitalId, kind: 'MILESTONE', trigger: 'exchange_matched', title: 'A paired-exchange match has been found', body: 'A compatible swap has been approved by the State. Your kidney will go to another patient, and your relative will receive a kidney from another donor at the same time. All identities stay confidential. Your coordinator will schedule your surgery.' }),
      draftUpdate({ audience: 'RECIPIENT', entityId: recipientId, hospitalId, kind: 'MILESTONE', trigger: 'exchange_matched', title: 'A paired-exchange match has been found', body: 'A compatible swap has been approved by the State. Your coordinator will contact you to schedule surgery.' }),
    ]),
  recipientStatus: (recipientId: string, hospitalId: string, status: string) =>
    draftUpdate({
      audience: 'RECIPIENT', entityId: recipientId, hospitalId, kind: status === 'ON_HOLD' ? 'ACTION' : 'INFO', trigger: `status_${status}`,
      title: status === 'ON_HOLD' ? 'You are temporarily not receiving offers' : status === 'ACTIVE' ? 'You are active on the waiting list' : `Your listing status changed`,
      body: status === 'ON_HOLD'
        ? 'Your transplant team has temporarily paused offers. This is often for a short-term medical reason. Please contact your coordinator to understand what is needed.'
        : status === 'ACTIVE'
          ? 'You can now receive organ offers. Keep your phone switched on at all times and attend your monthly blood tests.'
          : 'Please contact your coordinator for details.',
    }),
};
