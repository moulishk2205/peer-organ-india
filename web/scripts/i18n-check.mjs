// Reports English keys that have no Tamil entry yet.
//   node scripts/i18n-extract.mjs && node scripts/i18n-check.mjs [--write <batch-name>]
// With --write, the missing keys become a new batch in i18n-work/ ready to translate and merge.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const keys = JSON.parse(fs.readFileSync(path.join(here, 'i18n-keys.json'), 'utf8'));
const dir = path.resolve(here, '..', 'src', 'i18n', 'ta');
const have = new Set();
for (const f of fs.readdirSync(dir)) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const m of src.matchAll(/^\s*("(?:[^"\\]|\\.)*"):/gm)) have.add(JSON.parse(m[1]));
}
const missing = [];
for (const group of ['web', 'enums', 'server']) {
  const miss = keys[group].filter((k) => !have.has(k));
  console.log(`${group}: ${keys[group].length} keys, ${miss.length} missing`);
  for (const k of miss) console.log(`   ${k.slice(0, 140)}`);
  missing.push(...miss);
}
const i = process.argv.indexOf('--write');
if (i > 0 && missing.length) {
  const name = process.argv[i + 1];
  fs.writeFileSync(path.join(here, 'i18n-work', `${name}.keys.txt`), missing.map((k, j) => `${j}\t${JSON.stringify(k)}`).join('\n'));
  console.log(`wrote i18n-work/${name}.keys.txt`);
}
process.exitCode = missing.length ? 1 : 0;
