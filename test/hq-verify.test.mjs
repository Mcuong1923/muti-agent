import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fakeNpmEnv, isolateHqFixtures, writeAgent } from './hq-fixture.mjs';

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

test('hq verify giữ khóa qua build, E2E và đến khi writer thoát, writer dự án khác thử lại được', async () => {
  // Nạp engine sau khi cô lập TMPDIR để khóa máy của fixture nằm trong thư mục tạm.
  const { createHq } = await import('../server/hq/api.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify hq-'));
  const portServer = http.createServer((req, res) => hq.handle(req, res, new URL(req.url, 'http://localhost')));
  await new Promise((resolve, reject) => portServer.once('error', reject).listen(0, '127.0.0.1', resolve));
  const hq = createHq({ dataDir: path.join(root, 'data'), port: portServer.address().port, isLoopback: () => true });
  const { engine, store } = hq;
  const a = path.join(root, 'a'), b = path.join(root, 'b');
  const open = (dir, name) => fs.writeFileSync(path.join(dir, name), '');
  const seen = (dir, name) => fs.existsSync(path.join(dir, name));
  const { PATH } = fakeNpmEnv(root, `
    const { OFFICE_DIST_DIR, E2E_OUT } = process.env;
    const args = process.argv.slice(2);
    fs.appendFileSync('commands', [...args, OFFICE_DIST_DIR, E2E_OUT].join(' ') + '\\n');
    const phase = args[1] === 'build' ? 'build' : 'e2e';
    fs.writeFileSync(phase + '.started', '');
    await waitForFile(phase + '.release');
  `);
  const fake = writeAgent(root, 'agent', `
    await readPrompt();
    delete process.env.npm_execpath;
    process.env.PATH = ${JSON.stringify(PATH)};
    if (fs.existsSync('owner')) {
      hq('verify', 'e2e');
      fs.writeFileSync('verified', '');
      await waitForFile('exit.release');
    } else {
      fs.writeFileSync('ready', '');
      await waitForFile('retry');
      hq('verify', 'build');
    }
    hq('done', 'Đã xác minh');
  `);
  try {
    for (const [id, repoPath] of [['a', a], ['b', b]]) {
      fs.mkdirSync(repoPath);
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
    await until(() => seen(a, 'e2e.started'));
    await busy();
    open(a, 'e2e.release');
    await until(() => seen(a, 'verified'));
    await busy();
    open(a, 'exit.release');
    await until(() => owner.merged && !owner.lock);
    open(b, 'retry');
    open(b, 'build.release');
    await until(() => other.merged && !other.lock);
    assert.deepEqual(fs.readFileSync(path.join(a, 'commands'), 'utf8').trim().split('\n'), [
      'run build -- --webpack .next-verify-t-1 test-results-t-1',
      'run test:e2e .next-verify-t-1 test-results-t-1',
    ]);
    assert.equal(fs.readFileSync(path.join(b, 'commands'), 'utf8').trim(), 'run build -- --webpack .next-verify-t-2 test-results-t-2');
  } finally {
    store.db.settings.autoRun = false;
    for (const id of engine.live.keys()) engine.stopRun(id);
    await until(() => !engine.live.size);
    store.flush();
    await new Promise((resolve) => portServer.close(resolve));
  }
});
