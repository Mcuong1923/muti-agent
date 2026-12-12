#!/usr/bin/env node
// Rewrites the module map in docs/ARCHITECTURE.md from the code: one row per module in src/office, with its line count
// and the first sentence of the comment at the top of the file. Run it after adding, removing or renaming a module.
//
//   node scripts/module-map.mjs          # rewrite the table
//   node scripts/module-map.mjs --check  # exit 1 if the table is out of date (for CI)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEAD = '### Module map';

export const what = (text) => {
  const lines = [];
  for (const l of text.split(/\r?\n/)) { if (!l.startsWith('//')) break; lines.push(l.replace(/^\/\/\s?/, '')); }
  const first = lines.join(' ').trim();
  const end = first.search(/\.(\s|$)/);
  return (end > 0 ? first.slice(0, end + 1) : first).replace(/\|/g, '\\|') || '…';
};

export const buildModuleMap = (srcDir, eol = '\n') => {
  const files = fs.readdirSync(srcDir, { recursive: true })
    .map((f) => f.split(path.sep).join('/'))
    .filter((f) => f.endsWith('.js') && f !== 'main.js')
    .sort();
  const rows = files.map((f) => {
    const text = fs.readFileSync(path.join(srcDir, f), 'utf8');
    const lines = text.split(/\r?\n/).length - (text.endsWith('\n') ? 1 : 0);
    return `| \`${f}\` | ${lines} | ${what(text)} |`;
  });
  return { count: rows.length, table: ['| Module | Lines | What it is |', '| --- | ---: | --- |', ...rows].join(eol) };
};

export const updateModuleMapDoc = (doc, srcDir, docPath = 'docs/ARCHITECTURE.md') => {
  const at = doc.indexOf(HEAD);
  if (at < 0) throw new Error(`No "${HEAD}" heading in ${docPath}`);
  const start = doc.indexOf('| Module |', at);
  if (start < 0) throw new Error(`No module table under "${HEAD}" in ${docPath}`);
  const eol = doc.includes('\r\n') ? '\r\n' : '\n';
  const { count, table } = buildModuleMap(srcDir, eol);
  const end = (() => { const m = /\r?\n(?!\|)/g; m.lastIndex = start; const r = m.exec(doc); return r ? r.index : doc.length; })();
  return { count, next: doc.slice(0, start) + table + doc.slice(end) };
};

const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const SRC = path.join(ROOT, 'src', 'office'), DOC = path.join(ROOT, 'docs', 'ARCHITECTURE.md');
  const doc = fs.readFileSync(DOC, 'utf8');
  let count, next;
  try { ({ count, next } = updateModuleMapDoc(doc, SRC, DOC)); } catch (err) { console.error(err.message); process.exit(1); }
  if (process.argv.includes('--check')) {
    if (next !== doc) { console.error('docs/ARCHITECTURE.md module map is out of date: run node scripts/module-map.mjs'); process.exit(1); }
    console.log('Module map is up to date.');
  } else {
    fs.writeFileSync(DOC, next);
    console.log(`Module map: ${count} modules.`);
  }
}
