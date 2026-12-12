import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createShardQueue, parseShard, parseSpec } from '../server/hq/shards.mjs';
import { fakeNpmEnv } from './hq-fixture.mjs';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture(t, options = {}) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hq shard '));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.writeFileSync(path.join(cwd, 'app.mjs'), 'export const a = 1;');
  const calls = [], reports = [];
  let port = 20000;
  const run = async (file, args, opts) => {
    calls.push({ file, args, ...opts });
    if (options.run) await options.run(file, args, opts);
    if (args[1] === 'build') {
      fs.mkdirSync(path.join(cwd, opts.env.OFFICE_DIST_DIR), { recursive: true });
      fs.writeFileSync(path.join(cwd, opts.env.OFFICE_DIST_DIR, 'BUILD_ID'), 'fake');
    }
  };
  const queue = createShardQueue({ run, port: async () => { port += 100; return port; }, concurrency: 2, outputRoot: path.join(cwd, 'test-results-shards'), ...options.queue });
  return { cwd, calls, reports, queue, add: (shard, ticket = 'T-3') => queue.queueShard({ cwd, ticket, shard, onReport: (text) => reports.push(text) }) };
}
test('parseShard không nhận tham số shell, 0, vượt tổng hoặc số quá lớn', () => {
  assert.deepEqual(parseShard('2/3'), { index: 2, total: 3, value: '2/3' });
  for (const value of ['0/2', '3/2', '1/0', '1/129', '1/2 --force', '../x', '1', '1.5/2', '1/2\n']) assert.throws(() => parseShard(value), /Shard/);
});
test('queue trả sớm, shard song song dùng chung một build, output/cổng tách riêng', async (t) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const f = fixture(t, { run: async (_file, args) => { if (args[1] === 'build') await gate; } });
  const a = f.add('1/2'), b = f.add('2/2');
  assert.equal(a.queued, true); assert.equal(a.state, 'queued'); assert.equal(f.calls.length, 0);
  assert.notEqual(a.outputDir, b.outputDir);
  const duplicate = f.add('1/2'); assert.equal(duplicate.id, a.id);
  let finished = false;
  const all = f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' }).then((r) => { finished = true; return r; });
  await delay(10); assert.equal(finished, false); assert.equal(fs.existsSync(f.cwd), true);
  release();
  const results = await all;
  assert.equal(results.length, 2); assert.ok(results.every((r) => r.state === 'passed'));
  assert.equal(f.calls.filter((c) => c.args[1] === 'build').length, 1);
  const e2e = f.calls.filter((c) => c.args[1] === 'test:e2e');
  assert.equal(e2e.length, 2); assert.equal(f.reports.length, 2);
  assert.notEqual(e2e[0].env.E2E_PORT, e2e[1].env.E2E_PORT);
  for (const key of ['E2E_OUT', 'PLAYWRIGHT_BLOB_OUTPUT_DIR', 'PLAYWRIGHT_HTML_OUTPUT_DIR', 'PLAYWRIGHT_JSON_OUTPUT_NAME']) assert.notEqual(e2e[0].env[key], e2e[1].env[key]);
  assert.equal(e2e[0].env.OFFICE_DIST_DIR, '.next-verify-t-3');
  assert.ok(e2e[0].args.includes('--shard=1/2'));
  assert.ok(e2e.every((c) => !c.args.includes('--fully-parallel')));
  const config = fs.readFileSync(new URL('../playwright.config.ts', import.meta.url), 'utf8');
  assert.match(config, /fullyParallel: false/);
});
test('build được dùng lại qua hàng đợi mới, đổi nguồn buộc build lại', async (t) => {
  const f = fixture(t); f.add('1/1'); await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  const queue2 = createShardQueue({ run: async (_file, args) => { assert.notEqual(args[1], 'build'); }, port: async () => 25000, outputRoot: path.join(f.cwd, 'test-results-shards') });
  queue2.queueShard({ cwd: f.cwd, ticket: 'T-3', shard: '1/1' });
  assert.equal((await queue2.waitForShards({ cwd: f.cwd, ticket: 'T-3' }))[0].state, 'passed');
  fs.writeFileSync(path.join(f.cwd, 'app.mjs'), 'export const a = 2;');
  f.add('1/1'); await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.equal(f.calls.filter((c) => c.args[1] === 'build').length, 2);
});
test('build lỗi báo mọi shard, không chạy E2E, nhả chờ worktree', async (t) => {
  const f = fixture(t, { run: async (_file, args) => { if (args[1] === 'build') throw new Error('build giả lỗi'); } });
  f.add('1/2'); f.add('2/2');
  const result = await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.ok(result.every((r) => r.state === 'failed')); assert.equal(f.reports.length, 2);
  assert.equal(f.calls.filter((c) => c.args[1] === 'test:e2e').length, 0);
});
test('không ghép shard hai bản nguồn, báo cũ cần chạy lại và cập nhật report', async (t) => {
  const f = fixture(t);
  const a = f.add('1/2');
  const [first] = await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.equal(first.state, 'passed');
  fs.writeFileSync(path.join(f.cwd, 'app.mjs'), 'export const a = 2;');
  const b = f.add('2/2');
  const results = await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.deepEqual(results.map((r) => r.state), ['stale', 'passed']);
  assert.notEqual(a.sourceHash, b.sourceHash);
  assert.equal(results[0].sourceHash, a.sourceHash);
  assert.match(results[0].error, /cần chạy lại/);
  assert.equal(JSON.parse(fs.readFileSync(a.report, 'utf8')).state, 'stale');
  assert.ok(f.reports.some((text) => text.includes('CẦN CHẠY LẠI')));
  assert.equal(f.calls.filter((c) => c.args[1] === 'build').length, 2);
  f.add('1/2');
  const retry = await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.equal(retry.length, 2);
  assert.ok(retry.every((r) => r.state === 'passed' && r.sourceHash === b.sourceHash));
  assert.equal(f.calls.filter((c) => c.args[1] === 'build').length, 2);
});
test('nguồn đổi sau shard cuối hoặc trong lúc E2E đều làm kết quả cũ mất hiệu lực', async (t) => {
  const f = fixture(t, { run: async (_file, args, opts) => {
    if (args[1] === 'test:e2e') fs.writeFileSync(path.join(opts.cwd, 'app.mjs'), 'export const a = 2;');
  } });
  f.add('1/1');
  const [during] = await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.equal(during.state, 'stale');
  f.add('1/1');
  assert.equal((await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' }))[0].state, 'passed');
  fs.writeFileSync(path.join(f.cwd, 'app.mjs'), 'export const a = 3;');
  assert.equal((await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' }))[0].state, 'stale');
});
test('shard lỗi và callback lỗi vẫn hoàn tất, queue tiếp tục', async (t) => {
  const f = fixture(t, { run: async (_file, args) => { if (args.includes('--shard=1/2')) throw new Error('test giả lỗi'); } });
  f.queue.queueShard({ cwd: f.cwd, ticket: 'T-3', shard: '1/2', onReport() { throw new Error('nơi nhận lỗi'); } });
  f.add('2/2');
  const results = await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.deepEqual(results.map((r) => r.state), ['failed', 'passed']);
});
test('wait giữ worktree đến khi onReport hoàn tất kể cả shard đã đổi trạng thái passed', async (t) => {
  const f = fixture(t);
  let release, entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  f.queue.queueShard({ cwd: f.cwd, ticket: 'T-3', onReport: async () => { entered(); await gate; } });
  await started;
  let finished = false;
  const results = f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' }).then((r) => { finished = true; return r; });
  try {
    await delay(10);
    assert.equal(finished, false);
    assert.equal(fs.existsSync(f.cwd), true);
  } finally { release(); }
  assert.equal((await results)[0].state, 'passed');
});
for (const failed of [false, true]) test(`wait nhận shard thêm lúc onReport đang chờ, shard sau ${failed ? 'lỗi' : 'đạt'}`, async (t) => {
  const firstReport = deferred(), releaseFirst = deferred(), secondRun = deferred(), releaseSecond = deferred();
  const f = fixture(t, { run: async (_file, args) => {
    if (args.includes('--shard=2/2')) {
      secondRun.resolve();
      await releaseSecond.promise;
      if (failed) throw new Error('shard sau bị lỗi');
    }
  } });
  f.queue.queueShard({ cwd: f.cwd, ticket: 'T-3', shard: '1/2', onReport: async () => { firstReport.resolve(); await releaseFirst.promise; } });
  await firstReport.promise;
  let finished = false;
  const waiting = f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' }).then((r) => { finished = true; return r; });
  f.add('2/2');
  try {
    await secondRun.promise;
    releaseFirst.resolve();
    await delay(10);
    assert.equal(finished, false, 'không trả trước shard vừa thêm');
    releaseSecond.resolve();
    const results = await waiting;
    assert.deepEqual(results.map((r) => r.state), ['passed', failed ? 'failed' : 'passed']);
  } finally {
    releaseFirst.resolve(); releaseSecond.resolve();
    await waiting;
    await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  }
});
test('wait chờ callback của lượt cũ bị retry rồi chỉ trả kết quả mới nhất', async (t) => {
  const oldReport = deferred(), releaseOld = deferred(), retryReport = deferred();
  const f = fixture(t);
  f.queue.queueShard({ cwd: f.cwd, ticket: 'T-3', onReport: async () => { oldReport.resolve(); await releaseOld.promise; } });
  await oldReport.promise;
  const retry = f.queue.queueShard({ cwd: f.cwd, ticket: 'T-3', onReport: () => retryReport.resolve() });
  await retryReport.promise;
  let finished = false;
  const waiting = f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' }).then((r) => { finished = true; return r; });
  try {
    await delay(10);
    assert.equal(finished, false, 'callback cũ vẫn giữ vòng đời worktree');
    releaseOld.resolve();
    const results = await waiting;
    assert.equal(results.length, 1);
    assert.equal(results[0].id, retry.id);
    assert.equal(results[0].state, 'passed');
  } finally { releaseOld.resolve(); await waiting; }
});
for (const script of ['fake-claude.sh', 'fake-cloudflared.sh']) test(`đổi ${script} làm mọi shard stale và lần chạy lại dùng nguồn mới`, async (t) => {
  let file;
  const f = fixture(t, { run: async (_cmd, args) => {
    if (args[1] === 'test:e2e' && fs.readFileSync(file, 'utf8').includes('exit 1')) throw new Error('script fixture bị lỗi');
  } });
  fs.mkdirSync(path.join(f.cwd, 'tests/e2e'), { recursive: true });
  file = path.join(f.cwd, 'tests/e2e', script);
  fs.writeFileSync(file, '#!/bin/sh\nexit 0\n');
  const original = f.add('1/2'); f.add('2/2');
  assert.ok((await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' })).every((r) => r.state === 'passed'));
  fs.writeFileSync(file, '#!/bin/sh\nexit 1\n');
  const stale = await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.deepEqual(stale.map((r) => r.state), ['stale', 'stale']);
  assert.ok(stale.every((r) => JSON.parse(fs.readFileSync(r.report, 'utf8')).state === 'stale'));
  const retry = f.add('1/2'); f.add('2/2');
  assert.notEqual(retry.sourceHash, original.sourceHash);
  const failed = await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.ok(failed.every((r) => r.state === 'failed' && r.sourceHash === retry.sourceHash));
  fs.writeFileSync(file, '#!/bin/sh\nexit 0\n');
  f.add('1/2'); f.add('2/2');
  assert.ok((await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' })).every((r) => r.state === 'passed'));
  assert.equal(f.calls.filter((c) => c.args[1] === 'build').length, 3);
});
test('không cho đổi nguồn khi worktree vẫn có shard chạy', async (t) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const f = fixture(t, { run: async (_file, args) => { if (args[1] === 'test:e2e') await gate; } });
  f.add('1/2');
  await delay(10);
  fs.writeFileSync(path.join(f.cwd, 'app.mjs'), 'export const a = 3;');
  assert.throws(() => f.add('2/2'), /bản nguồn khác/);
  release(); await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
});
test('ticket khác có build và output riêng, ticket ID không phải object', async (t) => {
  const f = fixture(t);
  assert.throws(() => f.add('1/1', { id: 'T-3' }), /ticket/);
  const a = f.add('1/1', 'T-3'), b = f.add('1/1', 'T-4');
  await f.queue.waitForShards({ cwd: f.cwd });
  assert.notEqual(a.distDir, b.distDir); assert.notEqual(a.outputDir, b.outputDir);
});

test('retry thay kết quả thất bại cũ và không chạy lại build thành công', async (t) => {
  let failing = true;
  const f = fixture(t, { run: async (_file, args) => { if (args[1] === 'test:e2e' && failing) throw new Error('lỗi tạm'); } });
  f.add('1/1');
  assert.equal((await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' }))[0].state, 'failed');
  failing = false; f.add('1/1');
  const results = await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.equal(results.length, 1); assert.equal(results[0].state, 'passed');
  assert.equal(f.calls.filter((c) => c.args[1] === 'build').length, 1);
});

test('runner thật dùng npm giả, lưu log và timeout dọn cả tiến trình con trước báo cáo', { timeout: 40_000 }, async (t) => {
  const f = fixture(t);
  const env = fakeNpmEnv(f.cwd, `
    if (process.argv[3] === 'build') {
      fs.mkdirSync(process.env.OFFICE_DIST_DIR, { recursive: true });
      fs.writeFileSync(path.join(process.env.OFFICE_DIST_DIR, 'BUILD_ID'), 'fake');
    } else {
      const { spawn } = require('node:child_process');
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
      fs.writeFileSync('child.pid', String(child.pid));
      console.log('npm giả đã chạy');
      setInterval(() => {}, 1000);
    }
  `, { ...process.env, FAKE_HQ_ROOT: path.dirname(f.cwd) });
  const queue = createShardQueue({ env, port: async () => 27000, timeoutMs: process.platform === 'win32' ? 10_000 : 3000, outputRoot: path.join(f.cwd, 'test-results-shards') });
  queue.queueShard({ cwd: f.cwd, ticket: 'T-3', shard: '1/1' });
  const [result] = await queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.equal(result.state, 'failed'); assert.match(result.error, /Quá hạn/);
  const pid = Number(fs.readFileSync(path.join(f.cwd, 'child.pid'), 'utf8'));
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.match(fs.readFileSync(path.join(result.outputDir, 'run.log'), 'utf8'), /npm giả đã chạy/);
});

test('output ngoài worktree vẫn còn sau khi worktree được gỡ', async (t) => {
  const reports = fs.mkdtempSync(path.join(os.tmpdir(), 'hq shard reports '));
  t.after(() => fs.rmSync(reports, { recursive: true, force: true }));
  const f = fixture(t, { queue: { outputRoot: reports }, run: async (_file, _args, opts) => fs.appendFileSync(opts.log, 'bằng chứng\n') });
  const job = f.add('1/1'); await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  fs.rmSync(f.cwd, { recursive: true, force: true });
  assert.match(fs.readFileSync(path.join(job.outputDir, 'run.log'), 'utf8'), /bằng chứng/);
});

test('file kiểu Next sinh không làm hỏng build, sửa .env buộc build lại', async (t) => {
  const f = fixture(t, { run: async (_file, args, opts) => {
    if (args[1] === 'build') fs.writeFileSync(path.join(opts.cwd, 'next-env.d.ts'), '// Next tự sinh');
  } });
  f.add('1/1');
  assert.equal((await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' }))[0].state, 'passed');
  fs.writeFileSync(path.join(f.cwd, '.env.local'), 'SAFE_VALUE=1');
  f.add('1/1');
  assert.equal((await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' }))[0].state, 'passed');
  assert.equal(f.calls.filter((c) => c.args[1] === 'build').length, 2);
});

test('spec-only chạy server như shard1/1, file spec riêng không bị dedup và có JSON report', async (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.join(f.cwd, 'tests/e2e'), { recursive: true });
  for (const name of ['a.spec.ts', 'b.spec.ts']) fs.writeFileSync(path.join(f.cwd, 'tests/e2e', name), '// giả');
  const add = (spec) => f.queue.queueShard({ cwd: f.cwd, ticket: 'T-3', spec, onReport: (text) => f.reports.push(text) });
  const a = add('a.spec.ts'), b = add('tests/e2e/b.spec.ts');
  assert.notEqual(a.id, b.id); assert.equal(a.shard, '1/1');
  const results = await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.equal(results.length, 2); assert.ok(results.every((r) => r.state === 'passed'));
  assert.equal(f.calls.filter((c) => c.args[1] === 'build').length, 1);
  assert.ok(f.calls.some((c) => c.args.includes('tests/e2e/a.spec.ts')));
  const report = JSON.parse(fs.readFileSync(a.report, 'utf8'));
  assert.equal(report.spec, 'tests/e2e/a.spec.ts'); assert.equal(report.state, 'passed');
  assert.ok(f.reports.some((text) => text.includes(a.report)));
  for (const value of ['../a.spec.ts', '--grep=x.spec.ts', '/tmp/a.spec.ts', 'a.spec.ts;echo', 'tests/e2e/../a.spec.ts']) assert.throws(() => parseSpec(value, f.cwd), /Spec/);
});

test('engine chọn outputRoot mỗi job mà không đụng repo', async (t) => {
  const reports = fs.mkdtempSync(path.join(os.tmpdir(), 'hq server reports '));
  t.after(() => fs.rmSync(reports, { recursive: true, force: true }));
  const f = fixture(t);
  const job = f.queue.queueShard({ cwd: f.cwd, ticket: 'T-3', shard: '1/1', outputRoot: reports });
  const [result] = await f.queue.waitForShards({ cwd: f.cwd, ticket: 'T-3' });
  assert.equal(result.state, 'passed');
  assert.ok(job.outputDir.startsWith(reports + path.sep));
  assert.equal(fs.existsSync(path.join(f.cwd, 'test-results-t-3')), false);
});
