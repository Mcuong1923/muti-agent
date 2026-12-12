// Kiểm thử end-to-end bộ điều phối với agent giả: commander ra lệnh → trưởng nhóm (claude) chia 2 việc cho
// codex và antigravity → chạy song song trong 2 worktree → trưởng nhóm review → gộp vào hq/integration →
// trưởng nhóm được đánh thức để tổng hợp → commander gộp vào main.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import http from 'node:http';
import { createHq } from '../server/hq/api.mjs';
import * as agentFixtures from './fake-agent.mjs';

const { isolateHqTests, writeFakeAgent, writeFakeTaskChecks } = agentFixtures;
isolateHqTests();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const apiAt = (base) => async (p, body) => {
  const r = await fetch(base + p, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HQ': '1' }, body: JSON.stringify(body) });
  const j = await r.json(); if (j.ok === false) throw new Error(j.error); return j;
};

test('fake-agent chỉ chạy trong fixture với ticket hợp lệ', () => {
  assert.deepEqual(Object.keys(process.env).filter((key) => key.startsWith('HQ_')), []);
  const tmp = fs.realpathSync.native(process.cwd());
  for (const key of ['TMPDIR', 'TEMP', 'TMP', 'FAKE_HQ_ROOT', 'GIT_CEILING_DIRECTORIES']) assert.equal(process.env[key], tmp);
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  const scripts = path.join(repo, 'test');
  fs.mkdirSync(scripts);
  const fake = path.join(scripts, 'fake-agent.mjs');
  fs.copyFileSync(path.join(ROOT, 'test/fake-agent.mjs'), fake);
  const run = (cwd, env, args, entry = [fake]) => execFileSync(process.execPath, [...entry, ...args], {
    cwd, env, input: 'Tạo rac.txt', stdio: ['pipe', 'pipe', 'pipe'],
  });
  const fakeEnv = { ...process.env, HQ_AGENT: 'fixture', HQ_TICKET: 'T-25' };
  run(repo, fakeEnv, []); // Tự phát hiện bởi node --test
  run(repo, fakeEnv, ['models', '--fixture-agent']);
  run(repo, fakeEnv, ['--fixture-agent'], [
    '--import', pathToFileURL(fake).href, '--eval', '', '--', 'entry-khong-ton-tai',
  ]);
  assert.throws(() => run(repo, fakeEnv, ['--fixture-agent']), /cwd trong fixture/);
  assert.throws(() => run(scripts, process.env, ['--fixture-agent']), /ticket giả hợp lệ/);
  // Junction thư mục trên Windows không cần Developer Mode hay quyền tạo symlink tệp.
  const alias = path.join(tmp, 'fake-agent-link');
  fs.symlinkSync(scripts, alias, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => run(repo, fakeEnv, ['--fixture-agent'], [
    '--preserve-symlinks-main', path.join(alias, 'fake-agent.mjs'),
  ]), /cwd trong fixture/);
  assert.deepEqual(fs.readdirSync(repo), ['test']);
  assert.deepEqual(fs.readdirSync(scripts), ['fake-agent.mjs']);
});

test('luồng trưởng nhóm → 2 dev song song → review → gộp', { timeout: 120_000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-test-'));
  const data = path.join(tmp, 'data'), repo = path.join(tmp, 'repo');
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, 'README.md'), '# thử\n');
  fs.mkdirSync(path.join(repo, 'scripts'));
  fs.writeFileSync(path.join(repo, 'scripts', 'module-map.mjs'), `
    if (process.argv[2] !== '--check') throw new Error('Thiếu --check');
  `);
  fs.mkdirSync(path.join(repo, 'test'));
  fs.writeFileSync(path.join(repo, 'test', 'hq-example.test.mjs'), String.raw`
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import { test } from 'node:test';
    test('agent giả ghi đầu ra trong worktree', () => {
      const files = ['a.txt', 'b.txt'].filter(file => fs.existsSync(file));
      assert.ok(files.length);
      for (const file of files) assert.match(fs.readFileSync(file, 'utf8'), /^\w+ T-\d+\s*$/m);
    });
  `);
  writeFakeTaskChecks?.(repo);
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
  g('init', '-b', 'main'); g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'init');
  // agent giả cho cả 3 loại CLI
  const fake = writeFakeAgent(tmp, { delay: 150 });

  const srv = http.createServer((req, res) => hq.handle(req, res, new URL(req.url, base)));
  await new Promise((resolve, reject) => srv.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;
  const base = `http://127.0.0.1:${port}`;
  const hq = createHq({ dataDir: data, port, isLoopback: () => true });
  const api = apiAt(base);
  try {
    await api('/hq/api/settings', { bins: { claude: fake, codex: fake, agy: fake }, maxConcurrent: 3 });
    const st0 = await api('/hq/api/state');
    assert.deepEqual(st0.agents.map((a) => a.id).sort(), ['antigravity', 'codex', 'opus-dev', 'sol-lead', 'truong-nhom']);
    assert.equal(st0.agents.find((a) => a.id === 'truong-nhom').role, 'cto');
    const { project } = await api('/hq/api/projects', { name: 'Thử', repoPath: repo });
    assert.equal(project.baseBranch, 'main');

    // agent dev không được giao việc cho người khác
    const { ticket } = await api('/hq/api/command', { projectId: project.id, title: 'LỆNH TỔNG', body: 'làm 2 file' });
    assert.equal(ticket.assignee, 'truong-nhom');

    let st;
    for (let i = 0; i < 160; i++) {
      st = await api('/hq/api/state');
      const root = st.tickets.find((t) => t.id === ticket.id);
      if (root.status === 'done' || root.status === 'blocked') break;
      await sleep(500);
    }
    const root = st.tickets.find((t) => t.id === ticket.id);
    const dump = () => JSON.stringify(st.tickets.map((t) => ({ id: t.id, s: t.status, n: t.notes.map((n) => n.text) })), null, 1);
    assert.equal(root.status, 'done', dump());
    assert.match(root.result, /Tổng hợp/);
    assert.match(root.plan?.text || '', /Duyệt từng thay đổi/);
    const kids = st.tickets.filter((t) => t.parentId === ticket.id);
    assert.equal(kids.length, 2);
    for (const k of kids) { assert.equal(k.status, 'done', dump()); assert.ok(k.merged); assert.ok(k.notes.some((n) => n.kind === 'approve'), 'phải được duyệt'); }
    assert.deepEqual(kids.map((k) => k.assignee).sort(), ['antigravity', 'codex']);
    // 2 việc con chạy song song (khoảng thời gian chạy chồng lên nhau)
    const kr = st.runs.filter((r) => kids.some((k) => k.id === r.ticketId) && r.mode === 'work');
    assert.ok(kr[0].startedAt < kr[1].endedAt && kr[1].startedAt < kr[0].endedAt, 'hai việc con phải chạy song song');
    // nhánh tích hợp có cả 2 file, main chưa có
    const files = g('ls-tree', '--name-only', 'hq/integration').split('\n');
    assert.ok(files.includes('a.txt') && files.includes('b.txt'), files.join(','));
    assert.ok(!fs.existsSync(path.join(repo, 'a.txt')));
    // tin nhắn tới commander + bộ nhớ chung
    assert.ok(st.messages.some((m) => m.to === 'commander' && /Đã chia/.test(m.body)));
    assert.ok(st.projects[0].memory.some((m) => m.by === 'truong-nhom'));
    // commander gộp vào main (main đang checkout và sạch)
    await api('/hq/api/projects/merge-base', { id: project.id });
    assert.ok(fs.existsSync(path.join(repo, 'a.txt')) && fs.existsSync(path.join(repo, 'b.txt')));
    // worktree đã dọn
    assert.equal(g('worktree', 'list').split('\n').length, 1);

    // quyền: codex (dev) không được giao việc cho antigravity
    hq.store.db.settings.autoRun = false;
    const t2 = (await api('/hq/api/command', { projectId: project.id, to: 'codex', title: 'Thử quyền', body: 'x' })).ticket;
    assert.ok(t2.id);
  } finally {
    try { await hq.engine.shutdown(); }
    finally { await new Promise(resolve => srv.close(resolve)); }
  }
});

