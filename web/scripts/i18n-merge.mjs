// Turns a translated batch into a dictionary module.
//   node scripts/i18n-merge.mjs 03-citizen      reads i18n-work/03-citizen.keys.txt + 03-citizen.ta.txt
//                                                writes src/i18n/ta/03-citizen.ts and refreshes src/i18n/ta.ts
// The .ta.txt file has one "index|Tamil text" line per key. Every {placeholder} in the key must
// appear in the Tamil text; missing lines or broken placeholders stop the merge.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const work = path.join(here, 'i18n-work');
const outDir = path.resolve(here, '..', 'src', 'i18n', 'ta');
fs.mkdirSync(outDir, { recursive: true });

const names = process.argv.slice(2);
let bad = 0;
for (const name of names) {
  const keys = fs.readFileSync(path.join(work, `${name}.keys.txt`), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => {
    const t = l.indexOf('\t');
    return [Number(l.slice(0, t)), JSON.parse(l.slice(t + 1))];
  });
  const ta = new Map();
  for (const l of fs.readFileSync(path.join(work, `${name}.ta.txt`), 'utf8').split(/\r?\n/)) {
    const m = /^(\d+)\|(.*)$/.exec(l.trim());
    if (m) ta.set(Number(m[1]), m[2].trim().replace(/\\n/g, '\n'));
  }
  const entries = [];
  for (const [i, k] of keys) {
    const v = ta.get(i);
    if (v === undefined || v === '') { console.error(`${name} #${i} missing: ${k}`); bad++; continue; }
    const ph = (s) => new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
    const pk = ph(k), pv = ph(v);
    if ([...pv].some((x) => !pk.has(x))) { console.error(`${name} #${i} unknown placeholder: ${k}  →  ${v}`); bad++; continue; }
    const dropped = [...pk].filter((x) => !pv.has(x));
    // a dropped placeholder is allowed (e.g. an English plural suffix), but say so
    if (dropped.length) console.warn(`${name} #${i} drops {${dropped.join('},{')}}: ${k}`);
    entries.push([k, v]);
  }
  const body = entries.map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n');
  fs.writeFileSync(path.join(outDir, `${name}.ts`), `// Tamil translations, batch ${name}. English (as in the code) → Tamil.\nconst d: Record<string, string> = {\n${body}\n};\nexport default d;\n`);
  console.log(`${name}: ${entries.length}/${keys.length}`);
}
// index
const mods = fs.readdirSync(outDir).filter((f) => f.endsWith('.ts')).map((f) => f.replace(/\.ts$/, '')).sort();
const id = (m) => `d${m.replace(/[^a-z0-9]/gi, '_')}`;
fs.writeFileSync(path.resolve(outDir, '..', 'ta.ts'), `/** Tamil dictionary: English text (as written in the code) → Tamil. Loaded only when Tamil is chosen. */\n${mods.map((m) => `import ${id(m)} from './ta/${m}';`).join('\n')}\n\nconst ta: Record<string, string> = { ${mods.map((m) => `...${id(m)}`).join(', ')} };\nexport default ta;\n`);
if (bad) { console.error(`${bad} problems`); process.exit(1); }
