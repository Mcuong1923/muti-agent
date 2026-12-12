import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createEngine } from '../server/hq/engine.mjs';
import { createStore } from '../server/hq/store.mjs';
import { buildCommand } from '../server/hq/adapters.mjs';
import { isolateHqTests } from './fake-agent.mjs';

isolateHqTests();
const id = '00000000-0000-4000-8000-000000000057';
for (const [kind, flag] of [['codex', 'resume'], ['agy', '--conversation'], ['claude', '--resume']]) {
  test(kind + ' dùng chính xác mã phiên, giữ model, effort và quyền', () => {
    const agent = { kind, model: 'fixture', role: 'dev' };
    const options = { cwd: '.', sessionId: 'new', prompt: 'Sửa sau review', readOnly: true };
    const regular = buildCommand(agent, options);
    const resumed = buildCommand(agent, { ...options, resumeId: id });
    const expected = [...regular.args];
    if (kind === 'claude') expected.splice(expected.indexOf('--session-id'), 2, flag, id);
    else expected.splice(-1, 0, flag, id);
    assert.deepEqual(resumed, { ...regular, args: expected });
    assert.ok(expected.some(a => a.includes('high')));
    for (const invalid of ['', '--last', 'fake', null]) {
      assert.throws(() => buildCommand(agent, { ...options, resumeId: invalid }), /Mã phiên/);
    }
  });
}

async function waitForReview(ticket, runs, count) {
  for (let i = 0; i < 300; i++) {
    if (runs.length === count && ticket.status === 'review' && !ticket.lock) return;
    await delay(20);
  }
  assert.fail(JSON.stringify(ticket.notes));
}

for (const [label, change, reason] of [
  ['reviewer trả lại', () => {}, null],
  ['giữ ngữ cảnh', () => {}, null],
  ['đổi quyền', ({ agent }) => { agent.perms.createTicket = !agent.perms.createTicket; }, /quyền/],
  ['đổi phạm vi', ({ ticket }) => { ticket.scope = ['src']; }, /ngữ cảnh/],
  ['thiếu UUID', ({ first }) => { delete first.cliSession; }, /mã phiên/],
  ['lượt cũ', ({ first }) => { delete first.resumeContext; }, /ngữ cảnh/],
  ['khác ticket', ({ first }) => { first.ticketId = 'T-999'; }, /ticket/],
  ['khác agent', ({ first }) => { first.agentId = 'other'; }, /agent/],
  ['khác CLI', ({ first }) => { first.kind = 'agy'; }, /CLI/],
  ['retry thông thường', () => {}, null],
]) {
  test('Lượt sửa qua engine: ' + label, async t => {
    const dir = fs.mkdtempSync(path.resolve('resume-'));
    const bin = path.join(dir, 'codex-fixture.cjs');
    fs.writeFileSync(bin, `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
if (process.argv[2] === 'models') process.exit(0);
const cwd = fs.realpathSync('.');
const root = process.env.FAKE_HQ_ROOT;
const rel = root && path.relative(fs.realpathSync(root), cwd);
if (!rel || rel.split(path.sep)[0] === '..' || path.isAbsolute(rel) || !/^T-\\d+$/.test(process.env.HQ_TICKET || '')) {
  process.exit(1);
}
fs.writeFileSync('argv', process.argv.slice(2).join('\\n') + '\\n');
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  fs.writeFileSync('prompt', Buffer.concat(chunks));
  if (process.env.HQ_AGENT === 'truong-nhom') {
    const timer = setInterval(() => {
      if (!fs.existsSync('reviewer-done')) return;
      clearInterval(timer);
    }, 50);
    return;
  }
  console.log(JSON.stringify({ type: 'thread.started', thread_id: ${JSON.stringify(id)} }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Đã sửa' } }));
});
`, { mode: 0o755 });
    const store = createStore(dir);
    const byReviewer = label === 'reviewer trả lại';
    const gitOps = {
      isRepo: () => true, ensureIntegration() {}, gitDirOf: () => '',
      ensureWorktree(_, cwd) { fs.mkdirSync(cwd, { recursive: true }); return { reused: false }; },
      commitAll() {}, changedFiles: () => ['file'],
      aheadCount() { store.db.settings.autoRun = false; return 1; },
    };
    const engine = createEngine({ store, dataDir: dir, port: 0, gitOps });
    Object.assign(store.db.settings, { autoRun: false, bins: { codex: bin, agy: bin, claude: bin } });
    t.after(() => { store.db.settings.autoRun = false; store.flush(); });
    store.db.projects.push({ id: 'p', name: 'Dự án', repoPath: dir, workMode: 'git' });
    for (const agent of store.db.agents) agent.perms.review = false;
    if (byReviewer) store.agent('truong-nhom').perms.review = true;
    const agent = store.agent('codex');
    const ticket = engine.createTicket({ projectId: 'p', assignee: agent.id, title: 'Thử phiên' });
    store.db.settings.autoRun = true;
    engine.kick();
    const runs = store.db.runs;
    await waitForReview(ticket, runs, 1);
    const [first] = runs;
    change({ agent, ticket, first });
    const retry = label === 'retry thông thường';
    store.db.settings.autoRun = true;
    if (byReviewer) {
      assert.equal(ticket.reviewer, 'truong-nhom');
      engine.kick();
      for (let i = 0; i < 200 && !engine.live.has(ticket.lock); i++) await delay(10);
      const review = store.run(ticket.lock);
      assert.equal(review.mode, 'review');
      await engine.agentOp(review.pass, 'review', { verdict: 'reject', text: 'Sửa điều kiện biên' });
      fs.writeFileSync(path.join(ticket.worktree, 'reviewer-done'), '');
    } else {
      await engine.commanderAction(ticket.id, retry ? 'retry' : 'reject', { note: 'Sửa điều kiện biên' });
    }
    await waitForReview(ticket, runs, byReviewer ? 3 : 2);
    const argv = fs.readFileSync(path.join(ticket.worktree, 'argv'), 'utf8').trim().split('\n');
    const resumed = !reason && !retry;
    assert.equal(argv.includes('resume'), resumed);
    assert.equal(argv.includes(id), resumed);
    assert.equal(runs.at(-1).resumedFrom, resumed ? first.id : undefined);
    assert.notEqual(first.pass, runs.at(-1).pass);
    assert.equal(runs.at(-1).effort, 'high');
    assert.match(fs.readFileSync(path.join(ticket.worktree, 'prompt'), 'utf8'), /Sửa điều kiện biên/);
    if (reason) assert.ok(ticket.notes.some(n => /Mở phiên mới/.test(n.text) && reason.test(n.text)));
  });
}
