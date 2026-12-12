import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { what } from '../../scripts/module-map.mjs';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'module-map.mjs');

const makeFixture = (eol, { trailingSection = true } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-module-map-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'office', 'core'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src', 'office', 'ui'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(dir, 'scripts', 'module-map.mjs'));

  const write = (rel, lines, endWithEol = true) =>
    fs.writeFileSync(path.join(dir, rel), lines.join(eol) + (endWithEol ? eol : ''));

  write('src/office/main.js', ['// Entry point skipped by the map.', 'export const main = true;']);
  write('src/office/core/alpha.js', [
    '// First part of a multi-line',
    '// summary with A | B. Second sentence ignored.',
    '//',
    'export const alpha = 1;',
  ]);
  write('src/office/ui/beta.js', ['export const beta = 2;', 'export const gamma = 3;']);

  const docLines = [
    '# Architecture',
    '',
    '### Module map',
    '',
    '| Module | Lines | What it is |',
    '| --- | ---: | --- |',
    '| `core/alpha.js` | 99 | Stale row. |',
  ];
  if (trailingSection) docLines.push('', '### Notes', 'Kept after the table.');
  write('docs/ARCHITECTURE.md', docLines, trailingSection);

  const run = (...args) => {
    try {
      return { status: 0, stdout: execFileSync(process.execPath, [path.join(dir, 'scripts', 'module-map.mjs'), ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }), stderr: '' };
    } catch (err) {
      return { status: err.status ?? 1, stdout: err.stdout ?? '', stderr: err.stderr ?? '' };
    }
  };
  return { dir, docPath: path.join(dir, 'docs', 'ARCHITECTURE.md'), run, write };
};

test('what() extracts identical summaries from LF and CRLF comments', () => {
  const lines = ['// First line', '// second | part. Extra sentence.', '//', 'export const x = 1;'];
  assert.equal(what(lines.join('\n') + '\n'), 'First line second \\| part.');
  assert.equal(what(lines.join('\r\n') + '\r\n'), 'First line second \\| part.');
  assert.equal(what('export const plain = 1;\r\n'), '…');
});

test('module-map generate and --check keep LF output unchanged and fail when stale', () => {
  const fx = makeFixture('\n');
  try {
    assert.equal(fx.run('--check').status, 1, 'stale LF table fails --check');
    const gen = fx.run();
    assert.equal(gen.status, 0);
    assert.match(gen.stdout, /2 modules/);

    const doc = fs.readFileSync(fx.docPath, 'utf8');
    assert.ok(!doc.includes('\r'), 'LF output stays pure LF');
    assert.equal(doc, [
      '# Architecture',
      '',
      '### Module map',
      '',
      '| Module | Lines | What it is |',
      '| --- | ---: | --- |',
      '| `core/alpha.js` | 4 | First part of a multi-line summary with A \\| B. |',
      '| `ui/beta.js` | 2 | … |',
      '',
      '### Notes',
      'Kept after the table.',
      '',
    ].join('\n'));
    assert.equal(fx.run('--check').status, 0, 'fresh LF table passes --check');

    fx.write('src/office/ui/beta.js', ['// Added doc.', 'export const beta = 2;', 'export const gamma = 3;']);
    assert.equal(fx.run('--check').status, 1, 'modified source makes LF --check fail');
  } finally {
    fs.rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('module-map generate and --check preserve CRLF checkout and fail when stale', () => {
  const fx = makeFixture('\r\n');
  const fxEof = makeFixture('\r\n', { trailingSection: false });
  try {
    assert.equal(fx.run('--check').status, 1, 'stale CRLF table fails --check');
    assert.equal(fx.run().status, 0);

    const doc = fs.readFileSync(fx.docPath, 'utf8');
    assert.ok(!/(?<!\r)\n/.test(doc), 'CRLF output has no lone LF');
    assert.ok(!/\r(?!\n)/.test(doc), 'CRLF output has no stray CR inside cells');
    assert.equal(doc, [
      '# Architecture',
      '',
      '### Module map',
      '',
      '| Module | Lines | What it is |',
      '| --- | ---: | --- |',
      '| `core/alpha.js` | 4 | First part of a multi-line summary with A \\| B. |',
      '| `ui/beta.js` | 2 | … |',
      '',
      '### Notes',
      'Kept after the table.',
      '',
    ].join('\r\n'));
    assert.equal(fx.run('--check').status, 0, 'fresh CRLF table passes --check');

    // A CRLF doc whose table was overwritten with LF lines is still flagged, and generate fixes it back.
    fs.writeFileSync(fx.docPath, doc.replace('| `core/alpha.js` | 4 | First part of a multi-line summary with A \\| B. |\r\n', '| `core/alpha.js` | 4 | First part of a multi-line summary with A \\| B. |\n'));
    assert.equal(fx.run('--check').status, 1, 'mixed LF row in CRLF doc fails --check');
    assert.equal(fx.run().status, 0);
    assert.equal(fx.run('--check').status, 0);

    // Real content drift in a CRLF source file must fail --check.
    fx.write('src/office/core/alpha.js', ['// Updated summary.', 'export const alpha = 1;']);
    assert.equal(fx.run('--check').status, 1, 'outdated CRLF doc fails --check');

    // CRLF doc with table at EOF and no trailing newline (matches docs/ARCHITECTURE.md layout).
    assert.equal(fxEof.run('--check').status, 1);
    assert.equal(fxEof.run().status, 0);
    const eofDoc = fs.readFileSync(fxEof.docPath, 'utf8');
    assert.ok(!/(?<!\r)\n/.test(eofDoc) && !/\r(?!\n)/.test(eofDoc));
    assert.ok(!eofDoc.endsWith('\n'), 'no trailing newline added when doc has none');
    assert.equal(fxEof.run('--check').status, 0);
  } finally {
    fs.rmSync(fx.dir, { recursive: true, force: true });
    fs.rmSync(fxEof.dir, { recursive: true, force: true });
  }
});
