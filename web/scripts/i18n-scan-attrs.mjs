// Lists JSX attribute names that carry literal text, to decide which props the i18n codemod wraps.
import ts from 'typescript';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'src');
const files = [];
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (p.endsWith('.tsx') && !p.includes('.test.')) files.push(p); } };
walk(root);
const counts = new Map();
for (const file of files) {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (n) => {
    if (ts.isJsxAttribute(n) && n.initializer && ts.isStringLiteral(n.initializer)) {
      const v = n.initializer.text;
      if (/[a-z]/.test(v) && /\s/.test(v)) {
        const name = n.name.getText(sf);
        const c = counts.get(name) ?? { n: 0, ex: [] };
        c.n++;
        if (c.ex.length < 3) c.ex.push(v.slice(0, 50));
        counts.set(name, c);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
for (const [k, v] of [...counts].sort((a, b) => b[1].n - a[1].n)) console.log(String(v.n).padStart(4), k.padEnd(18), JSON.stringify(v.ex));
