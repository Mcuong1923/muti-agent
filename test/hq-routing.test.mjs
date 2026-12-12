import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createHq } from '../server/hq/api.mjs';
import { createEngine } from '../server/hq/engine.mjs';
import { changeOrganization, projectRoster } from '../server/hq/organization.mjs';
import { buildPrompt } from '../server/hq/prompt.mjs';
import { createStore } from '../server/hq/store.mjs';
import { isolateHqFixtures, waitForFixture, writeAgent } from './hq-fixture.mjs';

isolateHqFixtures();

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
  t.after(() => engine.shutdown());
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

test('Yêu cầu commander đánh thức agent có todo chờ phụ thuộc, giữ nguyên vé đang chờ', async t => {
  const { store, engine, create, project } = fixture(t);
  const dependency = create('lead');
  dependency.status = 'blocked';
  const blocked = create('dev');
  blocked.dependsOn = [dependency.id];
  const dev = store.agent(blocked.assignee);
  dev.kind = 'codex';
  const fake = writeAgent(project.repoPath, 'wake', `
    const prompt = await readPrompt();
    if (!prompt.includes('Xác nhận giờ họp')) throw new Error('Thiếu yêu cầu commander');
    emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Đã nhận yêu cầu' } });
  `);
  const idleCto = projectRoster(store.db, project).find(a => a.role === 'cto');
  const inform = engine.sendMessage({ from: 'commander', to: idleCto.id, projectId: project.id, act: 'inform', body: 'Sửa theo nội dung đã gửi' });
  assert.equal(inform.read, false);
  assert.equal(store.db.tickets.some(k => k.kind === 'msg'), false);
  const request = engine.sendMessage({ from: 'commander', to: dev.id, projectId: project.id, act: 'request', body: 'Xác nhận giờ họp' });
  const wake = store.db.tickets.find(k => k.kind === 'msg');
  assert.equal(wake?.assignee, dev.id);
  assert.equal(request.read, true);
  assert.equal(engine.sendMessage({ from: 'commander', to: dev.id, projectId: project.id, act: 'request', body: 'Xác nhận thành phần họp' }).read, false);
  Object.assign(store.db.settings, { autoRun: true, bins: { codex: fake }, maxConcurrent: 1 });
  engine.kick();
  await waitForFixture(() => wake.status === 'done');
  assert.equal(blocked.status, 'todo');
  assert.deepEqual(store.db.runs.map(r => r.ticketId), [wake.id]);
});

