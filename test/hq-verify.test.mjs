import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { isolateHqTests } from './fake-agent.mjs';

isolateHqTests();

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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-'));
  const portServer = http.createServer((req, res) => hq.handle(req, res, new URL(req.url, 'http://localhost')));
  await new Promise((resolve, reject) => portServer.once('error', reject).listen(0, '127.0.0.1', resolve));
  const hq = createHq({ dataDir: path.join(root, 'data'), port: portServer.address().port, isLoopback: () => true });
  const { engine, store } = hq;
  const a = path.join(root, 'a'), b = path.join(root, 'b');
  const fake = path.join(root, 'agent');
  const open = (dir, name) => fs.writeFileSync(path.join(dir, name), '');
  const seen = (dir, name) => fs.existsSync(path.join(dir, name));
  fs.writeFileSync(path.join(root, 'npm'), `#!/bin/sh
set -eu
echo "$* $OFFICE_DIST_DIR $E2E_OUT" >> commands
if [ "$2" = build ]; then phase=build; else phase=e2e; fi
touch "$phase.started"
while [ ! -f "$phase.release" ]; do sleep .05; done
`, { mode: 0o700 });
  fs.writeFileSync(fake, `#!/bin/sh
set -eu
case "$PWD" in "$FAKE_HQ_ROOT"/*) ;; *) exit 1 ;; esac
cat >/dev/null
export PATH="${root}:$PATH"
if [ -f owner ]; then
  hq verify e2e
  touch verified
  while [ ! -f exit.release ]; do sleep .05; done
else
  touch ready
  while [ ! -f retry ]; do sleep .05; done
  hq verify build
fi
hq done 'Đã xác minh'
`, { mode: 0o700 });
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
