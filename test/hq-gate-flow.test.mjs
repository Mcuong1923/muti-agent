import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runGate } from '../server/hq/gate.mjs';

// Bằng chứng T-107 ngày 12/12/2026, macOS, Node 24.22.2.
// SHA-256 của server/hq/gate.mjs đã kiểm tra:
// a9f2410c31d64d2ad431c08509875d0cf31807b1b1aecd6c6252d01064536445
// Hai bộ gate đạt 14/14. Toàn dự án: 336 đạt, 1 ca Windows native bỏ qua trên macOS.
// ESLint, module-map --check và build webpack (.next-verify) cùng thoát 0.
// runGate trên ba file T-107 trả ok=true, highRisk=true. T-112 kiểm phần ghép engine.

// Kiểm tra tiến trình thật độc lập với engine và phiên HQ của người chạy.
function fixture(t, script) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-process-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 10 }));
  fs.mkdirSync(path.join(cwd, 'test'));
  fs.mkdirSync(path.join(cwd, 'scripts'));
  fs.writeFileSync(path.join(cwd, 'test/hq-check.test.mjs'), script);
  fs.writeFileSync(path.join(cwd, 'scripts/module-map.mjs'),
    "import fs from 'node:fs'; fs.writeFileSync('module-map-ran', String(process.argv[2]));");
  const run = options => runGate({
    cwd, files: ['docs/change.md'],
    ticket: { scope: ['docs'], accept: ['node --test test/hq-check.test.mjs'] },
    ...options,
  });
  return { cwd, run };
}

test('tiến trình chạy trong worktree, không nhận biến phiên hay khóa từ server', async t => {
  const { cwd, run } = fixture(t, [
    "import assert from 'node:assert/strict';",
    "import fs from 'node:fs';",
    "assert.equal(process.env.HQ_RUN_PASS, undefined);",
    "assert.equal(process.env.GATE_TEST_PRIVATE_KEY, undefined);",
    "assert.ok(fs.existsSync('scripts/module-map.mjs'));",
    "console.log('đã nghiệm thu');",
  ].join('\n'));
  const previous = process.env.GATE_TEST_PRIVATE_KEY;
  process.env.GATE_TEST_PRIVATE_KEY = 'giá trị của fixture';
  t.after(() => {
    if (previous === undefined) delete process.env.GATE_TEST_PRIVATE_KEY;
    else process.env.GATE_TEST_PRIVATE_KEY = previous;
  });
  const result = await run();
  assert.equal(result.ok, true, result.log);
  assert.match(result.log, /đã nghiệm thu/);
  assert.equal(fs.readFileSync(path.join(cwd, 'module-map-ran'), 'utf8'), '--check');
});

test('tiến trình trả lỗi giữ phần cuối log trong giới hạn, che token và ngừng các bước sau', async t => {
  // Giữ token ở cuối cùng một luồng, không phụ thuộc thứ tự đọc stdout và stderr.
  const { cwd, run } = fixture(t, "console.error('dòng log '.repeat(7000) + 'token=fixture-secret'); process.exitCode = 7;");
  const result = await run();
  assert.equal(result.ok, false);
  assert.ok(result.log.length <= 16_384);
  assert.match(result.log, /token=•••/);
  assert.doesNotMatch(result.log, /fixture-secret/);
  assert.equal(fs.existsSync(path.join(cwd, 'module-map-ran')), false);
});

test('cổng dừng cây tiến trình quá hạn và không chuyển sang bước kế tiếp', { timeout: 20_000 }, async t => {
  const { cwd, run } = fixture(t, 'setInterval(() => {}, 1000);');
  const result = await run({ timeoutMs: 400 });
  assert.equal(result.ok, false);
  assert.match(result.log, /quá thời gian/);
  assert.equal(fs.existsSync(path.join(cwd, 'module-map-ran')), false);
});