test('Lead phụ nhận vé cha riêng và nhận báo cáo từ các thành viên chung', async t => {
  const { store, engine, create, project, session, roster } = fixture(t);
  const primary = roster.find(a => a.role === 'lead');
  const dev = roster.find(a => a.role === 'dev');
  const secondary = 'codex';
  changeOrganization(store.db, 'position', { teamId: project.teamId, role: 'lead', agentId: secondary, title: 'Tech Lead phụ' });
  const cto = create('cto');
  const root = session(cto);
  await root('plan-save', { text: 'Hai đợt độc lập' });
  await root('task-create', { to: primary.id, title: 'Đợt một' });
  await root('task-create', { to: secondary, title: 'Đợt hai' });
  const [first, second] = store.db.tickets.filter(k => k.parentId === cto.id);
  assert.deepEqual([first.assignee, second.assignee], [primary.id, secondary]);
  const deputy = projectRoster(store.db, project).find(a => a.id === secondary);
  assert.equal(deputy.role, 'lead');
  assert.equal(deputy.deputyOf, primary.id);
  engine.live.set(second.id, { run: { pass: second.id }, agent: deputy, ticket: second, mode: 'work' });
  await engine.agentOp(second.id, 'task-create', { to: dev.id, title: 'Việc con của đợt hai', scope: ['b.js'] });
  const child = store.db.tickets.at(-1);
  child.status = 'review';
  await engine.commanderAction(child.id, 'approve');
  assert.equal(child.parentId, second.id);
  assert.equal(store.db.messages.at(-1).to, secondary);
  const op = (action, args) => engine.agentOp(second.id, action, args);
  const blocked = create('dev', second.id);
  const unrelated = create('dev', first.id);
  unrelated.status = 'blocked';
  await assert.rejects(op('task-reassign', { id: unrelated.id, to: secondary }), /không có quyền/);
  await assert.rejects(op('task-reassign', { id: blocked.id, to: secondary }), /đang bị chặn/);
  blocked.status = 'blocked';
  blocked.attempts = 2;
  assert.match(await op('task-reassign', { id: blocked.id, to: secondary }), /Đã giao lại/);
  assert.equal(blocked.assignee, secondary);
  assert.equal(blocked.status, 'todo');
  assert.equal(blocked.attempts, 0);
  assert.equal(blocked.notes.at(-1).by, secondary);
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
  const fake = writeAgent(project.repoPath, 'codex', `process.stdin.resume();
process.stdin.on('end', () => {
  const release = \`\${process.env.HQ_RUN || ''}.release\`;
  const timer = setInterval(() => {
    if (!fs.existsSync(release)) return;
    clearInterval(timer);
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Hoàn tất' } }));
  }, 20);
});
`);
  for (const ticket of [root, lead, dev]) store.agent(ticket.assignee).kind = 'codex';
  Object.assign(store.db.settings, { autoRun: true, bins: { codex: fake, agy: fake, claude: fake }, maxConcurrent: 1 });
  async function until(check) {
    for (let i = 0; i < 600; i++) {
      const value = check();
      if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail('Hết thời gian chờ agent giả');
  }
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
});

test('Engine giữ worktree khi shard còn chạy, đưa vé về Dev nếu cổng fail và chuyển peer khi rủi ro cao', async t => {
  const dir = fs.mkdtempSync(path.resolve('workflow-'));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const store = createStore(path.join(dir, 'store'));
  const events = [];
  const jobs = new Map();
  const branches = new Set();
  const accept = ['node --version'];
  const project = { id: 'p', repoPath: repo, name: 'Fixture' };
  const gate = {
    validateTask(args) {
      if (!args.scope.length || !args.accept?.length) throw new Error('Thiếu --scope hoặc --accept');
      return { accept: args.accept, risk: args.risk, skill: args.skill };
    },
    runGate({ ticket, files, cwd }) {
      assert.deepEqual(files, ['api-cũ.js', 'api-mới.js']);
      assert.equal(cwd, fs.realpathSync(ticket.worktree));
      assert.deepEqual(ticket.accept, accept);
      events.push('gate:' + ticket.id);
      if (ticket.risk === 'high' && ticket.gates.length === 1) {
        store.db.settings.autoRun = false;
        return { ok: false, log: 'Fixture lỗi', highRisk: true };
      }
      return { ok: true, log: 'Fixture đạt', highRisk: ticket.risk === 'high' };
    },
    pickPeer(candidates, author) {
      assert.ok(candidates.every(a => a.id !== author.id && !['cto', 'lead'].includes(a.role)));
      return candidates.find(a => a.kind !== author.kind) || candidates[0];
    },
  };
  const workflow = {
    gate,
    ci: { createCI() { return {
      merged(ticket) { assert.equal(ticket.merged, true); events.push('ci:' + ticket.id); },
      status: id => ({ projectId: id }),
      stop() {},
    }; } },
    shards: {
      queueShard({ ticket, shard, spec, outputRoot, onReport }) {
        assert.equal(outputRoot, path.join(dir, 'verify'));
        shard ||= '1/1';
        const job = {};
        job.promise = new Promise(resolve => {
          job.release = (state = 'passed') => {
            onReport(`Shard ${shard} ${state}`);
            resolve({ shard, state });
          };
        });
        jobs.set(ticket + '/' + shard, job);
        return { queued: true, ticket, shard, spec, report: path.join(outputRoot, 'summary.json') };
      },
      async waitForShards({ ticket }) {
        return Promise.all([...jobs].filter(([id]) => id.startsWith(ticket + '/')).map(([, job]) => job.promise));
      },
    },
  };
  const G = { INTEGRATION: 'hq/integration', isRepo: async () => true, ensureIntegration: async () => {},
    ensureWorktree: async (_, cwd) => { fs.mkdirSync(cwd, { recursive: true }); return { reused: false }; },
    gitDirOf: async cwd => path.join(cwd, '.fixture'),
    git: async (_, args) => ({ out: args[0] === 'diff' ? 'api-cũ.js\0api-mới.js\0' : args[0] === 'rev-parse' ? 'head' : '' }),
    commitAll: async (cwd) => {
      const id = path.basename(path.dirname(cwd)).toUpperCase();
      events.push('commit:' + id); branches.add('hq/' + id.toLowerCase());
    },
    changedFiles: async () => ['api-mới.js'],
    aheadCount: async (_, branch) => Number(branches.has(branch)),
    mergeInto: async (_, branch) => { events.push('merge:' + branch); branches.delete(branch); return { ok: true }; },
    removeWorktree: async (_, cwd) => { events.push('remove:' + path.basename(path.dirname(cwd)).toUpperCase()); },
  };
  const engine = createEngine({ store, dataDir: dir, port: 0, gitOps: {
    ...G,
    gitDirOf: async cwd => { const gitDir = await G.gitDirOf(cwd); fs.mkdirSync(gitDir, { recursive: true }); return gitDir; },
  }, workflow });
  t.after(async () => {
    for (const job of jobs.values()) job.release();
    await engine.shutdown();
  });
  const bin = writeAgent(dir, 'workflow', `
    const prompt = await readPrompt();
    const review = prompt.includes('Việc của bạn: REVIEW');
    await waitForFile(process.env.HQ_RUN + '.release');
    const text = review ? 'DUYỆT: đã kiểm tra' : 'Đã sửa';
    if (process.argv.includes('--input-format')) {
      emit({ event: 'step_update', step_update: { step_index: 1, step_type: 'agent_response', text_delta: text, state: 'DONE' } });
      emit({ event: 'result', result: {} });
    } else {
      emit({ type: 'item.completed', item: { type: 'agent_message', text } });
    }
  `);
  store.db.projects.push(project);
  Object.assign(store.db.settings, { autoRun: false, bins: { codex: bin, agy: bin, claude: bin }, maxConcurrent: 1 });
  const parent = engine.createTicket({ projectId: 'p', title: 'Đợt thử', assignee: 'truong-nhom' });
  parent.status = 'waiting';
  engine.live.set('plan', { run: { pass: 'plan' }, agent: store.agent(parent.assignee), ticket: parent, mode: 'work', processExited: true });
  await engine.agentOp('plan', 'plan-save', { text: 'Chạy qua cổng fixture' });
  await assert.rejects(engine.agentOp('plan', 'task-create', { title: 'Thiếu lệnh', to: 'codex', scope: ['api-mới.js'] }), /--accept/);
  const add = async risk => {
    await engine.agentOp('plan', 'task-create', { title: risk, to: 'codex', accept, risk, scope: ['api-cũ.js', 'api-mới.js'] });
    return store.db.tickets.at(-1);
  };
  const high = await add('high');
  const low = await add('low');
  engine.live.delete('plan');
  const go = () => { store.db.settings.autoRun = true; engine.kick(); };
  const live = (ticket, mode = 'work') => waitForFixture(() => [...engine.live.values()].find(l => l.ticket === ticket && l.mode === mode && !l.finishing));
  const release = l => fs.writeFileSync(path.join(l.ticket.worktree, l.run.id + '.release'), '');
  go();
  const first = await live(high);
  assert.deepEqual(await engine.agentOp(first.run.pass, 'ci-status'), { projectId: 'p' });
  const spec = 'tests/e2e/office.spec.ts';
  const queued = await Promise.all([
    ...['1/2', '2/2'].map(shard => engine.agentOp(first.run.pass, 'verify', { kind: 'e2e', shard, spec })),
    engine.agentOp(first.run.pass, 'verify', { kind: 'e2e' }),
  ]);
  assert.ok(queued.every(result => result.queued));
  assert.deepEqual(queued.map(result => [result.shard, result.spec]), [['1/2', spec], ['2/2', spec], ['1/1', undefined]]);
  await engine.agentOp(first.run.pass, 'done', { text: 'Bàn giao' });
  store.db.settings.autoRun = false;
  release(first);
  await waitForFixture(() => first.processExited);
  assert.equal(engine.agentBusy('codex'), false);
  assert.equal(high.lock, first.run.id);
  assert.deepEqual(events, []);
  await assert.rejects(engine.commanderAction(high.id, 'cancel'), /đang kết thúc/);
  jobs.get(high.id + '/1/2').release('failed');
  jobs.get(high.id + '/2/2').release('stale');
  jobs.get(high.id + '/1/1').release();
  await waitForFixture(() => high.status === 'todo' && !high.lock);
  assert.deepEqual(events, []);
  assert.match(high.notes.at(-1).text, /Shard E2E không đạt/);
  assert.match(high.notes.at(-1).text, /nguồn đã thay đổi/);
  go();
  const retryShard = await live(high);
  await Promise.all(['1/2', '2/2'].map(shard => engine.agentOp(retryShard.run.pass, 'verify', { kind: 'e2e', shard, spec })));
  await engine.agentOp(retryShard.run.pass, 'done', { text: 'Đã chạy lại shard lỗi' });
  jobs.get(high.id + '/1/2').release();
  jobs.get(high.id + '/2/2').release();
  release(retryShard);
  await waitForFixture(() => high.status === 'todo' && !high.lock);
  assert.equal(high.gates[0].ok, false);
  assert.ok(high.gates[0].endedAt >= high.gates[0].startedAt);
  assert.equal(high.rejects, 2);
  assert.equal(high.assignee, 'codex');
  assert.equal(store.db.runs.some(run => run.mode === 'review'), false);
  assert.ok(high.notes.some(n => n.kind === 'verify'));
  go();
  const second = await live(high);
  await engine.agentOp(second.run.pass, 'done', { text: 'Đã sửa và chạy lại' });
  release(second);
  const peer = await live(high, 'review');
  assert.equal(peer.agent.id, 'antigravity');
  assert.equal(peer.agent.role, 'dev');
  assert.equal(high.reviewRequestedAt, undefined);
  assert.ok(high.reviewWaitMs >= 0);
  release(peer);
  const next = await live(low);
  await engine.agentOp(next.run.pass, 'done', { text: 'Bàn giao vé rủi ro thấp' });
  release(next);
  await waitForFixture(() => high.status === 'done' && low.status === 'done');
  assert.equal(low.approved, true);
  assert.equal(high.approved, true);
  assert.deepEqual(high.gates.map(g => g.ok), [false, true]);
  assert.equal(store.db.runs.filter(run => run.ticketId === low.id && run.mode === 'review').length, 0);
  for (const ticket of [high, low]) {
    assert.ok(events.indexOf('gate:' + ticket.id) < events.indexOf('merge:' + ticket.branch));
    assert.ok(events.indexOf('merge:' + ticket.branch) < events.indexOf('ci:' + ticket.id));
    assert.ok(events.indexOf('ci:' + ticket.id) < events.indexOf('remove:' + ticket.id));
  }
});

test('Peer hết quota được đổi người và peer thiếu quyết định chỉ chuyển commander một lần', async t => {
  const dir = fs.mkdtempSync(path.resolve('peer-handoff-'));
  const repo = path.join(dir, 'repo');
  const storePath = path.join(dir, 'store');
  fs.mkdirSync(repo);
  const store = createStore(storePath);
  const picks = [];
  const options = {
    dataDir: dir,
    port: 0,
    gitOps: {
      isRepo: async () => true,
      ensureIntegration: async () => {},
      ensureWorktree: async (_, cwd) => { fs.mkdirSync(cwd, { recursive: true }); return { reused: false }; },
      gitDirOf: async cwd => cwd,
      git: async (_, [op]) => ({ out: op === 'rev-parse' ? 'head' : '' }),
      changedFiles: async () => ['api.js'],
    },
    workflow: {
      gate: {
        pickPeer(candidates, author) {
          const peer = candidates.find(a => a.kind !== author.kind) || candidates[0];
          if (peer) picks.push(peer.id);
          return peer;
        },
      },
    },
  };
  const engine = createEngine({ store, ...options });
  t.after(() => engine.shutdown());
  const reviewer = writeAgent(dir, 'peer', `
    await readPrompt();
    if (process.env.HQ_AGENT === 'antigravity') {
      console.error('HTTP 429 Too Many Requests');
      process.exitCode = 1;
    } else {
      emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Tôi đã xem qua thay đổi.' } });
    }
  `);
  store.db.projects.push({ id: 'p', repoPath: repo, name: 'Fixture' });
  store.db.agents.push({ ...store.agent('codex'), id: 'codex-peer', name: 'Codex peer' });
  Object.assign(store.db.settings, { autoRun: true, bins: { codex: reviewer, agy: reviewer }, maxConcurrent: 1 });
  const ticket = engine.createTicket({ projectId: 'p', title: 'Chờ peer', assignee: 'codex', risk: 'high' });
  Object.assign(ticket, { status: 'review', peerReview: true, reviewRequestedAt: Date.now() });
  const alerts = db => db.messages.filter(m => m.to === 'commander' && m.ticketId === ticket.id && /vui lòng duyệt ticket/.test(m.body));
  await waitForFixture(() => ticket.commanderReviewRequested && !ticket.lock);
  for (let i = 0; i < 2; i++) {
    engine.kick();
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  assert.deepEqual(picks, ['antigravity', 'codex-peer']);
  assert.deepEqual(store.db.runs.map(r => [r.agentId, r.status]), [['antigravity', 'error'], ['codex-peer', 'ok']]);
  assert.equal(ticket.status, 'review');
  assert.equal(ticket.reviewer, '');
  assert.equal(ticket.merged, false);
  assert.equal(alerts(store.db).length, 1);
  const { outMarks } = engine.quota();
  assert.ok(outMarks['agy:gemini'] > Date.now());
  assert.equal(outMarks['agy:claude'], undefined);
  assert.equal(outMarks.agy, undefined);

  await engine.shutdown();
  const restored = createStore(storePath);
  const next = createEngine({ store: restored, ...options });
  t.after(() => next.shutdown());
  next.kick();
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(restored.ticket(ticket.id).commanderReviewRequested, true);
  assert.equal(restored.db.runs.length, 2);
  assert.equal(alerts(restored.db).length, 1);
});
