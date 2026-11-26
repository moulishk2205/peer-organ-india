import request from 'supertest';
import type { Express } from 'express';
import { expect } from 'vitest';

/** Shared test harness: one in-memory PostgreSQL (PGlite) per test file, seeded with the demo data. */
export const H = { 'X-Requested-With': 'peer-organ-web' };
export const PW = 'Demo@Organ2026';

export type Ctx = {
  app: Express;
  db: typeof import('../src/db/index.js').db;
  config: typeof import('../src/config.js').config;
  login: (email: string) => Promise<ReturnType<typeof request.agent>>;
  citizen: (phone: string) => Promise<ReturnType<typeof request.agent>>;
  one: <T = any>(sql: string, p?: unknown[]) => Promise<T>;
};

export async function boot(): Promise<Ctx> {
  process.env.NODE_ENV = 'test';
  const dbm = await import('../src/db/index.js');
  await dbm.initDb({ memory: true });
  await (await import('../src/db/migrate.js')).migrate(false);
  await (await import('../src/db/seed-data.js')).seedIfEmpty();
  const app = (await import('../src/app.js')).createApp();
  const { config } = await import('../src/config.js');
  const db = dbm.db;
  const login = async (email: string) => {
    const agent = request.agent(app);
    const r = await agent.post('/api/auth/staff/login').set(H).send({ email, password: PW });
    expect(r.status, `login ${email}: ${JSON.stringify(r.body)}`).toBe(200);
    return agent;
  };
  const citizen = async (phone: string) => {
    const agent = request.agent(app);
    const r = await agent.post('/api/auth/demo-login').set(H).send({ phone });
    expect(r.status, `citizen ${phone}`).toBe(200);
    return agent;
  };
  const one = async <T = any>(sql: string, p: unknown[] = []) => (await db.one<T>(sql, p)) as T;
  return { app, db, config, login, citizen, one };
}

/** Email of an active demo user in an organisation having one of the roles. */
export async function userIn(ctx: Ctx, orgId: string, roles: string[]): Promise<string> {
  const u = await ctx.one<{ email: string }>(`SELECT email FROM users WHERE org_id = $1 AND status = 'ACTIVE' AND roles && $2::text[] AND email LIKE '%@demo.in' ORDER BY email LIMIT 1`, [orgId, roles]);
  if (!u) throw new Error(`no user with ${roles} in ${orgId}`);
  return u.email;
}

export const minimalPdf = (label = 'test') => Buffer.from(`%PDF-1.4\n%${label}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);

/** Small deterministic PRNG for property tests. */
export function prng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
