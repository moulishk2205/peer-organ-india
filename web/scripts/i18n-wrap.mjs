// One-off codemod: wraps visible JSX text in tr() / trn() from src/lib/i18n.
//   node scripts/i18n-wrap.mjs src            rewrite files, print a report
//   node scripts/i18n-wrap.mjs src --dry      report only
// - JSX text and string props that carry visible text (ATTRS) become tr('...').
// - A sentence split around values or inline elements (`Change to “{x}” waiting`) becomes ONE
//   trn('Change to “{0}” waiting', { 0: x }) so it can be translated with the target word order.
// - String or template literals rendered directly ({ok ? 'Yes' : 'No'}, {`Hi ${n}`}) become tr().
// English output is unchanged: JSX whitespace is cooked exactly as React does it.
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'src');
const DRY = process.argv.includes('--dry');
const ATTRS = new Set(['label', 'title', 'hint', 'aria-label', 'sub', 'placeholder', 'eyebrow', 'empty', 'titleText', 'alt', 'notReadyText', 'confirmLabel']);
const SKIP_ELEMENTS = new Set(['code', 'pre', 'kbd', 'style', 'script']);
const INLINE = new Set(['span', 'strong', 'b', 'em', 'i', 'a', 'Link', 'mark', 'small', 'sup', 'sub', 'time', 'abbr', 's', 'u', 'q', 'cite', 'bdi', 'br']);
const SKIP_FILES = [/lib[\\/]i18n\.tsx$/, /[\\/]i18n[\\/]/, /\.test\.tsx$/, /boot\.tsx$/, /main\.tsx$/];

const files = [];
const walk = (d) => {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.tsx') && !SKIP_FILES.some((r) => r.test(p))) files.push(p);
  }
};
walk(root);

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←', times: '×', copy: '©' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m));

/** React / Babel JSX text cleaning (cleanJSXElementLiteralChild). */
function cook(raw) {
  const lines = raw.split(/\r\n|\n|\r/);
  let lastNonEmpty = 0;
  lines.forEach((l, i) => { if (/[^ \t]/.test(l)) lastNonEmpty = i; });
  let out = '';
  lines.forEach((line, i) => {
    const first = i === 0, last = i === lines.length - 1, lastNE = i === lastNonEmpty;
    let t = line.replace(/\t/g, ' ');
    if (!first) t = t.replace(/^[ ]+/, '');
    if (!last) t = t.replace(/[ ]+$/, '');
    if (t) { if (!lastNE) t += ' '; out += t; }
  });
  return decode(out);
}

const worth = (s) => /[A-Za-z]/.test(s) && !(/^[^a-z]*$/.test(s) && s.trim().length <= 14) && !/[஀-௿]/.test(s);
const q = (s) => JSON.stringify(s);
const SP = /^[  ]/;
const SPE = /[  ]$/;

const report = { files: 0, text: 0, attrs: 0, exprs: 0, sentences: 0, mixed: [], literals: [] };

