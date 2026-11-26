// Splits the keys from i18n-keys.json into translation batches by area.
//   node scripts/i18n-chunks.mjs        → scripts/i18n-work/<nn>-<area>.keys.txt  ("index<TAB>key" per line, JSON-escaped)
// Each key goes to the first area (in the order below) whose files use it.
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, '..', 'src');
const work = path.join(here, 'i18n-work');
fs.mkdirSync(work, { recursive: true });
const keys = JSON.parse(fs.readFileSync(path.join(here, 'i18n-keys.json'), 'utf8'));
const already = new Set();
const dictDir = path.join(web, 'i18n', 'ta');
for (const f of fs.existsSync(dictDir) ? fs.readdirSync(dictDir) : []) {
  const src = fs.readFileSync(path.join(dictDir, f), 'utf8');
  for (const m of src.matchAll(/^\s*("(?:[^"\\]|\\.)*"):/gm)) already.add(JSON.parse(m[1]));
}

const AREAS = [
  ['public', /pages[\\/]public[\\/](Landing|Learn|Transparency|Legal|SignIn|CitizenLogin|VerifyPledge)|components[\\/]landing|components[\\/]PublicLayout|App\.tsx/],
  ['citizen', /pages[\\/]citizen|components[\\/]CitizenLayout|pages[\\/]blood[\\/](BloodCitizen|BloodPublic)|pages[\\/]public[\\/]SignPage|components[\\/]Assistant/],
  ['shared', /components[\\/](ui|brand|Documents|ESign|DemoAccounts|Insights|AiReview|AiAssist|StaffLayout|LivingBackground)|lib[\\/]|pages[\\/]public[\\/](StaffLogin|HospitalApply|InviteAccept)/],
  ['staff-clinical', /pages[\\/]staff[\\/](clinical|Dashboard|Notifications|StaffProfile|Updates)/],
  ['staff-ops', /pages[\\/]staff[\\/]ops/],
  ['blood-centre', /pages[\\/]blood[\\/](BloodStaff|BloodOps)/],
];
const files = [];
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) { if (!/[\\/]i18n$/.test(p)) walk(p); } else if (/\.tsx?$/.test(p)) files.push(p); } };
walk(web);
const usedIn = new Map();
for (const file of files) {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (n) => {
    if (ts.isCallExpression(n) && /^(tr|trn)$/.test(n.expression.getText(sf)) && n.arguments[0] && (ts.isStringLiteral(n.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(n.arguments[0]))) {
      const k = n.arguments[0].text.trim();
      if (!usedIn.has(k)) usedIn.set(k, []);
      usedIn.get(k).push(file);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
const buckets = Object.fromEntries(AREAS.map(([a]) => [a, []]));
buckets.other = [];
for (const k of keys.web) {
  if (already.has(k)) continue;
  const fs_ = usedIn.get(k) ?? [];
  const area = AREAS.find(([, re]) => fs_.some((f) => re.test(f)))?.[0] ?? 'other';
  buckets[area].push(k);
}
buckets.enums = keys.enums.filter((k) => !already.has(k));
buckets.server = keys.server.filter((k) => !already.has(k));

const MAX = 170;
let n = 0;
const summary = [];
for (const [area, list] of Object.entries(buckets)) {
  for (let i = 0; i < list.length; i += MAX) {
    n++;
    const name = `${String(n).padStart(2, '0')}-${area}`;
    const part = list.slice(i, i + MAX);
    fs.writeFileSync(path.join(work, `${name}.keys.txt`), part.map((k, j) => `${j}\t${JSON.stringify(k)}`).join('\n'));
    summary.push(`${name}: ${part.length} keys, ${part.reduce((s, k) => s + k.split(/\s+/).length, 0)} words`);
  }
}
console.log(summary.join('\n'));
