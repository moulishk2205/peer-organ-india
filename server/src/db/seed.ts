import { initDb, db } from './index.js';
import { migrate } from './migrate.js';
import { seedIfEmpty } from './seed-data.js';

await initDb();
await migrate();
const seeded = await seedIfEmpty();
if (!seeded) console.log('[seed] database already contains data — nothing to do. Delete server/data to start fresh (development only).');
await db.close();
