import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { fakeNpmEnv, hqScript, isolateHqFixtures, writeAgent } from './hq-fixture.mjs';
import { createShardQueue } from '../server/hq/shards.mjs';

isolateHqFixtures();

test('verify queued không chạy lại lệnh cục bộ; shard chỉ dùng với e2e và phải hợp lệ', async () => {
  const { verify } = await import('../server/hq/verify.mjs');
  assert.equal(await verify('e2e', { queued: true }), undefined);
  await assert.rejects(verify('test', { cwd: '.', ticket: 'T-1', shard: '1/2' }), /Chỉ E2E/);
  await assert.rejects(verify('build', { cwd: '.', ticket: 'T-1', spec: 'a.spec.ts' }), /Chỉ E2E/);
  await assert.rejects(verify('e2e', { cwd: '.', ticket: 'T-1', shard: '0/2' }), /Shard/);
});

async function until(check) {
  for (let i = 0; i < 600; i++) {
    if (check()) return;
    await delay(20);
  }
  assert.fail('Quá hạn chờ lượt verify');
}

test('CLI nhận E2E queued trả ngay, server giữ build và báo cáo sau khi CLI thoát', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify queued-'));
  const cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd, 'app.js'), '// nguồn giả');
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const calls = [], reports = [], requests = [];
  const queue = createShardQueue({ outputRoot: path.join(root, 'reports'), port: async () => 26000,
    run: async (_file, args, opts) => {
      calls.push(args);
      if (args[1] === 'build') {
        await gate;
        fs.mkdirSync(path.join(cwd, opts.env.OFFICE_DIST_DIR));
        fs.writeFileSync(path.join(cwd, opts.env.OFFICE_DIST_DIR, 'BUILD_ID'), 'fake');
      }
    } });
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, body: JSON.parse(body) });
    const out = req.url.endsWith('/verify') ? queue.queueShard({ cwd, ticket: 'T-9', onReport: (text) => reports.push(text) }) : 'Đã kết thúc';
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, out }));
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  try {
    // Không cấp npm giả cho CLI: nếu chạy build cục bộ, ca này sẽ thất bại.
    await promisify(execFile)(process.execPath, [hqScript, 'verify', 'e2e'], {
      cwd, timeout: 5000, env: { ...process.env, HQ_URL: `http://127.0.0.1:${server.address().port}`, HQ_RUN_PASS: 'fixture' },
    });
    assert.deepEqual(requests[0], { url: '/hq/agent/verify', body: { kind: 'e2e' } });
    assert.equal(calls.length, 1);
    assert.equal(reports.length, 0);
    assert.equal(fs.existsSync(cwd), true);
    release();
    const [result] = await queue.waitForShards({ cwd, ticket: 'T-9' });
    assert.equal(result.state, 'passed');
    assert.equal(reports.length, 1);
    assert.equal(calls[1][1], 'test:e2e');
    assert.equal(JSON.parse(fs.readFileSync(result.report, 'utf8')).state, 'passed');
  } finally {
    release();
    await queue.waitForShards({ cwd, ticket: 'T-9' });
    await new Promise((resolve) => server.close(resolve));
  }
});

test('hq verify build giữ khóa đến khi writer thoát, writer dự án khác thử lại được', async () => {
  // Nạp engine sau khi cô lập TMPDIR để khóa máy của fixture nằm trong thư mục tạm.
  const { createHq } = await import('../server/hq/api.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify hq-'));
  const portServer = http.createServer((req, res) => hq.handle(req, res, new URL(req.url, 'http://localhost')));
  await new Promise((resolve, reject) => portServer.once('error', reject).listen(0, '127.0.0.1', resolve));
  const hq = createHq({ dataDir: path.join(root, 'data'), port: portServer.address().port, isLoopback: () => true });
  const { engine, store } = hq;
  const a = path.join(root, 'a'), b = path.join(root, 'b');
  const open = (dir, name) => fs.writeFileSync(path.join(dir, 'test-results-verify', name), '');
  const seen = (dir, name) => fs.existsSync(path.join(dir, 'test-results-verify', name));
  const { PATH } = fakeNpmEnv(root, `
    const { OFFICE_DIST_DIR, E2E_OUT } = process.env;
    const args = process.argv.slice(2);
    fs.appendFileSync('test-results-verify/commands', [...args, OFFICE_DIST_DIR, E2E_OUT].join(' ') + '\\n');
    const phase = args[1] === 'build' ? 'build' : 'e2e';
    fs.writeFileSync('test-results-verify/' + phase + '.started', '');
    await waitForFile('test-results-verify/' + phase + '.release');
    fs.mkdirSync(OFFICE_DIST_DIR, { recursive: true });
    fs.writeFileSync(path.join(OFFICE_DIST_DIR, 'BUILD_ID'), 'fixture');
  `);
  const fake = writeAgent(root, 'agent', `
    await readPrompt();
    delete process.env.npm_execpath;
    process.env.PATH = ${JSON.stringify(PATH)};
    if (fs.existsSync('test-results-verify/owner')) {
      hq('verify', 'build');
      fs.writeFileSync('test-results-verify/verified', '');
      await waitForFile('test-results-verify/exit.release');
    } else {
      fs.writeFileSync('test-results-verify/ready', '');
      await waitForFile('test-results-verify/retry');
      hq('verify', 'build');
    }
    hq('done', 'Đã xác minh');
  `);
  try {
    for (const [id, repoPath] of [['a', a], ['b', b]]) {
      fs.mkdirSync(repoPath);
      fs.mkdirSync(path.join(repoPath, 'test-results-verify'));
      store.db.projects.push({ id, repoPath, name: id, workMode: 'direct' });
    }
    open(a, 'owner');
    Object.assign(store.db.settings, { bins: { codex: fake }, autoRun: false });
    store.agent('codex').maxParallel = 2;
    const add = (projectId) => engine.createTicket({ projectId, assignee: 'codex', title: 'Verify' });
    const owner = add('a'), other = add('b');
    store.db.settings.autoRun = true;
    engine.kick();
    await until(() => seen(a, 'build.started') && seen(b, 'ready'));
    const pass = engine.live.get(other.lock).run.pass;
    const busy = () => assert.rejects(engine.agentOp(pass, 'verify', { kind: 'build' }), /đang bận/);
    await busy();
    await assert.rejects(engine.agentOp(engine.live.get(owner.lock).run.pass, 'verify', { kind: 'test' }), /đang xác minh/);
    open(a, 'build.release');
    await until(() => seen(a, 'verified'));
    await busy();
    open(a, 'exit.release');
    await until(() => owner.merged && !owner.lock);
    open(b, 'retry');
    open(b, 'build.release');
    await until(() => other.merged && !other.lock);
    assert.match(fs.readFileSync(path.join(a, 'test-results-verify/commands'), 'utf8').trim(), /^run build -- --webpack \.next-verify-t-1-[a-f0-9]{64} test-results-t-1$/);
    assert.match(fs.readFileSync(path.join(b, 'test-results-verify/commands'), 'utf8').trim(), /^run build -- --webpack \.next-verify-t-2-[a-f0-9]{64} test-results-t-2$/);
  } finally {
    store.db.settings.autoRun = false;
    for (const id of engine.live.keys()) engine.stopRun(id);
    await until(() => !engine.live.size);
    store.flush();
    await new Promise((resolve) => portServer.close(resolve));
  }
});
