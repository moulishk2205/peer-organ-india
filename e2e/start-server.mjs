/**
 * Starts an isolated Peer Organ India server for end-to-end tests:
 *  - port 4100 (never the developer's 4000)
 *  - a fresh throwaway data directory (embedded Postgres + uploads) seeded with demo data
 *  - NODE_ENV=test: relaxed rate limits, background jobs and generative AI off (deterministic)
 * The web app is built first so the server serves the current UI.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'e2e', '.data', 'run');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

const shell = process.platform === 'win32';
if (process.env.E2E_SKIP_BUILD !== '1') {
  const b = spawnSync('npm', ['run', 'build', '-w', 'web'], { cwd: root, stdio: 'inherit', shell });
  if (b.status !== 0) process.exit(b.status ?? 1);
}

const child = spawn('npx', ['tsx', 'src/index.ts'], {
  cwd: path.join(root, 'server'),
  stdio: 'inherit',
  shell,
  env: {
    ...process.env,
    NODE_ENV: 'test',
    PORT: '4100',
    DATA_DIR: dataDir,
    PUBLIC_ORIGIN: 'http://localhost:4100',
    EXTRA_ORIGINS: 'http://localhost:4100',
    DATABASE_URL: '',
    GEMINI_API_KEY: '',
    DEMO_LOGIN: 'true',
  },
});
const stop = () => child.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', stop);
child.on('exit', (code) => process.exit(code ?? 0));
