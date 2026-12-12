import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createParser, runUsage } from '../server/hq/adapters.mjs';
import { createHq } from '../server/hq/api.mjs';
import { isolateHqTests } from './fake-agent.mjs';

isolateHqTests();

const parse = (cli, frame) => createParser(cli)(JSON.stringify(frame));
const counts = (cli, frame) => parse(cli, frame).find(e => e.t === 'usage')?.usage;

test('Codex tính cache đọc trong I và giữ chi tiết reasoning trong raw', () => {
  const raw = { input_tokens: 120, cached_input_tokens: 95, output_tokens: 16, reasoning_output_tokens: 7 };
  assert.deepEqual(counts('codex', { type: 'turn.completed', usage: raw }),
    { raw, status: 'complete', I: 120, C: 95, W: 0, U: 25, O: 16 });
});

test('Claude chỉ lấy result dù có assistant, iterations hoặc bị từ chối công cụ', () => {
  const raw = { input_tokens: 3, cache_creation_input_tokens: 7, cache_read_input_tokens: 12, output_tokens: 8,
    iterations: [{ input_tokens: 100 }], cache_creation: { ephemeral_1h_input_tokens: 7 } };
  assert.equal(counts('claude', { type: 'assistant', message: { usage: raw } }), undefined);
  const events = parse('claude', { type: 'result', usage: raw, permission_denials: [{}] });
  assert.deepEqual(events.find(e => e.t === 'usage').usage, { raw, status: 'complete', I: 22, C: 12, W: 7, U: 3, O: 8 });
  assert.ok(events.find(e => e.denied));
});

test('agy cộng cache vào input mới và bỏ qua usage từng step', () => {
  const raw = { input_tokens: 30, cache_read_tokens: 50, output_tokens: 8, thinking_tokens: 3, total_tokens: 38 };
  assert.equal(counts('agy', { event: 'step_update', step_update: { usage: raw } }), undefined);
  assert.deepEqual(counts('agy', { event: 'result', result: { usage: raw } }),
    { raw, status: 'complete', I: 80, C: 50, W: 0, U: 30, O: 8 });
});

test('Phân biệt thiếu, một phần, số đếm không hợp lệ và số 0 được báo thật', () => {
  for (const raw of [null, {}]) {
    assert.deepEqual(runUsage('codex', raw), { raw, status: 'missing', I: null, C: null, W: null, U: null, O: null });
  }
  const partial = { input_tokens: 0, output_tokens: '0' };
  assert.deepEqual(runUsage('agy', partial), { raw: partial, status: 'partial', I: null, C: null, W: 0, U: 0, O: null });
  const invalid = runUsage('codex', { input_tokens: 2, cached_input_tokens: 3, output_tokens: 1 });
  assert.equal(invalid.status, 'partial');
  assert.equal(invalid.U, null);
  const zero = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  assert.deepEqual(runUsage('claude', zero), { raw: zero, status: 'complete', I: 0, C: 0, W: 0, U: 0, O: 0 });
});

test('Engine lưu frame cuối, nhãn lượt và đúng một cảnh báo trên ticket', async () => {
  const dir = process.cwd();
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const fake = path.join(dir, 'codex-fixture.cjs');
  const raw = { input_tokens: 100000, cached_input_tokens: 2000, output_tokens: 17 };
  const terminal = JSON.stringify({ type: 'turn.completed', usage: raw });
  fs.writeFileSync(fake, `#!/usr/bin/env node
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
process.stdin.resume();
process.stdin.on('end', () => {
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 150000 } }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Xong' } }));
  process.stdout.write(${JSON.stringify(terminal)});
});
`, { mode: 0o755 });
  const { store, engine } = createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  Object.assign(store.db.settings, { autoRun: false, bins: { codex: fake, agy: fake, claude: fake } });
  store.db.projects.push({ id: 'p', name: 'Fixture', repoPath: repo, workMode: 'direct' });
  const agent = store.agent('codex');
  agent.model = 'fixture-model';
  const ticket = engine.createTicket({ projectId: 'p', title: 'Nhắn tin', kind: 'msg', assignee: agent.id });
  try {
    store.db.settings.autoRun = true;
    engine.kick();
    for (let i = 0; i < 200 && (ticket.status !== 'done' || ticket.lock); i++) await delay(25);
    assert.equal(ticket.status, 'done');
    store.flush();
    const [run] = JSON.parse(fs.readFileSync(path.join(dir, 'hq', 'db.json'))).runs;
    assert.deepEqual([run.kind, run.model, run.role, run.intent], ['codex', agent.model, agent.role, 'message']);
    assert.deepEqual(run.usage, { raw, status: 'complete', I: 100000, C: 2000, W: 0, U: 98000, O: 17 });
    assert.equal(ticket.notes.filter(n => n.kind === 'warning' && n.text.includes(run.id)).length, 1);
  } finally {
    store.db.settings.autoRun = false;
    for (const id of engine.live.keys()) engine.stopRun(id);
    store.flush();
  }
});
