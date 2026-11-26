/**
 * First-run bootstrap for a real deployment: creates the State authority organisation, the
 * active allocation policy (v1, NOTTO-aligned defaults) and a one-time invitation for the
 * first SOTTO officer. Everything after that happens through the UI.
 *
 *   npm run bootstrap -w server -- --email officer@state.gov.in --name "Dr. A. Officer"
 *   (in Docker:  docker compose exec app node dist/db/bootstrap.js --email … --name …)
 */
import { initDb, db } from './index.js';
import { migrate } from './migrate.js';
import { config } from '../config.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { DEFAULT_POLICY } from '../allocation/policy.js';
import { audit, SYSTEM_ACTOR } from '../audit/audit.js';

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const email = arg('email');
const name = arg('name');
if (!email || !name) {
  console.error('Usage: bootstrap --email <officer email> --name "<officer name>"');
  process.exit(1);
}

await initDb();
await migrate();
let state = await db.one<{ id: string }>(`SELECT id FROM organizations WHERE type = 'STATE_AUTHORITY' LIMIT 1`);
if (!state) {
  state = await db.one<{ id: string }>(
    `INSERT INTO organizations(type, name, short_code, state, district, city, status, approved_at) VALUES ('STATE_AUTHORITY',$1,'SOTTO',$2,$3,$3,'ACTIVE',now()) RETURNING id`,
    [`State Organ & Tissue Transplant Organisation — ${config.stateName}`, config.stateName, arg('city') ?? null],
  );
  console.log('Created State authority organisation.');
}
if (!(await db.one('SELECT id FROM policies WHERE active'))) {
  await db.query(`INSERT INTO policies(version, config, notes, active, activated_at) VALUES (1,$1,'Initial policy (NOTTO-aligned defaults). AI weight should be set to 0 until models are validated on registry data.',true,now())`, [JSON.stringify(DEFAULT_POLICY)]);
  console.log('Activated allocation policy v1.');
}
const token = randomToken(24);
await db.query(
  `INSERT INTO invites(org_id, email, name, roles, designation, token_hash, expires_at) VALUES ($1,$2,$3,'{SOTTO_OFFICER}','SOTTO officer',$4, now() + interval '3 days')`,
  [state!.id, email.toLowerCase(), name, sha256(token)],
);
await audit(SYSTEM_ACTOR, 'system.bootstrap', 'organization', state!.id, { inviteFor: email });
console.log(`\nOne-time invitation for ${name} (valid 3 days):\n  ${config.publicOrigin}/invite/${token}\n`);
await db.close();
