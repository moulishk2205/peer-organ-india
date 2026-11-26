import { config } from './config.js';
import { initDb, db } from './db/index.js';
import { migrate } from './db/migrate.js';
import { createApp } from './app.js';
import { startJobs, stopJobs } from './jobs.js';
import { seedIfEmpty } from './db/seed-data.js';

await initDb();
await migrate();
if (!config.isProd || process.env.SEED_DEMO === 'true') await seedIfEmpty();

const app = createApp();
const server = app.listen(config.port, () => {
  console.log(`\n  Peer Organ India — ${config.stateName}`);
  console.log(`  ▸ http://localhost:${config.port}   (database: ${db.kind})\n`);
});
startJobs();

const shutdown = async (signal: string) => {
  console.log(`[server] ${signal} received, shutting down`);
  stopJobs();
  server.close(async () => {
    await db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
