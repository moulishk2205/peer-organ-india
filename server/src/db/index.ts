import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import pg from 'pg';
import { config, DATA_DIR } from '../config.js';

/**
 * Thin database layer that works against either:
 *  - a real PostgreSQL server (DATABASE_URL set)  -> production / docker
 *  - PGlite (Postgres compiled to WASM, in-process) -> zero-install local runs and tests
 * Both speak the same SQL dialect, so every query in the codebase is plain PostgreSQL.
 * Transactions are propagated with AsyncLocalStorage, so any `db.query` called inside
 * `db.tx(...)` automatically joins the transaction.
 */
type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

export interface Db {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T = any>(sql: string, params?: unknown[]): Promise<T | null>;
  exec(sql: string): Promise<void>;
  tx<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
  kind: 'postgres' | 'pglite';
}

const als = new AsyncLocalStorage<Queryable>();

// pg returns int8/numeric as strings by default; convert to JS numbers (values in this app fit).
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

async function createPostgres(url: string): Promise<Db> {
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.PG_POOL_MAX ?? 20),
    ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: process.env.PGSSL_REJECT_UNAUTHORIZED !== 'false' } : undefined,
  });
  const run = async (sql: string, params?: unknown[]) => {
    const c = als.getStore() ?? pool;
    const r = await c.query(sql, params as any[]);
    return r.rows;
  };
  return {
    kind: 'postgres',
    query: run,
    one: async (sql, params) => (await run(sql, params))[0] ?? null,
    exec: async (sql) => {
      await (als.getStore() ?? pool).query(sql);
    },
    tx: async (fn) => {
      if (als.getStore()) return fn(); // nested -> join outer transaction
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await als.run(client, fn);
        await client.query('COMMIT');
        return result;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function createPglite(dir: string | undefined): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = dir ? new PGlite(dir) : new PGlite();
  await db.waitReady;
  // PGlite runs one statement at a time; serialise transactions with a simple mutex.
  let chain: Promise<unknown> = Promise.resolve();
  const lock = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => {});
    return next;
  };
  const norm = (rows: any[]) => rows.map((r) => {
    for (const k of Object.keys(r)) if (typeof r[k] === 'bigint') r[k] = Number(r[k]);
    return r;
  });
  const run = async (sql: string, params?: unknown[]) => {
    const tx = als.getStore();
    if (tx) return norm((await tx.query(sql, params)).rows);
    return lock(async () => norm((await db.query(sql, params as any[])).rows));
  };
  return {
    kind: 'pglite',
    query: run,
    one: async (sql, params) => (await run(sql, params))[0] ?? null,
    exec: async (sql) => {
      const tx = als.getStore();
      if (tx) {
        await (tx as any).exec(sql);
        return;
      }
      await lock(() => db.exec(sql));
    },
    tx: async (fn) => {
      if (als.getStore()) return fn();
      return lock(() => db.transaction(async (t) => als.run(t as unknown as Queryable, fn)));
    },
    close: () => db.close(),
  };
}

let instance: Db | null = null;

export async function initDb(opts: { memory?: boolean } = {}): Promise<Db> {
  if (instance) return instance;
  if (config.databaseUrl && !opts.memory) instance = await createPostgres(config.databaseUrl);
  else instance = await createPglite(opts.memory ? undefined : path.join(DATA_DIR, 'pglite'));
  return instance;
}

export function getDb(): Db {
  if (!instance) throw new Error('Database not initialised');
  return instance;
}

/** Convenience proxy so modules can `import { db } from '../db/index.js'`. */
export const db: Db = {
  get kind() {
    return getDb().kind;
  },
  query: (s, p) => getDb().query(s, p),
  one: (s, p) => getDb().one(s, p),
  exec: (s) => getDb().exec(s),
  tx: (fn) => getDb().tx(fn),
  close: async () => {
    if (instance) await instance.close();
    instance = null;
  },
};
