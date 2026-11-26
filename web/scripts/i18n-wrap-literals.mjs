// Second i18n pass: wraps English string / template literals outside JSX (lists, labels, toasts,
// prompts) in tr(). Skips values that are data, CSS, SVG paths or keys.
//   node scripts/i18n-wrap-literals.mjs src [--dry]
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'src');
const DRY = process.argv.includes('--dry');
const SKIP_FILES = [/lib[\\/]i18n\.tsx$/, /[\\/]i18n[\\/]/, /\.test\.tsx?$/, /boot\.tsx$/, /main\.tsx$/, /particles-gl\.ts$/, /engine\.ts$/, /timeline\.ts$/, /Assistant\.tsx$/];
const NON_TEXT_ATTRS = new Set(['className', 'to', 'href', 'type', 'role', 'key', 'value', 'name', 'id', 'htmlFor', 'inputMode', 'autoComplete', 'tone', 'size', 'weight', 'src', 'srcSet', 'sizes', 'method', 'target', 'rel', 'lang', 'accept', 'pattern', 'fill', 'stroke', 'd', 'viewBox', 'loading', 'decoding', 'transform']);
const DATA_PROPS = new Set(['causeOfDeath', 'adminDesignation', '@type', "'@type'", 'en', 'hi', 'ta']);
const STRING_METHODS = /\.(replace|replaceAll|startsWith|endsWith|includes|indexOf|split|match|test|getItem|setItem|removeItem|querySelector|querySelectorAll|closest|get|has|delete|getAttribute|setAttribute|toLocaleString|toLocaleDateString)$/;
// file:line → skip (values that are data, or handled by hand)
const SKIP_AT = new Set(['pages/citizen/CitizenHome.tsx:18', 'pages/blood/BloodPublic.tsx:69', 'pages/staff/ops/Letters.tsx:8', 'pages/staff/ops/Hospitals.tsx:63', 'lib/format.ts:3', 'lib/format.ts:5', 'pages/staff/ops/Custody.tsx:10']);

const files = [];
const walk = (d) => {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (/\.tsx?$/.test(p) && !p.endsWith('.d.ts') && !SKIP_FILES.some((r) => r.test(p))) files.push(p);
  }
};
walk(root);

const isCssOrPath = (v) => /^[A-Za-z][\w-]*\(/.test(v) || /^[MmLlHhVvCcSsQqTtAaZz]\s?-?[\d.]/.test(v) || /^curl /.test(v) || /^(var|rgba?|hsla?)\(/.test(v);
const looksLikeText = (v) => /[a-z]/.test(v) && (/^[A-Z][a-z’']/.test(v) || (v.trim().split(/\s+/).length >= 3 && /^[A-Za-z]/.test(v.trim()))) && !/^[a-z0-9-]+( [a-z0-9-]+)*$/.test(v) && !/^\/|^https?:|^#|^\.|^[\w.-]+\.(png|svg|webp|jpg|pdf|csv)$/.test(v) && !/[஀-௿]/.test(v) && !isCssOrPath(v);
const hasWord = (s) => /[A-Za-z]{3,}/.test(s);

let total = 0;
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const rel = path.relative(root, file).replace(/\\/g, '/');
  const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const edits = [];
  const skip = (n) => {
    if (SKIP_AT.has(`${rel}:${lineOf(n)}`)) return true;
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isCallExpression(p) && /^(tr|trn|trs)$/.test(p.expression.getText(sf))) return true;
      if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isTypeNode(p)) return true;
      if (ts.isJsxAttribute(p) && NON_TEXT_ATTRS.has(p.name.getText(sf))) return true;
      if (ts.isCallExpression(p) && /^(api\.\w+|qs|fetch|localStorage\.\w+|console\.\w+|document\.\w+|navigator\.\w+|window\.matchMedia|matchMedia|new URL|URLSearchParams)$/.test(p.expression.getText(sf))) return true;
      if (ts.isCallExpression(p) && STRING_METHODS.test(p.expression.getText(sf))) return true;
      if (ts.isElementAccessExpression(p)) return true;
      if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(p.operatorToken.kind)) return true;
      if (ts.isCaseClause(p)) return true;
      if (ts.isPropertyAssignment(p) && DATA_PROPS.has(p.name.getText(sf))) return true;
    }
    return false;
  };
  const visit = (n) => {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && looksLikeText(n.text)) {
      const p = n.parent;
      const isKey = (ts.isPropertyAssignment(p) && p.name === n) || ts.isLiteralTypeNode(p) || (ts.isJsxAttribute(p));
      if (!isKey && !skip(n)) edits.push({ start: n.getStart(sf), end: n.end, text: `tr(${JSON.stringify(n.text)})` });
      return;
    }
    if (ts.isTemplateExpression(n)) {
      let key = n.head.text;
      const args = [];
      n.templateSpans.forEach((s, i) => { key += `{${i}}${s.literal.text}`; args.push(s.expression.getText(sf)); });
      const lit = key.replace(/\{\d+\}/g, '');
      if (hasWord(lit) && looksLikeText(key.replace(/\{\d+\}/g, 'x')) && !skip(n)) {
        edits.push({ start: n.getStart(sf), end: n.end, text: `tr(${JSON.stringify(key)}, ${args.join(', ')})` });
        return;
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (!edits.length) continue;
  edits.sort((a, b) => b.start - a.start);
  let out = src;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  // import
  const imp = path.relative(path.dirname(file), path.join(root, 'lib', 'i18n')).replace(/\\/g, '/');
  const spec = imp.startsWith('.') ? imp : `./${imp}`;
  const existing = new RegExp(`import \\{([^}]*)\\} from '${spec.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}';`);
  if (existing.test(out)) out = out.replace(existing, (m, names) => (/\btr\b/.test(names) ? m : `import {${names.replace(/^\s*/, ' tr, ')}} from '${spec}';`));
  else {
    const imports = [...out.matchAll(/^import [\s\S]*?;$/gm)];
    const last = imports[imports.length - 1];
    const at = last ? last.index + last[0].length : 0;
    out = `${out.slice(0, at)}\nimport { tr } from '${spec}';${out.slice(at)}`;
  }
  total += edits.length;
  console.log(`${rel}: ${edits.length}`);
  if (!DRY) fs.writeFileSync(file, out);
}
console.log(`wrapped ${total}`);
