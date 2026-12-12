#!/usr/bin/env node
// Smoke HQ độc lập, không cần build văn phòng, CLI thật hay server đang chạy.
// Chạy: node test/hq-smoke.mjs (Node >=20.9, macOS/Linux/Windows native).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createHq } from '../server/hq/api.mjs';
import { createHqFixture, writeFakeAgent } from './fake-agent.mjs';
import { linkDirectory } from './hq-fixture.mjs';

const fixture = createHqFixture();
let hq, base;
const server = http.createServer((req, res) => {
  if (!hq?.handle(req, res, new URL(req.url, base))) res.writeHead(404).end();
});
const hooks = [];
async function api(route, body) {
  const response = await fetch(base + '/hq/api/' + route, {
    ...(body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HQ': '1' }, body: JSON.stringify(body),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const json = await response.json();
  assert.ok(response.ok && json.ok !== false, json.error || `HTTP ${response.status}`);
  return json;
}

try {
  const projects = path.join(fixture.dir, 'projects');
  const repo = path.join(projects, 'dự án smoke');
  const alias = path.join(fixture.dir, 'gốc bí danh');
  const bin = path.join(fixture.dir, 'entry có khoảng trắng');
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(bin);
  linkDirectory(projects, alias);
  // Temp trên Windows có thể đi qua tên 8.3. Giữ bí danh gốc để thử cùng cwd đầy đủ.
  process.env.FAKE_HQ_ROOT = process.platform === 'win32' && fixture.tempPath !== fixture.dir ? fixture.tempPath : alias;
  const fake = writeFakeAgent(bin, { extension: 'cjs' });
  process.env.FAKE_HQ_CHECK_SHIM = '1';

  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  base = `http://127.0.0.1:${port}`;
  hq = createHq({
    dataDir: path.join(fixture.dir, 'state'), port, isLoopback: () => true,
    emitHook: event => hooks.push(event),
  });
  // Cấu hình đủ ba loại trước GET state để không dò tài khoản/CLI thật trên máy.
  await api('settings', { bins: { claude: fake, codex: fake, agy: fake }, requireReview: false, maxConcurrent: 1 });
  const { project } = await api('projects', {
    name: 'HQ smoke', repoPath: repo, workMode: 'direct', allowedKinds: ['codex'],
  });
  assert.equal(project.repoPath, fs.realpathSync(repo));
  assert.equal(project.workMode, 'direct');
  assert.equal(fs.existsSync(path.join(repo, '.git')), false);
  const { ticket } = await api('command', {
    projectId: project.id, to: 'codex', title: 'Tạo smoke.txt', body: 'Kiểm tra Node native và shim HQ.',
  });

  let state, result;
  const deadline = Date.now() + 60_000;
  do {
    state = await api('state');
    result = state.tickets.find(item => item.id === ticket.id);
    if (result.status === 'blocked' || (result.status === 'done' && !hq.engine.live.size &&
      hooks.some(hook => hook.hook_event_name === 'SessionEnd'))) break;
    await sleep(100);
  } while (Date.now() < deadline);

  assert.equal(result.status, 'done', JSON.stringify(result.notes));
  assert.equal(result.result, 'Đã tạo smoke.txt');
  const runs = state.runs.filter(run => run.ticketId === ticket.id);
  assert.equal(runs.length, 1, JSON.stringify(runs));
  assert.equal(runs[0].kind, 'codex');
  assert.equal(runs[0].status, 'ok');
  assert.equal(hq.engine.live.size, 0, 'Tiến trình fake-agent phải thoát');
  assert.equal(fs.readFileSync(path.join(repo, 'smoke.txt'), 'utf8'), `codex ${ticket.id}\n`);
  assert.match(fs.readFileSync(path.join(repo, 'hq-shim.txt'), 'utf8'), /codex/);
  if (process.platform === 'win32') assert.ok(fs.existsSync(path.join(fixture.dir, 'state/hq/bin/hq.cmd')));
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'SessionEnd']) {
    assert.ok(hooks.some(hook => hook.hook_event_name === event), `Thiếu hook ${event}`);
  }
  console.log(`✓ HQ ${process.platform} / Node ${process.versions.node}: cổng tạm → dự án tạm → fake-agent → ${process.platform === 'win32' ? 'hq.cmd' : 'hq'} → done; đủ hook 3D.`);
} catch (error) {
  console.error(`✗ HQ smoke: ${error.stack || error}`);
  for (const run of hq?.store.db.runs || []) {
    const log = path.join(hq.engine.runsDir, `${run.id}.log`);
    if (fs.existsSync(log)) console.error(fs.readFileSync(log, 'utf8').slice(-6000));
  }
  process.exitCode = 1;
} finally {
  try { await hq?.engine.shutdown(); }
  finally { if (server.listening) await new Promise(resolve => server.close(resolve)); }
  await fixture.cleanup();
}
