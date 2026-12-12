import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createEngine } from '../server/hq/engine.mjs';
import { createStore } from '../server/hq/store.mjs';
import { createHq } from '../server/hq/api.mjs';
import { buildCommand } from '../server/hq/adapters.mjs';
import { isolateHqTests } from './fake-agent.mjs';

isolateHqTests();

async function until(predicate) {
  for (let n = 0; n < 300; n++) {
    if (predicate()) return;
    await delay(20);
  }
  assert.fail('Quá hạn chờ trạng thái ticket');
}

function fixture(t, script, { direct = true, gitOps } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-'));
  const cwd = path.join(root, 'projects', 'sub');
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(cwd, { recursive: true });
  const bin = path.join(root, 'agent');
  fs.writeFileSync(bin, '#!/bin/sh\n' + script, { mode: 0o700 });
  const store = createStore(dataDir);
  const engine = createEngine({ store, dataDir, port: 0, gitOps });
  const project = { id: 'sub', name: 'Dự án con', repoPath: cwd, workMode: direct ? 'direct' : 'git' };
  store.db.projects.push(project);
  Object.assign(store.db.settings, { autoRun: false, bins: { agy: bin, codex: bin, claude: bin } });
  t.after(() => { store.db.settings.autoRun = false; store.flush(); });
  const add = (assignee = 'codex') => engine.createTicket({ projectId: project.id, assignee, title: 'Kiểm tra' });
  const start = () => { store.db.settings.autoRun = true; engine.kick(); };
  return { engine, store, cwd, add, start };
}

for (const [label, line, reason] of [
  ['stdout rỗng', '', /không có báo cáo/],
  ['kết quả trắng', '{"event":"result","result":{"status":"SUCCESS","response":"  "}}', /không có báo cáo/],
  ['denied_actions dù có phản hồi', '{"event":"result","result":{"status":"SUCCESS","response":"Xong","denied_actions":[{"display_name":"Bash"}]}}', /từ chối.*Bash/],
]) {
  test(label, async (t) => {
    const f = fixture(t, `printf '%s' '${line}'`);
    const ticket = f.add('antigravity');
    f.start();
    await until(() => ticket.status === 'blocked' && !ticket.lock);
    assert.equal(f.store.db.runs[0].status, 'error');
    assert.match(f.store.db.runs[0].summary, reason);
    assert.equal(ticket.merged, false);
  });
}

for (const direct of [true, false]) {
  test(`reader agy bị chặn trước spawn (direct=${direct})`, async (t) => {
    const f = fixture(t, 'touch should-not-run', { direct });
    f.store.agent('antigravity').role = 'security';
    const ticket = f.add('antigravity');
    f.start();
    await until(() => ticket.status === 'blocked');
    assert.match(ticket.notes.at(-1).text, /chưa xác minh/);
    assert.equal(f.store.db.runs.length, 0);
    assert.deepEqual(fs.readdirSync(f.cwd), []);
  });
}

function mockGit(commitAll) {
  return {
    isRepo: () => true, ensureIntegration() {}, gitDirOf: () => '',
    ensureWorktree(repo, dir) { fs.mkdirSync(dir, { recursive: true }); return { reused: false }; },
    commitAll, changedFiles: () => ['a.js'], aheadCount: () => 1,
  };
}
for (const fail of [true, false]) {
  test(fail ? 'commit lỗi chặn bàn giao' : 'review thiếu người báo CEO', async (t) => {
    const report = '{"type":"item.completed","item":{"type":"agent_message","text":"Đã sửa"}}';
    const commit = t.mock.fn(() => { if (fail) throw new Error('fixture commit'); });
    const f = fixture(t, `cat >/dev/null\nprintf '%s' '${report}'`, { direct: false, gitOps: mockGit(commit) });
    for (const agent of f.store.db.agents) agent.perms.review = false;
    const ticket = f.add();
    f.start();
    await until(() => ticket.status === (fail ? 'blocked' : 'review') && !ticket.lock);
    assert.equal(commit.mock.callCount(), 1);
    assert.equal(ticket.merged, false);
    assert.equal(f.store.db.runs[0].status, fail ? 'error' : 'ok');
    assert.ok(f.store.db.messages.some((m) => m.to === 'commander' && m.ticketId === ticket.id && (fail ? /fixture commit/ : /Thiếu người review/).test(m.body)));
  });
}

