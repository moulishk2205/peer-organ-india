import { db } from './index.js';
import { migrations } from './migrations.js';

export async function migrate(log = true): Promise<void> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).map((r) => r.name));
  for (const m of migrations) {
    if (done.has(m.name)) continue;
    await db.tx(async () => {
      await db.exec(m.sql);
      await db.query('INSERT INTO schema_migrations(name) VALUES ($1)', [m.name]);
    });
    if (log) console.log(`[db] applied migration ${m.name}`);
  }
}
