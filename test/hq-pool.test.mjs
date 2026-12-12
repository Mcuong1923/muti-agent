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

function fixture(t, { worktree = false, workflow, requireReview } = {}) {
  const dir = fs.mkdtempSync(path.resolve('pool-'));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const store = createStore(path.join(dir, 'store'));
  let clock = Date.now();
  const gitOps = worktree ? {
    INTEGRATION: 'hq/integration',
    isRepo: async () => true,
    ensureIntegration: async () => {},
    ensureWorktree: async (_, cwd) => { fs.mkdirSync(cwd, { recursive: true }); return { reused: false }; },
    gitDirOf: async cwd => {
      const gitDir = path.join(cwd, '.fixture');
      fs.mkdirSync(gitDir, { recursive: true });
      return gitDir;
    },
    git: async (_, [op]) => ({ out: ({ diff: 'docs/flow.md\0', 'rev-parse': 'head' })[op] || '' }),
    commitAll: async () => {},
    changedFiles: async () => ['docs/flow.md'],
    aheadCount: async () => 1,
    mergeInto: async () => ({ ok: true }),
    removeWorktree: async () => {},
  } : undefined;
  const engine = createEngine({ store, dataDir: dir, port: 0, now: () => clock, gitOps, workflow });
  const fake = writeAgent(dir, 'agent', `
    await readPrompt();
    if (fs.existsSync(ticket + '.429') && process.env.HQ_AGENT === 'codex') {
      console.error('HTTP 429 Too Many Requests');
      process.exitCode = 1;
      return;
    }
    await waitForFile((${worktree} ? process.env.HQ_RUN : ticket) + '.release');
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
  store.db.projects.push({ id: repoName, repoPath: repo, workMode: worktree ? 'git' : 'direct', allowedKinds: ['codex', 'agy'] });
  Object.assign(store.db.settings, { bins: { codex: fake, agy: fake, claude: fake }, maxConcurrent: 2, autoRun: false, requireReview });
  const create = a => engine.createTicket({ projectId: repoName, title: 'Việc thử', ...a });
  const release = ticket => fs.writeFileSync(
    worktree ? path.join(ticket.worktree, `${ticket.lock}.release`) : path.join(repo, `${ticket.id}.release`), '');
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

test('pool chia vé giao hàng loạt cho ghế rảnh, bỏ qua vé còn chờ phụ thuộc', async t => {
  const { store, addAgent, create, release, live, go } = fixture(t);
  for (const id of ['ui-pinned', 'ui-first', 'ui-second']) addAgent(id, 'codex', 'frontend');
  store.db.settings.maxConcurrent = 3;
  const pinned = create({ assignee: 'ui-pinned', skill: 'ui', scope: ['pinned.js'] });
  const blocked = create({ assignee: 'ui-first', dependsOn: [pinned.id], scope: ['later.js'] });
  const first = create({ skill: 'ui', scope: ['a.js'] });
  const second = create({ skill: 'ui', scope: ['b.js'] });
  assert.deepEqual([first.assignee, second.assignee], ['ui-first', 'ui-second']);
  go();
  const burst = [pinned, first, second];
  const turns = await Promise.all(burst.map(live));
  assert.deepEqual(turns.map(turn => turn.agent.id), ['ui-pinned', 'ui-first', 'ui-second']);
  assert.equal(blocked.status, 'todo');
  for (const ticket of [...burst, blocked]) release(ticket);
  await waitForFixture(() => blocked.status === 'done');
});

for (const priority of [0, 1]) {
  test(`Peer tranh ghế với việc ưu tiên ${priority} khi peer có ưu tiên 0`, async t => {
    const { store, engine, create, release, go, moveClock } = fixture(t, { worktree: true, requireReview: false });
    store.db.settings.maxConcurrent = 1;
    const work = create({ assignee: 'antigravity', priority });
    moveClock(1);
    const review = create({ assignee: 'codex', priority: 0 });
    Object.assign(review, { status: 'review', peerReview: true });
    go();
    const order = priority === 0 ? [review, work] : [work, review];
    for (const ticket of order) {
      const turn = await waitForFixture(() => [...engine.live.values()][0]);
      assert.equal(turn.ticket.id, ticket.id);
      assert.equal(turn.agent.id, 'antigravity');
      assert.equal(turn.run.mode, ticket === review ? 'review' : 'work');
      if (ticket === review) await engine.agentOp(turn.run.pass, 'review', { verdict: 'approve' });
      release(ticket);
      await turn.done;
    }
    assert.equal(store.db.runs.length, 2);
  });
}

test('Kick khi đang nạp gate giữ thứ tự ghế peer và vẫn nhận việc ưu tiên cao hơn', async t => {
  let finishLoading;
  const gate = { then(resolve) { finishLoading = () => resolve({ pickPeer: candidates => candidates[0] }); } };
  const { create, release, live, go, engine } = fixture(t, { worktree: true, requireReview: false, workflow: { gate } });
  const review = create({ assignee: 'codex' });
  Object.assign(review, { status: 'review', peerReview: true });
  const work = create({ assignee: 'antigravity' });
  go();
  await waitForFixture(() => finishLoading);
  const urgent = create({ assignee: 'codex', priority: 1 });
  const urgentTurn = await live(urgent);
  assert.equal(work.lock, null);
  finishLoading();
  const peer = await live(review);
  assert.equal(peer.agent.id, 'antigravity');
  await engine.agentOp(peer.run.pass, 'review', { verdict: 'approve' });
  release(review);
  release(urgent);
  await Promise.all([peer.done, urgentTurn.done]);
  const next = await live(work);
  release(work);
  await next.done;
});

test('Peer đang chờ người rảnh vẫn nhường ghế trống cho công việc khác', async t => {
  const { store, engine, create, release, live, go } = fixture(t, { worktree: true, requireReview: false });
  const busy = create({ assignee: 'antigravity' });
  go();
  const busyTurn = await live(busy);
  const review = create({ assignee: 'codex' });
  Object.assign(review, { status: 'review', peerReview: true });
  const work = create({ assignee: 'codex' });
  const workTurn = await live(work);
  assert.equal(review.lock, null);
  assert.equal(review.commanderReviewRequested, undefined);
  assert.equal(store.db.runs.length, 2);
  release(busy);
  await busyTurn.done;
  const peer = await live(review);
  assert.equal(peer.agent.id, 'antigravity');
  await engine.agentOp(peer.run.pass, 'review', { verdict: 'approve' });
  release(review);
  release(work);
  await Promise.all([peer.done, workTurn.done]);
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

for (const requireReview of [true, false]) {
  test(`Vé docs rủi ro cao giao cho BA vẫn qua cổng và peer review khi requireReview=${requireReview}`, async t => {
    const checks = [];
    let passed = false;
    const gate = {
      runGate({ ticket, files }) {
        checks.push({ assignee: ticket.assignee, files });
        store.db.settings.autoRun = false;
        return { ok: passed, log: passed ? 'Fixture đạt' : 'Fixture lỗi', highRisk: false };
      },
      pickPeer: candidates => candidates.find(a => a.id === 'antigravity'),
    };
    const { store, engine, create, addAgent, release, live, go } = fixture(t, {
      worktree: true, workflow: { gate }, requireReview,
    });
    addAgent('analyst', 'codex', 'ba');
    assert.equal(store.db.settings.autoMerge, true);
    const ticket = create({ skill: 'docs', scope: ['docs/flow.md'], accept: ['node --version'], risk: 'high' });
    assert.equal(ticket.assignee, 'analyst');

    const submit = async () => {
      go();
      const work = await live(ticket);
      assert.equal(work.run.role, 'ba');
      await engine.agentOp(work.run.pass, 'done', { text: 'Bàn giao tài liệu' });
      release(ticket);
      await work.done;
    };
    await submit();
    assert.deepEqual(checks, [{ assignee: 'analyst', files: ['docs/flow.md'] }]);
    assert.deepEqual(ticket.gates.map(g => g.ok), [false]);
    assert.equal(ticket.status, 'todo');
    assert.equal(ticket.merged, false);
    assert.equal(store.db.runs.some(run => run.mode === 'review'), false);

    passed = true;
    await submit();
    assert.deepEqual(ticket.gates.map(g => g.ok), [false, true]);
    assert.equal(ticket.status, 'review');
    assert.equal(ticket.peerReview, true);
    assert.equal(ticket.merged, false);
    go();
    const peer = await live(ticket);
    assert.equal(peer.run.mode, 'review');
    assert.equal(peer.agent.id, 'antigravity');
    await engine.agentOp(peer.run.pass, 'review', { verdict: 'approve', text: 'Tài liệu đạt' });
    release(ticket);
    await peer.done;
    assert.equal(ticket.status, 'done');
    assert.equal(ticket.merged, true);
  });
}
