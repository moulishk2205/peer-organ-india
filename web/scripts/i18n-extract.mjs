// Collects every English key the Tamil dictionary should cover.
//   node scripts/i18n-extract.mjs            → scripts/i18n-keys.json  { web: [...], enums: [...], server: [...] }
// web    : first argument of tr() / trn() in web/src
// enums  : status and type labels the UI builds with title() from server enums
// server : messages the API returns or stores (errors, notifications, rule texts), as {0} templates
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const web = path.resolve(here, '..', 'src');
const server = path.resolve(here, '..', '..', 'server', 'src');

const list = (dir, re, skip = []) => {
  const out = [];
  const walk = (d) => {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (skip.some((s) => s.test(p))) continue;
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (re.test(p)) out.push(p);
    }
  };
  walk(dir);
  return out;
};
const parse = (file) => ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const tmplKey = (n, sf) => n.head.text + n.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join('');

// ---------------------------------------------------------------- web
const webKeys = new Set();
for (const file of list(web, /\.tsx?$/, [/[\\/]i18n[\\/]/, /\.test\./])) {
  const sf = parse(file);
  const visit = (n) => {
    if (ts.isCallExpression(n) && /^(tr|trn)$/.test(n.expression.getText(sf)) && n.arguments[0]) {
      const a = n.arguments[0];
      if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) webKeys.add(a.text.trim());
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

// ---------------------------------------------------------------- enums → labels (as title() makes them)
const title = (s) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const enums = new Set();
const enumToken = /'([A-Z][A-Z0-9_]{1,40})'/g;
for (const file of list(server, /\.ts$/, [/seed/i, /demo-forms/])) {
  const src = fs.readFileSync(file, 'utf8');
  // CHECK (x IN ('A','B')), z.enum(['A','B']), const X = ['A','B'] as const
  for (const m of src.matchAll(/(?:IN\s*\(|z\.enum\(\[|=\s*\[)([^)\]]{0,2000})[)\]]/g)) {
    for (const t of m[1].matchAll(enumToken)) if (/[A-Z]{2}/.test(t[1]) && !/^(GET|POST|PUT|PATCH|DELETE|SQL|UTC|JSON|PDF|CSV|ID)$/.test(t[1])) enums.add(title(t[1]));
  }
}
for (const file of list(web, /\.tsx?$/, [/[\\/]i18n[\\/]/])) {
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/(?:title|organLabel|Badge status=|status=)\(?\{?\s*'([A-Z][A-Z0-9_]{2,40})'/g)) enums.add(title(m[1]));
  for (const m of src.matchAll(/\[([^\]]*'[A-Z][A-Z_]{2,}'[^\]]*)\]\.map\(\(\w+\) => <option[^>]*>\{title\(/g)) for (const t of m[1].matchAll(enumToken)) enums.add(title(t[1]));
}

// ---------------------------------------------------------------- server messages
const serverKeys = new Set();
const looksLikeText = (v) => /[a-z]/.test(v) && /^[A-Z][a-z'’ ]|^[a-z]+ [a-z]/.test(v) && v.trim().split(/\s+/).length >= 2 && !/^(SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|ALTER|DROP)\b/i.test(v) && !/\$\d|::|\bFROM\b|\bWHERE\b/.test(v) && !/^https?:|^\//.test(v);
const MSG_CALLS = /^(step|tip|conflict|badRequest|forbidden|unauthorized|notFound|fail|deny|reject|reason|push|add|note|warn|flag|notice|issue|check|why|line|item|bullet|says)$/;
for (const file of list(server, /\.ts$/, [/seed/i, /demo-forms/, /migrations\.ts$/, /[\\/]test[\\/]/, /integrations[\\/]gemini/])) {
  const sf = parse(file);
  const visit = (n) => {
    const isStr = ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
    const isTpl = ts.isTemplateExpression(n);
    if (isStr || isTpl) {
      const text = isStr ? n.text : tmplKey(n, sf);
      const plain = text.replace(/\{\d+\}/g, 'x');
      let p = n.parent;
      // skip logs, SQL, imports, keys
      let skip = false;
      for (let a = p; a; a = a.parent) {
        if (ts.isCallExpression(a) && /(console\.\w+|log\.\w+|logger\.\w+|db\.query|query|sql|\.prepare|audit|require|import)$/.test(a.expression.getText(sf))) { skip = true; break; }
        if (ts.isImportDeclaration(a)) { skip = true; break; }
        if (ts.isPropertyAssignment(a) && a.name === n) { skip = true; break; }
        // instructions written for the language model are never shown to people
        if (ts.isVariableDeclaration(a) && /system|prompt|instruction/i.test(a.name.getText(sf))) { skip = true; break; }
      }
      if (!skip && looksLikeText(plain)) {
        // keep messages that end up in front of people: errors, notifications, labels, reasons
        const ctxCall = ts.isCallExpression(p) ? p.expression.getText(sf).split('.').pop() : '';
        const ctxProp = ts.isPropertyAssignment(p) ? p.name.getText(sf) : '';
        const display = MSG_CALLS.test(ctxCall) || /^(title|body|message|reason|label|text|detail|summary|note|why|hint|action|headline|line|description|name|what|advice|explain|explanation|tip|warning|error|msg|cta|step|status_text|outcome|issue)$/i.test(ctxProp) || ts.isReturnStatement(p) || ts.isConditionalExpression(p) || ts.isArrayLiteralExpression(p) || ts.isBinaryExpression(p);
        if (display) serverKeys.add(text.trim());
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
// journey step labels are often one word ("Transplant", "Surgery")
for (const file of list(server, /\.ts$/, [/seed/i, /[\/]test[\/]/])) {
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/\bstep\('([^']+)'/g)) serverKeys.add(m[1]);
}
// notFound('Case') → "Case not found"
for (const file of list(server, /\.ts$/, [/seed/i, /[\\/]test[\\/]/])) {
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/notFound\('([^']+)'\)/g)) serverKeys.add(`${m[1]} not found`);
}

const out = { web: [...webKeys].sort(), enums: [...enums].filter((e) => !webKeys.has(e)).sort(), server: [...serverKeys].filter((e) => !webKeys.has(e)).sort() };
fs.writeFileSync(path.join(here, 'i18n-keys.json'), JSON.stringify(out, null, 1));
const words = (a) => a.reduce((s, x) => s + x.split(/\s+/).length, 0);
console.log(`web ${out.web.length} keys (${words(out.web)} words), enums ${out.enums.length}, server ${out.server.length} (${words(out.server)} words)`);
