import { db } from '../db/index.js';
import { config } from '../config.js';

/** Atomic, human-readable sequential identifiers, e.g. TN-DC-2026-000123. */
export async function nextCode(kind: string): Promise<string> {
  const year = new Date().getFullYear();
  const name = `${kind}-${year}`;
  const row = await db.one<{ value: number }>(
    `INSERT INTO counters(name, value) VALUES ($1, 1)
     ON CONFLICT (name) DO UPDATE SET value = counters.value + 1
     RETURNING value`,
    [name],
  );
  return `${config.stateCode}-${kind}-${year}-${String(row!.value).padStart(6, '0')}`;
}
