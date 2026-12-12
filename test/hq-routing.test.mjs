import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createHq } from '../server/hq/api.mjs';
import { projectRoster } from '../server/hq/organization.mjs';
import { buildPrompt } from '../server/hq/prompt.mjs';
import { isolateHqTests } from './fake-agent.mjs';

isolateHqTests();

function fixture(t) {
  const dir = fs.mkdtempSync(path.resolve('routing-'));
  const { store, engine } = createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  store.db.settings.autoRun = false;
  const team = store.db.teams[0];
  const project = { id: 'p', name: 'Fixture', repoPath: dir, workMode: 'direct', teamId: team.id };
  store.db.projects.push(project);
  const roster = projectRoster(store.db, project);
  const create = (role, parentId) => engine.createTicket({ projectId: project.id, title: role, assignee: roster.find(a => a.role === role).id, parentId });
  function session(ticket) {
    const agent = roster.find(a => a.id === ticket.assignee);
    engine.live.set(ticket.id, { run: { pass: ticket.id }, agent, ticket, mode: 'work' });
    return (op, args) => engine.agentOp(ticket.id, op, args);
  }
  t.after(() => { engine.live.clear(); store.flush(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { store, engine, create, session, project, roster };
}

test('Lead kế thừa kế hoạch rồi giao việc, Dev xem kế hoạch gốc và delta, checkpoint lưu theo ticket', async t => {
  const { store, create, session, roster, project } = fixture(t);
  const root = create('cto'), lead = create('lead', root.id);
  await session(root)('plan-save', { text: 'Mục tiêu chung' });
  const op = session(lead), dev = roster.find(a => a.role === 'dev');
  await assert.rejects(op('msg-send', { to: dev.id, body: 'Sửa api', act: 'request' }), /--scope/);
  await op('msg-send', { to: dev.id, body: 'Sửa api', act: 'request', scope: ['api.js'] });
  const child = store.db.tickets.at(-1);
  assert.equal(child.parentId, lead.id);
  assert.deepEqual(child.scope, ['api.js']);
  const work = session(child);
  await op('plan-save', { text: 'Kiểm riêng API' });
  assert.match(await work('plan-show'), /Mục tiêu chung[\s\S]+Kiểm riêng API/);
  await work('checkpoint', { text: 'Đã sửa api.js, còn smoke' });
  const prompt = buildPrompt({ store, project, agent: dev, ticket: child, mode: 'work', cwd: project.repoPath });
  for (const text of ['Mục tiêu chung', 'Kiểm riêng API', child.checkpoint]) assert.ok(prompt.includes(text));
  await assert.rejects(work('msg-send', { to: lead.assignee, body: 'Sửa api', act: 'request', scope: ['api.js'] }), /không được giao/);
});

test('Chỉ chuyển báo cáo tự động khi đủ nghiệm thu và được yêu cầu', async t => {
  const { engine, create, store } = fixture(t);
  for (const [aggregate, evidence, expected] of [[true, true, 'done'], [false, true, 'todo'], [true, false, 'todo']]) {
    const root = create('cto'), lead = create('lead', root.id);
    root.status = 'waiting';
    root.aggregate = aggregate;
    lead.status = 'review';
    lead.result = 'Đã nghiệm thu';
    if (evidence) lead.evidence = { path: 'qa/report.txt', sha256: 'a'.repeat(64) };
    await engine.commanderAction(lead.id, 'approve');
    assert.equal(root.status, expected);
    assert.equal(root.childResults[0].evidence?.path, lead.evidence?.path);
    if (expected === 'done') {
      assert.equal(root.wakes, 0);
      assert.match(root.result, /Đã nghiệm thu/);
      assert.deepEqual(store.db.messages.slice(-2).map(m => m.to), [root.assignee, 'commander']);
    } else assert.equal(root.wakes, 1);
  }
});

test('CLI giả hoàn tất làn direct qua Dev, Lead nghiệm thu một lần, CTO nhận tổng hợp', async t => {
  const { store, engine, create, project } = fixture(t);
  const root = create('cto'), lead = create('lead', root.id), dev = create('dev', lead.id);
  const evidence = { files: ['api.js'], hooks: [], impact: 'API', path: 'qa.txt', sha256: 'a'.repeat(64) };
  const fake = path.join(project.repoPath, 'codex.cjs');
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
  const release = \`\${process.env.HQ_RUN || ''}.release\`;
  const timer = setInterval(() => {
    if (!fs.existsSync(release)) return;
    clearInterval(timer);
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Hoàn tất' } }));
  }, 20);
});
`, { mode: 0o755 });
  for (const ticket of [root, lead, dev]) store.agent(ticket.assignee).kind = 'codex';
  Object.assign(store.db.settings, { autoRun: true, bins: { codex: fake, agy: fake, claude: fake }, maxConcurrent: 1 });
  async function until(check) {
    for (let i = 0; i < 400; i++) {
      const value = check();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail('Hết thời gian chờ agent giả');
  }
  try {
    engine.kick();
    for (const [ticket, decision] of [[root, { aggregate: true }], [lead, {}], [dev, { evidence }], [lead, { acceptChildren: true, evidence }]]) {
      const live = await until(() => [...engine.live.values()].find(l => l.ticket === ticket));
      if (ticket === root || ticket === dev) await assert.rejects(engine.agentOp(live.run.pass, 'done', { acceptChildren: true, evidence }), /Nghiệm thu/);
      await engine.agentOp(live.run.pass, 'done', { text: 'Hoàn tất ' + ticket.id, ...decision });
      fs.writeFileSync(path.join(project.repoPath, live.run.id + '.release'), '');
      await until(() => !engine.live.has(live.run.id));
    }
    await until(() => root.status === 'done');
    assert.equal(lead.acceptedChildren, true);
    assert.equal(root.wakes, 0);
    assert.deepEqual(store.db.runs.map(r => r.ticketId), [root.id, lead.id, dev.id, lead.id]);
    assert.equal(store.db.messages.at(-1).to, 'commander');
  } finally {
    store.db.settings.autoRun = false;
    for (const id of engine.live.keys()) engine.stopRun(id);
    await until(() => engine.live.size === 0);
  }
});