for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const edits = []; // { start, end, text } or { start, end, merge: true, key, holes: [[s, e, isExpr]] }
  const rel = path.relative(root, file).replace(/\\/g, '/');
  const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;

  const inSkippedElement = (n) => {
    for (let p = n.parent; p; p = p.parent) if (ts.isJsxElement(p) && SKIP_ELEMENTS.has(p.openingElement.tagName.getText(sf))) return true;
    return false;
  };

  /** Wrap a rendered expression: string literal, template literal, or the result branches of ?: && || ??. */
  const wrapExpr = (e) => {
    if (!e) return;
    if (ts.isParenthesizedExpression(e)) return wrapExpr(e.expression);
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) {
      if (worth(e.text)) { edits.push({ start: e.getStart(sf), end: e.end, text: `tr(${q(e.text)})` }); report.exprs++; }
      return;
    }
    if (ts.isTemplateExpression(e)) {
      let key = e.head.text;
      const args = [];
      e.templateSpans.forEach((sp, i) => { key += `{${i}}` + sp.literal.text; args.push(sp.expression.getText(sf)); });
      if (worth(key.replace(/\{\d+\}/g, ''))) { edits.push({ start: e.getStart(sf), end: e.end, text: `tr(${q(key)}, ${args.join(', ')})` }); report.exprs++; }
      return;
    }
    if (ts.isConditionalExpression(e)) { wrapExpr(e.whenTrue); wrapExpr(e.whenFalse); return; }
    if (ts.isBinaryExpression(e) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(e.operatorToken.kind)) {
      if (e.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken) wrapExpr(e.left);
      wrapExpr(e.right);
    }
  };

  const hasDisplayLiteral = (e) => {
    let found = false;
    const v = (x) => {
      if (found) return;
      if ((ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) && worth(x.text) && !ts.isJsxAttribute(x.parent)) found = true;
      else if (ts.isTemplateExpression(x)) found = true;
      else ts.forEachChild(x, v);
    };
    v(e);
    return found;
  };
  const isPart = (c) => {
    if (ts.isJsxText(c)) return true;
    if (ts.isJsxExpression(c)) return !!c.expression && !hasDisplayLiteral(c.expression);
    if (ts.isJsxSelfClosingElement(c)) return true;
    if (ts.isJsxElement(c)) return INLINE.has(c.openingElement.tagName.getText(sf));
    return false;
  };
  const merged = new Set();

  /** Turn a run like `Change to “{x}” waiting <b>now</b>` into one trn() call with placeholders. */
  const mergeSentences = (n) => {
    const kids = [...n.children];
    let i = 0;
    while (i < kids.length) {
      if (!isPart(kids[i])) { i++; continue; }
      let j = i;
      while (j < kids.length && isPart(kids[j])) j++;
      let run = kids.slice(i, j);
      i = j;
      const blank = (c) => ts.isJsxText(c) && cook(c.getFullText(sf)) === '';
      const edge = (c) => blank(c) || ts.isJsxSelfClosingElement(c) || (ts.isJsxExpression(c) && !c.expression);
      while (run.length && edge(run[0])) run = run.slice(1);
      while (run.length && edge(run[run.length - 1])) run = run.slice(0, -1);
      const hasWords = run.some((c) => ts.isJsxText(c) && /[A-Za-z]{2,}/.test(cook(c.getFullText(sf))));
      const holes = run.filter((c) => !ts.isJsxText(c));
      if (!hasWords || !holes.length) continue;
      let key = '';
      let k = 0;
      for (const c of run) key += ts.isJsxText(c) ? cook(c.getFullText(sf)) : `{${k++}}`;
      const core = key.trim();
      if (!worth(core.replace(/\{\d+\}/g, ''))) continue;
      const first = run[0], last = run[run.length - 1];
      const pre = ts.isJsxText(first) ? (SP.test(key) ? '{" "}' : first.getFullText(sf).match(/^\s*/)[0]) : '';
      const post = ts.isJsxText(last) ? (SPE.test(key) ? '{" "}' : last.getFullText(sf).match(/\s*$/)[0]) : '';
      edits.push({
        start: ts.isJsxText(first) ? first.getFullStart() : first.getStart(sf),
        end: last.end,
        merge: true,
        key: core,
        pre,
        post,
        holes: holes.map((c) => [c.getStart(sf), c.end, ts.isJsxExpression(c)]),
      });
      run.forEach((c) => merged.add(c));
      report.sentences++;
    }
  };

  const visit = (n) => {
    if ((ts.isJsxElement(n) || ts.isJsxFragment(n)) && !inSkippedElement(n)) mergeSentences(n);
    if (ts.isJsxText(n)) {
      if (!merged.has(n) && !inSkippedElement(n)) {
        const raw = n.getFullText(sf);
        const cooked = cook(raw);
        if (worth(cooked)) {
          const pre = SP.test(cooked) ? '{" "}' : raw.match(/^\s*/)[0];
          const post = SPE.test(cooked) ? '{" "}' : raw.match(/\s*$/)[0];
          edits.push({ start: n.getFullStart(), end: n.end, text: `${pre}{tr(${q(cooked.trim())})}${post}` });
          report.text++;
        }
      }
      return;
    }
    if (ts.isJsxAttribute(n)) {
      const name = n.name.getText(sf);
      if (ATTRS.has(name) && n.initializer) {
        if (ts.isStringLiteral(n.initializer)) {
          if (worth(n.initializer.text)) { edits.push({ start: n.initializer.getStart(sf), end: n.initializer.end, text: `{tr(${q(n.initializer.text)})}` }); report.attrs++; }
        } else if (ts.isJsxExpression(n.initializer)) wrapExpr(n.initializer.expression);
      }
      ts.forEachChild(n, visit);
      return;
    }
    if (ts.isJsxExpression(n) && n.parent && (ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent)) && !merged.has(n) && !inSkippedElement(n)) wrapExpr(n.expression);
    if ((ts.isJsxElement(n) || ts.isJsxFragment(n)) && !inSkippedElement(n)) {
      const kids = n.children;
      const hasText = kids.some((c) => ts.isJsxText(c) && !merged.has(c) && /[A-Za-z]{2,}/.test(cook(c.getFullText(sf))));
      const hasOther = kids.some((c) => (ts.isJsxExpression(c) && c.expression) || ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c));
      if (hasText && hasOther) {
        const sentence = kids.map((c) => (ts.isJsxText(c) ? cook(c.getFullText(sf)) : '[…]')).join('').trim();
        if (sentence.split(/\s+/).length >= 3) report.mixed.push(`${rel}:${lineOf(n)}  ${sentence.slice(0, 110)}`);
      }
    }
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && n.parent && !ts.isImportDeclaration(n.parent) && !ts.isJsxAttribute(n.parent) && !ts.isLiteralTypeNode(n.parent)) {
      const v = n.text;
      if (/^[A-Z][a-z]/.test(v) || (/[a-z]/.test(v) && / /.test(v) && /^[A-Za-z]/.test(v))) {
        if (!/^[a-z-]+( [a-z-]+)*$/.test(v) || v.split(' ').length > 3) {
          const p = n.parent;
          const ctx = ts.isPropertyAssignment(p) ? `${p.name.getText(sf)}:` : ts.isCallExpression(p) ? `${p.expression.getText(sf).slice(-24)}()` : ts.SyntaxKind[p.kind];
          report.literals.push(`${rel}:${lineOf(n)}  [${ctx}] ${v.slice(0, 100)}`);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (!edits.length) continue;
  report.files++;

  // Render merged sentences (innermost first): each hole is the original child with the edits
  // inside it applied, so text inside a <Link> or a nested sentence is translated too.
  const applyWithin = (s0, e0) => {
    let o = src.slice(s0, e0);
    const inside = edits.filter((e) => e.text !== undefined && !e.dropped && e.start >= s0 && e.end <= e0);
    const top = inside.filter((e) => !inside.some((f) => f !== e && f.start <= e.start && f.end >= e.end && f.end - f.start > e.end - e.start));
    for (const e of top.sort((a, b) => b.start - a.start)) o = o.slice(0, e.start - s0) + e.text + o.slice(e.end - s0);
    inside.forEach((e) => { e.dropped = true; });
    return o;
  };
  for (const m of edits.filter((e) => e.merge).sort((a, b) => a.end - a.start - (b.end - b.start))) {
    const parts = m.holes.map(([s0, e0, isExpr], idx) => {
      const t = applyWithin(s0, e0);
      return `${idx}: ${isExpr ? t.slice(1, -1).trim() : t}`;
    });
    m.text = `${m.pre}{trn(${q(m.key)}, { ${parts.join(', ')} })}${m.post}`;
  }
  const all = edits.filter((e) => !e.dropped);
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  for (const e of all) { if (kept.length && e.start < kept[kept.length - 1].end) continue; kept.push(e); }
  let out = src;
  for (const e of kept.reverse()) out = out.slice(0, e.start) + e.text + out.slice(e.end);

  // imports
  const imp = path.relative(path.dirname(file), path.join(root, 'lib', 'i18n')).replace(/\\/g, '/');
  const spec = imp.startsWith('.') ? imp : `./${imp}`;
  const need = ['tr', 'trn'].filter((x) => new RegExp(`\\b${x}\\(`).test(out));
  const existing = new RegExp(`import \\{([^}]*)\\} from '${spec.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}';`);
  if (existing.test(out)) {
    out = out.replace(existing, (m, names) => {
      const add = need.filter((x) => !new RegExp(`\\b${x}\\b`).test(names));
      return add.length ? `import {${names.replace(/^\s*/, ` ${add.join(', ')}, `)}} from '${spec}';` : m;
    });
  } else if (need.length) {
    const imports = [...out.matchAll(/^import [\s\S]*?;$/gm)];
    const lastImport = imports[imports.length - 1];
    const at = lastImport ? lastImport.index + lastImport[0].length : 0;
    out = `${out.slice(0, at)}\nimport { ${need.join(', ')} } from '${spec}';${out.slice(at)}`;
  }
  if (!DRY) fs.writeFileSync(file, out);
}

console.log(`files changed ${report.files}, JSX text ${report.text}, props ${report.attrs}, expressions ${report.exprs}, sentences ${report.sentences}`);
fs.writeFileSync(path.join(root, '..', 'scripts', 'i18n-report-mixed.txt'), report.mixed.join('\n'));
fs.writeFileSync(path.join(root, '..', 'scripts', 'i18n-report-literals.txt'), report.literals.join('\n'));
console.log(`unmerged mixed sentences ${report.mixed.length}, other literals ${report.literals.length} (see scripts/i18n-report-*.txt)`);
