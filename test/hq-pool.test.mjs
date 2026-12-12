import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createEngine } from '../server/hq/engine.mjs';
import { STEAL_AFTER_MS } from '../server/hq/pool.mjs';
import { defaultPerms } from '../server/hq/roles.mjs';
import { createStore } from '../server/hq/store.mjs';
import { isolateHqFixtures, waitForFixture, writeAgent } from './hq-fixture.mjs';

isolateHqFixtures();

function fixture(t) {
  const dir = fs.mkdtempSync(path.resolve('pool-'));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const store = createStore(path.join(dir, 'store'));
  let clock = Date.now();
  const engine = createEngine({ store, dataDir: dir, port: 0, now: () => clock });
  const fake = writeAgent(dir, 'agent', `
    await readPrompt();
    if (fs.existsSync(ticket + '.429') && process.env.HQ_AGENT === 'codex') {
      console.error('HTTP 429 Too Many Requests');
      process.exitCode = 1;
      return;
    }
    await waitForFile(ticket + '.release');
    if (process.argv.includes('--input-format')) {
      emit({ event: 'step_update', step_update: { step_index: 1, step_type: 'agent_response', text_delta: 'Đã xong', state: 'DONE' } });
      emit({ event: 'result', result: {} });
    } else {
      emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Đã xong' } });
    }
  `);
  const addAgent = (id, kind, role, extra = {}) => {
    const a = { id, name: id, kind, role, perms: defaultPerms(role), ...extra };
    store.db.agents.push(a);
    return a;
  };
  const repoName = 'pool';
  store.db.projects.push({ id: repoName, repoPath: repo, workMode: 'direct', allowedKinds: ['codex', 'agy'] });
  Object.assign(store.db.settings, { bins: { codex: fake, agy: fake, claude: fake }, maxConcurrent: 2, autoRun: false });
  const create = a => engine.createTicket({ projectId: repoName, title: 'Việc thử', ...a });
  const release = ticket => fs.writeFileSync(path.join(repo, `${ticket.id}.release`), '');
  const go = () => { store.db.settings.autoRun = true; engine.kick(); };
  const live = ticket => waitForFixture(() => [...engine.live.values()].find(l => l.ticket === ticket), `Chờ lượt của ${ticket.id}`);
  t.after(() => engine.shutdown());
  return { store, engine, repo, addAgent, create, release, go, live, moveClock: ms => { clock += ms; engine.kick(); } };
}

test('pool chọn ghế rảnh đúng kỹ năng, theo quyền và loại CLI của dự án', async t => {
  const { store, engine, addAgent, create, release, live, go } = fixture(t);
  addAgent('frontend', 'codex', 'frontend');
  addAgent('ui-agy', 'agy', 'frontend');
  addAgent('ui-claude', 'claude', 'frontend');
  addAgent('ui-off', 'codex', 'frontend', { enabled: false });
  addAgent('qa', 'agy', 'tester');
  addAgent('ops', 'agy', 'devops');
  const busy = create({ assignee: 'frontend', scope: ['a.js'] });
  const lead = create({ assignee: 'codex', scope: ['plan.md'] });
  go();
  await live(busy);
  const turn = await live(lead);
  const dev = store.agent('codex');
  await assert.rejects(engine.agentOp(turn.run.pass, 'task-create', { title: 'Cần DevOps', skill: 'ci' }), /không có người/i);
  turn.agent.perms = dev.perms = { ...dev.perms, assign: ['*'] };
  await engine.agentOp(turn.run.pass, 'task-create', { title: 'Cần UI', skill: 'ui', scope: ['b.js'] });
  const child = store.db.tickets.at(-1);
  assert.equal(child.assignee, 'ui-agy');
  assert.equal(child.skill, 'ui');
  for (const ticket of [busy, lead, child]) release(ticket);
  await waitForFixture(() => lead.status === 'done');
});

test('pool chuyển todo đã chờ đủ 5 phút khi người nhận ban đầu còn bận', async t => {
  const { store, addAgent, create, release, live, go, moveClock } = fixture(t);
  addAgent('other-dev', 'agy', 'backend');
  const busy = create({ assignee: 'codex', scope: ['a.js'] });
  const waiting = create({ assignee: 'codex', skill: 'server', scope: ['b.js'] });
  go();
  await live(busy);
  await waitForFixture(() => waiting.poolWaitSince);
  moveClock(STEAL_AFTER_MS - 1);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(waiting.assignee, 'codex');
  moveClock(1);
  assert.equal((await live(waiting)).agent.id, 'other-dev');
  assert.equal(store.db.runs.length, 2);
  assert.match(waiting.notes.find(n => n.kind === 'reroute').text, /5 phút/);
  release(busy); release(waiting);
  await waitForFixture(() => waiting.status === 'done' && busy.status === 'done');
});

test('pool giữ vé và chuyển sang CLI khác đúng kỹ năng khi agent báo 429 giữa lượt', async t => {
  const { store, engine, repo, addAgent, create, release, go } = fixture(t);
  addAgent('other-dev', 'agy', 'backend');
  addAgent('extra-codex', 'codex', 'backend');
  const ticket = create({ assignee: 'codex', skill: 'server', scope: ['api.js'] });
  fs.writeFileSync(path.join(repo, `${ticket.id}.429`), '');
  release(ticket);
  go();
  await waitForFixture(() => ticket.status === 'done');
  assert.equal(ticket.assignee, 'other-dev');
  assert.deepEqual(store.db.runs.map(r => [r.ticketId, r.kind, r.status]), [[ticket.id, 'codex', 'error'], [ticket.id, 'agy', 'ok']]);
  assert.ok(engine.quota().outMarks.codex > Date.now());
});
