import { initDb, db } from './index.js';
import { migrate } from './migrate.js';

await initDb();
await migrate();
await db.close();
console.log('[db] migrations complete');