test('broadcast đến cả người bận lẫn người nhận ticket đánh thức', async (t) => {
  const f = fixture(t, 'exit 1');
  const ticket = f.add();
  const agent = f.store.agent('codex');
  f.engine.live.set('fixture', { agent, ticket, mode: 'work', run: { pass: 'fixture' } });
  const m = f.engine.sendMessage({ from: 'commander', to: 'broadcast', body: 'Lịch họp', projectId: 'sub' });
  assert.ok(m.readBy.includes('antigravity'));
  assert.ok(f.store.db.tickets.some((k) => k.assignee === 'antigravity' && k.body.includes('Lịch họp')));
  assert.match(await f.engine.agentOp('fixture', 'inbox'), /Lịch họp/);
  assert.doesNotMatch(await f.engine.agentOp('fixture', 'inbox'), /Lịch họp/);
});

test('Codex dự án con gọi HQ từ cwd và bàn giao bằng stdout hoặc hq done', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-reader-'));
  const cwd = path.join(dir, 'parent', 'sub');
  fs.mkdirSync(cwd, { recursive: true });
  fs.writeFileSync(path.join(cwd, 'source.txt'), 'báo cáo fixture');
  const bin = path.join(dir, 'codex');
  fs.writeFileSync(bin, `#!/bin/sh
set -eu
cat >/dev/null
case "$HQ_AGENT" in
  codex)
    case " $* " in *" -s read-only "*) ;; *) exit 1 ;; esac
    if hq plan save 'kế hoạch trái quyền'; then exit 2; fi
    printf '{"type":"item.completed","item":{"type":"agent_message","text":"%s"}}' "$(cat source.txt)"
    ;;
  *)
    case " $* " in *" -s read-only "*) ;; *) exit 1 ;; esac
    hq plan save 'kế hoạch dự án con'
    hq done 'bàn giao qua HQ'
    ;;
esac
`, { mode: 0o700 });
  const srv = http.createServer((req, res) => hq.handle(req, res, new URL(req.url, 'http://localhost')));
  await new Promise((resolve, reject) => srv.once('error', reject).listen(0, '127.0.0.1', resolve));
  const hq = createHq({ dataDir: path.join(dir, 'data'), port: srv.address().port, isLoopback: () => true });
  const { engine, store } = hq;
  t.after(async () => { store.db.settings.autoRun = false; store.flush(); await new Promise((resolve) => srv.close(resolve)); });
  Object.assign(store.db.settings, { bins: { codex: bin }, autoRun: false });
  store.db.projects.push({ id: 'sub', name: 'Con', repoPath: cwd, workMode: 'direct' });
  store.agent('codex').role = 'security';
  store.db.agents.push({
    ...store.agent('codex'), id: 'planner', role: 'security',
    perms: { ...store.agent('codex').perms, plan: true },
  });
  const add = (assignee) => engine.createTicket({ assignee, projectId: 'sub', title: 'Kiểm tra' });
  const reader = add('codex'), planner = add('planner');
  store.db.settings.autoRun = true;
  engine.kick();
  await until(() => reader.status === 'done' && planner.status === 'done');
  assert.equal(reader.result, 'báo cáo fixture');
  assert.ok(!reader.plan);
  assert.equal(planner.plan.text, 'kế hoạch dự án con');
  assert.equal(planner.result, 'bàn giao qua HQ');
  assert.deepEqual(fs.readdirSync(path.dirname(cwd)), ['sub']);
  assert.deepEqual(fs.readdirSync(cwd), ['source.txt']);
  const { args } = buildCommand({ kind: 'codex', autonomy: 'full', role: 'dev' }, { cwd, prompt: '' });
  assert.ok(args.includes('workspace-write'));
  assert.ok(!args.includes('--add-dir') && !args.includes('--dangerously-bypass-approvals-and-sandbox'));
});

test('ticket review cũ thiếu người chỉ báo CEO một lần sau khi nạp lại', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-'));
  const store = createStore(dataDir);
  store.db.settings.autoRun = false;
  store.db.projects.push({ id: 'p' });
  store.db.tickets.push({ id: 'T-9', title: 'Đang chờ duyệt', status: 'review', reviewer: '', projectId: 'p' });
  store.flush();
  for (let i = 0; i < 2; i++) {
    const loaded = createStore(dataDir);
    createEngine({ store: loaded, dataDir, port: 0 });
    assert.equal(loaded.db.messages.filter((m) => m.to === 'commander' && m.ticketId === 'T-9').length, 1);
    loaded.flush();
  }
});