test('quyền giao việc', async () => {
  const { canAssign } = await import('../server/hq/roles.mjs');
  const lead = { id: 'l', role: 'lead', perms: { createTicket: true, assign: ['*'] } };
  const dev = { id: 'd', role: 'dev', perms: { createTicket: true, assign: ['self'] } };
  const dev2 = { id: 'd2', role: 'dev', reportsTo: 'm', perms: {} };
  const mgr = { id: 'm', role: 'dev', perms: { createTicket: true, assign: ['reports', 'role:reviewer'] } };
  const rv = { id: 'r', role: 'reviewer', perms: {} };
  assert.ok(canAssign(lead, dev));
  assert.ok(canAssign(dev, dev));
  assert.ok(!canAssign(dev, lead));
  assert.ok(canAssign(mgr, dev2));
  assert.ok(canAssign(mgr, rv));
  assert.ok(!canAssign(mgr, dev));
});

test('B3 rút hộp thư và ticket, tra đủ theo ID đúng dự án và người nhận', async t => {
  const { engine, store } = createHq({ dataDir: path.resolve('data'), port: 0, isLoopback: () => true });
  store.db.settings.autoRun = false;
  const project = { id: 'local', memory: [] };
  store.db.projects.push(project);
  const agent = store.agent('codex');
  const ticket = { id: 'T-99', assignee: agent.id, projectId: project.id, notes: [], body: 'a'.repeat(500) + 'CUỐI' };
  store.db.tickets.push(ticket);
  engine.live.set('fixture', { run: { pass: 'fixture' }, agent, ticket, mode: 'work' });
  t.after(() => engine.shutdown());
  const op = (name, args) => engine.agentOp('fixture', name, args);
  const msg = { projectId: project.id, from: 'commander', to: agent.id, body: ticket.body };
  for (let i = 1; i <= 7; i++) store.db.messages.push({ ...msg, id: 'M-' + i });
  store.db.messages.push({ ...msg, id: 'M-8', projectId: 'other' }, { ...msg, id: 'M-9', to: 'other' });
  const first = await op('inbox');
  assert.match(first, /M-6/);
  assert.doesNotMatch(first, /M-7|CUỐI/);
  assert.match(await op('inbox'), /M-7/);
  assert.match(await op('inbox', { id: 'M-1' }), /CUỐI/);
  for (const id of ['M-8', 'M-9']) await assert.rejects(op('inbox', { id }), /Không có tin/);
  assert.doesNotMatch(await op('task-show', { id: ticket.id }), /CUỐI/);
  assert.match(await op('task-show', { id: ticket.id, full: true }), /CUỐI/);
});
