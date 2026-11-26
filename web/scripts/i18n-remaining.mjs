// Lists English text in the source that is not yet inside tr() / trn() / trs().
//   node scripts/i18n-remaining.mjs src [--json]
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'src');
const JSON_OUT = process.argv.includes('--json');
const SKIP_FILES = [/lib[\\/]i18n\.tsx$/, /[\\/]i18n[\\/]/, /\.test\.tsx?$/, /boot\.tsx$/, /main\.tsx$/];
const NON_TEXT_ATTRS = new Set(['className', 'to', 'href', 'type', 'role', 'key', 'value', 'name', 'id', 'htmlFor', 'inputMode', 'autoComplete', 'tone', 'size', 'weight', 'src', 'srcSet', 'sizes', 'method', 'target', 'rel', 'lang', 'accept', 'pattern', 'fill', 'stroke', 'd', 'viewBox', 'loading', 'decoding', 'data-ch', 'data-word', 'data-glow', 'aria-controls', 'aria-labelledby', 'aria-describedby', 'aria-live', 'aria-current', 'icon', 'variant', 'kind', 'status', 'organ', 'mode', 'initial', 'spellCheck', 'enterKeyHint']);
const files = [];
const walk = (d) => {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (/\.tsx?$/.test(p) && !p.endsWith('.d.ts') && !SKIP_FILES.some((r) => r.test(p))) files.push(p);
  }
};
walk(root);
const looksLikeText = (v) => /[a-z]/.test(v) && (/^[A-Z][a-z’']/.test(v) || (v.trim().split(/\s+/).length >= 3 && /^[A-Za-z]/.test(v.trim()))) && !/^[a-z0-9-]+( [a-z0-9-]+)*$/.test(v) && !/^\/|^https?:|^#|^\.|^[\w.-]+\.(png|svg|webp|jpg|pdf|csv)$/.test(v) && !/[஀-௿]/.test(v);
const out = [];
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const rel = path.relative(root, file).replace(/\\/g, '/');
  const inTr = (n) => {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isCallExpression(p) && /^(tr|trn|trs)$/.test(p.expression.getText(sf))) return true;
      if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isTypeNode(p)) return true;
      if (ts.isJsxAttribute(p) && NON_TEXT_ATTRS.has(p.name.getText(sf))) return true;
      if (ts.isCallExpression(p) && /^(api\.\w+|qs|fetch|new URL|localStorage\.\w+|console\.\w+|document\.\w+|navigator\.\w+|matchMedia|window\.matchMedia|el\.closest|querySelector\w*)$/.test(p.expression.getText(sf))) return true;
      if (ts.isElementAccessExpression(p)) return true;
      if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(p.operatorToken.kind)) return true;
      if (ts.isCaseClause(p)) return true;
    }
    return false;
  };
  const visit = (n) => {
    if (ts.isJsxText(n)) {
      const t = n.getText(sf).replace(/\s+/g, ' ').trim();
      if (/[A-Za-z]{2,}/.test(t) && /[a-z]/.test(t)) out.push({ file: rel, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, ctx: 'JSXText', text: t });
    } else if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && looksLikeText(n.text) && !inTr(n)) {
      const p = n.parent;
      const ctx = ts.isPropertyAssignment(p) ? `${p.name.getText(sf)}:` : ts.isCallExpression(p) ? `${p.expression.getText(sf).slice(-28)}()` : ts.isJsxAttribute(p) ? `@${p.name.getText(sf)}` : ts.SyntaxKind[p.kind];
      out.push({ file: rel, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, ctx, text: n.text });
    } else if (ts.isTemplateExpression(n) && !inTr(n)) {
      const t = n.head.text + n.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join('');
      if (looksLikeText(t.replace(/\{\d+\}/g, 'x'))) {
        const p = n.parent;
        const ctx = ts.isPropertyAssignment(p) ? `${p.name.getText(sf)}:` : ts.isCallExpression(p) ? `${p.expression.getText(sf).slice(-28)}()` : ts.SyntaxKind[p.kind];
        out.push({ file: rel, line: sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1, ctx: `tmpl ${ctx}`, text: t });
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
if (JSON_OUT) console.log(JSON.stringify(out, null, 1));
else {
  for (const o of out) console.log(`${o.file}:${o.line}  [${o.ctx}] ${o.text.slice(0, 110)}`);
  console.error(`${out.length} remaining`);
}
