import type { Request, Response } from 'express';
import { db } from '../db/index.js';
import { sms } from '../integrations/index.js';

type Severity = 'info' | 'warning' | 'critical';
type Payload = { type: string; title: string; body?: string; link?: string; severity?: Severity };

const streams = new Map<string, Set<Response>>();

/** Server-Sent Events endpoint: pushes notifications and live case updates to the browser. */
export function sseHandler(req: Request, res: Response) {
  const uid = req.user!.id;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`event: hello\ndata: {}\n\n`);
  let set = streams.get(uid);
  if (!set) streams.set(uid, (set = new Set()));
  set.add(res);
  const ping = setInterval(() => res.write(`: ping\n\n`), 25_000);
  req.on('close', () => {
    clearInterval(ping);
    set!.delete(res);
    if (set!.size === 0) streams.delete(uid);
  });
}

export function push(userId: string, event: string, data: unknown) {
  const set = streams.get(userId);
  if (!set) return;
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) res.write(msg);
}

/** Broadcast a lightweight "something changed" event so open screens refresh. */
export function broadcastChange(userIds: string[], entity: string, id: string) {
  for (const u of new Set(userIds)) push(u, 'change', { entity, id });
}

export async function notifyUsers(userIds: string[], p: Payload, opts: { sms?: boolean } = {}) {
  const unique = [...new Set(userIds)];
  for (const uid of unique) {
    const row = await db.one<any>(
      `INSERT INTO notifications(user_id, type, severity, title, body, link) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [uid, p.type, p.severity ?? 'info', p.title, p.body ?? null, p.link ?? null],
    );
    push(uid, 'notification', row);
  }
  if (opts.sms && unique.length) {
    const phones = await db.query<{ phone: string }>('SELECT phone FROM users WHERE id = ANY($1) AND phone IS NOT NULL', [unique]);
    for (const { phone } of phones) await sms.send(phone, `${p.title}${p.body ? ' — ' + p.body : ''}`).catch(() => {});
  }
}

export async function usersWithRoles(orgId: string | null, roles: string[]): Promise<string[]> {
  const rows = orgId
    ? await db.query<{ id: string }>(`SELECT id FROM users WHERE org_id = $1 AND status = 'ACTIVE' AND roles && $2::text[]`, [orgId, roles])
    : await db.query<{ id: string }>(`SELECT id FROM users WHERE status = 'ACTIVE' AND roles && $1::text[]`, [roles]);
  return rows.map((r) => r.id);
}

export async function notifyOrgRoles(orgId: string, roles: string[], p: Payload, opts: { sms?: boolean } = {}) {
  await notifyUsers(await usersWithRoles(orgId, roles), p, opts);
}

export async function notifyState(p: Payload, opts: { sms?: boolean } = {}) {
  await notifyUsers(await usersWithRoles(null, ['SOTTO_OFFICER']), p, opts);
}
