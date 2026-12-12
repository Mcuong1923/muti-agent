import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createHq } from '../server/hq/api.mjs';
import { DEPARTMENTS, ROLES, canAssign, chooseCoordinator, defaultPerms } from '../server/hq/roles.mjs';
import { buildCommand, cliVersion, parseAgyModels } from '../server/hq/adapters.mjs';
import { buildPrompt } from '../server/hq/prompt.mjs';
import { initRepo } from '../server/hq/git.mjs';
import { writeFakeTaskChecks } from './fake-agent.mjs';
import { isolateHqFixtures, writeAgent } from './hq-fixture.mjs';

isolateHqFixtures();

test('Mỗi dev tự nghiệm thu tệp của mình khi vé còn lại chưa xong', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'hai-dev-'));
  writeFakeTaskChecks(repo);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const [name, author, other] of [['a', 'codex', 'antigravity'], ['b', 'antigravity', 'codex']]) {
    const file = path.join(repo, name + '.txt');
    const check = (expected) => {
      const result = spawnSync(process.execPath, ['--test', `test/${name}.test.mjs`], { cwd: repo, env, encoding: 'utf8' });
      assert.ifError(result.error);
      assert.equal(result.status, expected, result.stdout + result.stderr);
    };
    check(1);
    fs.writeFileSync(file, `${other} T-2\n`);
    check(1);
    fs.writeFileSync(file, `${author} T-2\n`);
    check(0);
    fs.unlinkSync(file);
  }
});

function fixture(t, previous) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hypexus-test-'));
  if (previous) {
    fs.mkdirSync(path.join(dir, 'hq'));
    fs.writeFileSync(path.join(dir, 'hq/db.json'), JSON.stringify(previous));
  }
  const hq = createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  if (!previous) {
    const disabled = writeAgent(dir, 'disabled', 'process.exitCode = 1;');
    hq.store.db.settings.bins = { codex: disabled, agy: disabled, claude: disabled };
  }
  hq.store.db.settings.autoRun = false;
  t.after(async () => {
    hq.store.db.settings.autoRun = false;
    const active = [...hq.engine.live.keys()];
    for (const run of active) hq.engine.stopRun(run);
    for (let i = 0; i < 50 && hq.engine.live.size; i++) await delay(20);
    hq.store.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { ...hq, dir };
}

function command(hq, route, body) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  req.headers = body ? { 'x-hq': '1' } : {};
  req.method = body ? 'POST' : 'GET';
  return new Promise((resolve) => {
    const res = {
      writeHead(code) { this.code = code; return this; },
      end(data) { resolve({ code: this.code, ...JSON.parse(data) }); },
    };
    assert.equal(hq.handle(req, res, new URL(route, 'http://localhost')), true);
  });
}

test('CTO nhận lệnh ưu tiên và quyền giao việc có thể giới hạn theo phòng ban', () => {
  assert.equal(Object.keys(DEPARTMENTS).length, 7);
  assert.equal(Object.keys(ROLES).length, 16);
  assert.ok(Object.values(ROLES).every((role) => DEPARTMENTS[role.department]));
  const dev = { id: 'dev', role: 'backend', projects: ['app'] };
  const cto = { id: 'cto', role: 'cto', projects: ['app'] };
  const lead = { id: 'lead', role: 'lead', projects: ['*'], perms: defaultPerms('lead') };
  assert.equal(chooseCoordinator([dev, lead, cto], 'app').id, 'cto');
  assert.equal(chooseCoordinator([dev, lead, cto], 'other').id, 'lead');
  assert.ok(canAssign(lead, dev));
  assert.equal(canAssign(lead, { id: 'ops', role: 'devops' }), false);
});

test('Đổi Trưởng nhóm mặc định thành CTO với ID, ticket và đường dẫn CLI cũ', (t) => {
  const previous = {
    version: 1,
    agents: [
      { id: 'truong-nhom', name: 'Trưởng nhóm', kind: 'claude', role: 'lead', perms: { createTicket: true, assign: ['*'], review: true, merge: true, message: true } },
      { id: 'dev', name: 'Dev', kind: 'agy', role: 'dev', reportsTo: 'truong-nhom', perms: { createTicket: true, assign: ['self'] } },
    ],
    tickets: [{ id: 'T-1', assignee: 'truong-nhom', status: 'done' }],
    settings: { autoRun: false, bins: { agy: '/test/agy' } },
  };
  const { store } = fixture(t, previous);
  assert.equal(store.db.version, 4);
  assert.equal(store.agent('truong-nhom').role, 'cto');
  assert.ok(store.agent('truong-nhom').perms.plan);
  assert.equal(store.agent('dev').reportsTo, 'truong-nhom');
  assert.deepEqual(store.db.tickets, previous.tickets);
  assert.deepEqual(store.db.settings.bins, previous.settings.bins);
});

test('Kế hoạch của CTO xuất hiện trong cả API và ngữ cảnh của việc con', async (t) => {
  const hq = fixture(t), { store, engine } = hq;
  store.db.projects.push({ id: 'app', name: 'App', repoPath: hq.dir });
  const cto = store.agent('truong-nhom');
  const worker = store.agent('codex');
  worker.projects = ['app'];
  const { code, ticket } = await command(hq, '/hq/api/command', { projectId: 'app', title: 'Mục tiêu thử' });
  assert.equal(code, 200);
  assert.equal(ticket.assignee, cto.id);
  const parent = store.ticket(ticket.id);
  engine.live.set('fake-cto', { agent: cto, ticket: parent, mode: 'work', run: { id: 'fake-cto', pass: 'test-cto' } });
  t.after(() => engine.live.delete('fake-cto'));
  const work = {
    to: worker.id, title: 'Triển khai và kiểm thử',
    scope: ['app.mjs', 'test/app.test.mjs'], accept: ['node --test test/app.test.mjs'],
  };
  await assert.rejects(engine.agentOp('test-cto', 'task-create', work), /Lưu kế hoạch/);
  await engine.agentOp('test-cto', 'plan-save', { text: 'Mục tiêu thử\nDev triển khai rồi QA đối chiếu.' });
  await assert.rejects(engine.agentOp('test-cto', 'task-create', { ...work, depends: parent.id }), /ticket cấp trên/);
  await engine.agentOp('test-cto', 'task-create', work);
  const child = store.db.tickets.at(-1);
  assert.deepEqual(child.scope, work.scope);
  const detail = await command(hq, '/hq/api/tickets/' + parent.id);
  assert.equal(detail.ticket.plan.by, cto.id);
  assert.match(detail.ticket.plan.text, /QA/);
  const prompt = buildPrompt({ store, agent: worker, ticket: child, project: store.project('app'), mode: 'work', cwd: hq.dir, branch: 'hq/t-2' });
  assert.match(prompt, /Kế hoạch của ticket cha\nMục tiêu thử/);
  engine.live.delete('fake-cto');
});

test('Quyền dự án, quan hệ báo cáo và vai trò chỉ rà soát được kiểm tra ở máy chủ', async (t) => {
  const hq = fixture(t), { store, engine } = hq;
  store.db.projects.push({ id: 'app', name: 'App', repoPath: hq.dir });
  store.agent('codex').projects = ['other'];
  const outside = await command(hq, '/hq/api/command', { projectId: 'app', to: 'codex', title: 'Việc thử' });
  assert.equal(outside.code, 400);
  assert.match(outside.error, /quyền làm dự án/);
  const task = engine.createTicket({ projectId: 'app', assignee: 'antigravity', title: 'Việc hợp lệ' });
  await assert.rejects(engine.commanderAction(task.id, 'reassign', { to: 'codex' }), /quyền làm dự án/);
  const count = store.db.tickets.length;
  engine.sendMessage({ from: 'antigravity', to: 'truong-nhom', projectId: 'app', act: 'request', body: 'Hỏi tiến độ' });
  assert.equal(store.db.tickets.length, count);
  assert.equal(store.db.messages.at(-1).to, 'truong-nhom');
  const circular = await command(hq, '/hq/api/agents', { id: 'truong-nhom', role: 'cto', kind: 'claude', reportsTo: 'antigravity' });
  assert.match(circular.error, /bị lặp/);
  const { agent } = await command(hq, '/hq/api/agents', {
    name: 'Rà soát', role: 'security', kind: 'agy', autonomy: 'full', perms: defaultPerms('cto'),
  });
  assert.equal(agent.autonomy, 'edits');
  assert.deepEqual(agent.perms, defaultPerms('security'));
  for (const kind of ['claude', 'codex', 'agy']) {
    const { args } = buildCommand({ ...agent, kind, autonomy: 'full' }, { prompt: 'Rà soát tĩnh', cwd: '.', sessionId: 'test' });
    assert.ok(args.includes(kind === 'codex' ? 'read-only' : 'plan'));
    assert.ok(!args.some((x) => x.startsWith('--dangerously-')));
  }
});

test('Lượt đang chuẩn bị worktree chiếm chỗ trong giới hạn chạy đồng thời', { timeout: 40000 }, async (t) => {
  const { store, engine, dir } = fixture(t);
  const repo = path.join(dir, 'repo');
  const parallel = path.join(dir, 'parallel');
  const release = path.join(dir, 'release');
  const until = async (check) => {
    for (let i = 0; i < 500 && !check(); i++) await delay(30);
    assert.ok(check(), 'Quá hạn chờ lượt worktree');
  };
  await initRepo(repo);
  const fake = writeAgent(dir, 'agent', `
    await readPrompt();
    if (fs.existsSync(${JSON.stringify(parallel)})) {
      await waitForFile(${JSON.stringify(release)});
    } else {
      await delay(300);
    }
    emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Đã hoàn tất lượt trong worktree.' } });
    emit({ type: 'turn.completed' });
  `);
  store.db.projects.push({ id: 'app', name: 'App', repoPath: repo, baseBranch: 'main' });
  Object.assign(store.db.settings, { bins: { codex: fake }, maxConcurrent: 1 });
  for (let i = 0; i < 3; i++) engine.createTicket({ projectId: 'app', assignee: 'codex', title: 'Việc ' + i });
  store.db.settings.autoRun = true;
  engine.kick();
  const finished = (tickets) => tickets.every((ticket) => !ticket.lock && ticket.status === 'done');
  await until(() => finished(store.db.tickets));
  const runs = store.db.runs;
  assert.equal(runs.length, 3);
  assert.ok(runs.every((run) => run.status === 'ok'));
  assert.ok(runs[0].endedAt <= runs[1].startedAt && runs[1].endedAt <= runs[2].startedAt);

  store.db.settings.maxConcurrent = 2;
  store.db.agents.push({ ...store.agent('codex'), id: 'backend', role: 'backend' });
  fs.writeFileSync(parallel, '');
  const newTickets = ['codex', 'codex', 'backend'].map((assignee) =>
    engine.createTicket({ projectId: 'app', assignee, title: 'Việc song song' }));
  // Chờ cả hai agent vào lượt để phép thử giao nhau không phụ thuộc tốc độ Git.
  await until(() => newTickets[0].lock && newTickets[2].lock && engine.live.has(newTickets[0].lock) && engine.live.has(newTickets[2].lock));
  fs.writeFileSync(release, '');
  await until(() => finished(newTickets));
  const [first, second] = store.db.runs.slice(3).filter((run) => run.agentId === 'codex');
  const backend = store.db.runs.find((run) => run.agentId === 'backend');
  assert.ok(first && second && backend);
  assert.ok(first.endedAt <= second.startedAt);
  assert.ok(first.startedAt < backend.endedAt && backend.startedAt < first.endedAt);
});

test('CTO, Lead và thành viên chỉ giao việc trong phòng ban của dự án và báo cáo theo cấp', async (t) => {
  const hq = fixture(t), { store, engine, dir } = hq;
  const kit = (route, data) => command(hq, '/hq/api/' + route, data);
  const [first, second] = store.db.teams;
  const lead = first.positions.find((p) => p.role === 'lead');
  const dev = first.positions.find((p) => p.role === 'dev');
  const secondLead = second.positions.find((p) => p.role === 'lead');
  assert.equal((await kit('teams/positions', { ...secondLead, teamId: second.id, agentId: 'antigravity', effort: 'high' })).code, 200);
  const repoA = fs.mkdirSync(path.join(dir, 'A'), { recursive: true });
  const repoB = fs.mkdirSync(path.join(dir, 'B'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.internal'));
  const listing = await kit('folders', { path: dir });
  assert.deepEqual(listing.folders.map((f) => f.name), ['A', 'B', 'hq']);
  const { project: a } = await kit('projects', { name: 'A', repoPath: repoA, teamId: first.id, objective: 'Mục tiêu A', requirements: 'Yêu cầu A' });
  const { project: b } = await kit('projects', { name: 'B', repoPath: repoB, teamId: second.id });
  assert.equal((await kit('projects', { name: 'Bản khác của A', repoPath: repoA, teamId: second.id })).code, 400);
  const { projects, ctoId } = await kit('state');
  const members = projects.find((p) => p.id === a.id).roster;
  assert.deepEqual(projects.find((p) => p.id === b.id).roster.map((m) => m.id), [ctoId, 'antigravity']);
  assert.equal(members.find((m) => m.id === ctoId).effort, 'medium');
  assert.equal(members.find((m) => m.id === dev.agentId).reportsTo, lead.agentId);
  assert.equal((await kit('command', { projectId: b.id, title: 'B', to: dev.agentId })).code, 400);

  const { ticket: started } = await kit('command', { projectId: a.id, title: 'Triển khai A' });
  const root = store.ticket(started.id);
  assert.equal(root.assignee, ctoId);
  assert.equal((await kit('projects/team', { id: a.id, teamId: second.id })).code, 400);
  async function asAgent(ticket, work) {
    const snapshot = members.find((m) => m.id === ticket.assignee);
    const agent = { ...store.agent(snapshot.id), ...snapshot, teamId: first.id };
    const pass = 'stub-' + ticket.id;
    engine.live.set(pass, { run: { pass }, ticket, agent, mode: 'work' });
    try { return await work((op, args) => engine.agentOp(pass, op, args), agent); }
    finally { engine.live.delete(pass); }
  }

  const implementation = {
    scope: ['app.mjs', 'test/app.test.mjs'], accept: ['node --test test/app.test.mjs'],
  };
  const coordination = { ...implementation, to: lead.agentId, title: 'Điều phối' };
  await asAgent(root, async (op, cto) => {
    const prompt = buildPrompt({ store, agent: cto, ticket: root, project: a, mode: 'work', cwd: repoA, branch: 'hq/test' });
    assert.match(prompt, /Mục tiêu A/);
    assert.match(prompt, /Yêu cầu A/);
    assert.match(prompt, /Phòng ban 1/);
    assert.doesNotMatch(await op('team'), /antigravity/);
    await assert.rejects(op('task-create', coordination), /Lưu kế hoạch/);
    await op('plan-save', { text: 'CTO giao Tech Lead' });
    await assert.rejects(op('task-create', { ...implementation, to: dev.agentId, title: 'Sai cấp' }), /không được giao/);
    await op('task-create', coordination);
  });
  const leadTicket = store.db.tickets.at(-1);
  await asAgent(leadTicket, async (op) => {
    await assert.rejects(op('task-create', { ...implementation, to: 'antigravity', title: 'Sai đội' }), /quyền làm dự án/);
    await assert.rejects(op('msg-send', { to: 'antigravity', body: 'Sai đội', act: 'query' }), /phạm vi dự án/);
    await op('plan-save', { text: 'Lead phân việc cho Dev' });
    await op('task-create', { ...implementation, to: dev.agentId, title: 'Viết mã và kiểm thử' });
  });
  const devTicket = store.db.tickets.at(-1);
  await asAgent(devTicket, async (op) => {
    const ticketCount = store.db.tickets.length;
    await op('msg-send', { to: lead.agentId, act: 'inform', body: 'Trao đổi trong dự án' });
    assert.equal(store.db.tickets.length, ticketCount);
    assert.equal(store.db.messages.at(-1).to, lead.agentId);
  });
  root.status = 'waiting';
  leadTicket.status = 'waiting';
  devTicket.status = 'review';
  await assert.rejects(engine.commanderAction(root.id, 'approve'), /ticket con đang mở/);
  await engine.commanderAction(devTicket.id, 'approve');
  assert.equal(leadTicket.status, 'todo');
  leadTicket.status = 'review';
  await engine.commanderAction(leadTicket.id, 'approve');
  assert.equal(root.status, 'todo');
  root.status = 'review';
  await engine.commanderAction(root.id, 'approve');
  assert.deepEqual(store.db.messages.filter((m) => m.act === 'report').map((m) => [m.from, m.to]), [
    [dev.agentId, lead.agentId], [lead.agentId, ctoId], [ctoId, 'commander'],
  ]);

  assert.equal((await kit('teams/positions', { ...dev, teamId: first.id, effort: 'max' })).code, 200);
  const updated = (await kit('state')).projects.find((p) => p.id === a.id).roster.find((m) => m.id === dev.agentId);
  const cliOpts = { cwd: repoA, prompt: 'Test args', sessionId: 'test' };
  assert.equal(updated.effort, 'max');
  for (const kind of ['claude', 'agy']) {
    const { args } = buildCommand({ kind, role: 'dev', model: 'example', effort: 'max' }, cliOpts);
    assert.equal(args[args.indexOf('--effort') + 1], 'max');
  }
  const { args } = buildCommand(store.agent(ctoId), cliOpts);
  assert.ok(args.includes('model_reasoning_effort="medium"'));
  assert.ok(args.includes('gpt-6.3-astra'));
});

test('Đọc danh sách model của Antigravity từ lệnh agy models', () => {
  const out = 'Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-medium\tClaude Opus 5.5 (Medium)\ngemini-4-neon-high\tTrùng\nkhông hợp lệ\tX\n';
  assert.deepEqual(parseAgyModels(out), [
    { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
    { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
  ]);
});

test('Vị trí chọn theo CLI + model: dùng lại agent rảnh, thiếu thì tạo mới, lỗi không để lại agent thừa', async (t) => {
  const hq = fixture(t), { store } = hq;
  const kit = (route, data) => command(hq, '/hq/api/' + route, data);
  const [, second] = store.db.teams;
  const count = () => store.db.agents.length;
  const before = count();

  // Chưa có agent Claude Sonnet nào: tạo mới, đặt tên theo model
  assert.equal((await kit('teams/positions', { teamId: second.id, role: 'dev', title: 'Dev 1', kind: 'claude', model: 'claude-sonnet-5-5', effort: 'high' })).code, 200);
  const dev1 = second.positions.find((p) => p.title === 'Dev 1');
  const sonnet = store.agent(dev1.agentId);
  assert.deepEqual([sonnet.kind, sonnet.model, sonnet.name, sonnet.teamOnly], ['claude', 'claude-sonnet-5-5', 'Claude Sonnet 5.5', true]);
  assert.equal(dev1.effort, 'high');
  assert.equal(count(), before + 1);

  // Lưu lại vị trí với cùng CLI + model: giữ nguyên agent
  assert.equal((await kit('teams/positions', { ...dev1, teamId: second.id, kind: 'claude', model: 'claude-sonnet-5-5' })).code, 200);
  assert.equal(dev1.agentId, sonnet.id);
  assert.equal(count(), before + 1);

  // Vị trí thứ hai cùng model trong cùng phòng ban: Sonnet đã có chỗ nên tạo "Claude Sonnet 2"
  assert.equal((await kit('teams/positions', { teamId: second.id, role: 'tester', title: 'QA', kind: 'claude', model: 'claude-sonnet-5-5' })).code, 200);
  assert.equal(store.agent(second.positions.find((p) => p.title === 'QA').agentId).name, 'Claude Sonnet 5.5 2');

  // Agent Codex có sẵn (model mặc định) được dùng lại thay vì tạo thêm
  const n = count();
  assert.equal((await kit('teams/positions', { teamId: second.id, role: 'devops', title: 'Ops', kind: 'codex', model: '' })).code, 200);
  assert.equal(second.positions.find((p) => p.title === 'Ops').agentId, 'codex');
  assert.equal(count(), n);

  // Để trống agent
  assert.equal((await kit('teams/positions', { ...dev1, teamId: second.id, kind: '' })).code, 200);
  assert.equal(dev1.agentId, '');

  // Lỗi (Tech Lead thứ hai, CLI lạ) thì không tạo agent
  assert.equal((await kit('teams/positions', { teamId: second.id, role: 'lead', title: 'Lead 2', kind: 'claude', model: 'claude-haiku-5-5' })).code, 400);
  assert.equal((await kit('teams/positions', { teamId: second.id, role: 'dev', kind: 'khac' })).code, 400);
  assert.equal(count(), n);
});

test('Chọn bản Codex mới nhất: bản chính thức xếp trên bản alpha cùng số', () => {
  assert.deepEqual(cliVersion('codex-cli 0.177.1'), [0, 177, 1, 1]);
  assert.deepEqual(cliVersion('codex-cli 0.177.0-alpha.2.1'), [0, 177, 0, 0]);
  assert.deepEqual(cliVersion('không có số'), [0, 0, 0, 0]);
});

test('Dự án làm trực tiếp: agent sửa thẳng thư mục, không git, không worktree, mỗi lúc một agent', { timeout: 20000 }, async (t) => {
  const hq = fixture(t), { store, dir } = hq;
  const kit = (route, data) => command(hq, '/hq/api/' + route, data);
  const folder = path.join(dir, 'botpage-thu');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'index.html'), '<h1>cũ</h1>');
  // agent giả: đọc lời dặn, tạo đúng file được giao ngay trong thư mục làm việc rồi báo xong
  const fake = writeAgent(dir, 'fake-agent', `
    const input = await readPrompt();
    const name = /Tạo ([a-z]+\\.txt)/.exec(input)?.[1];
    if (!name) throw new Error('Thiếu tên tệp được giao');
    await delay(300);
    fs.writeFileSync(name, ticket + '\\n');
    emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Đã ghi tệp được giao.' } });
    emit({ type: 'turn.completed' });
  `);
  Object.assign(store.db.settings, { bins: { codex: fake }, maxConcurrent: 3 });
  store.db.agents.push({ ...store.agent('codex'), id: 'codex2', name: 'Codex 2' });
  const { project } = await kit('projects', { name: 'Thử trực tiếp', repoPath: folder, workMode: 'direct' });
  assert.equal(project.workMode, 'direct');
  const a = await kit('command', { projectId: project.id, to: 'codex', title: 'Tạo c.txt', body: 'ghi c' });
  const b = await kit('command', { projectId: project.id, to: 'codex2', title: 'Tạo d.txt', body: 'ghi d' });
  store.db.settings.autoRun = true;
  hq.engine.kick();
  for (let i = 0; i < 200 && [a, b].some((x) => store.ticket(x.ticket.id).status !== 'done'); i++) await delay(50);
  for (const x of [a, b]) {
    const done = store.ticket(x.ticket.id);
    assert.equal(done.status, 'done', JSON.stringify(done.notes));
    assert.equal(done.merged, true);
    assert.equal(done.branch, '');
    assert.equal(done.worktree, '');
  }
  assert.ok(fs.existsSync(path.join(folder, 'c.txt')), 'file được tạo ngay trong thư mục dự án');
  assert.ok(fs.existsSync(path.join(folder, 'd.txt')));
  assert.equal(fs.existsSync(path.join(folder, '.git')), false, 'không khởi tạo git');
  const worktrees = path.join(dir, 'hq', 'worktrees');
  assert.equal(fs.existsSync(worktrees) ? fs.readdirSync(worktrees).length : 0, 0, 'không tạo worktree');
  const [r1, r2] = store.db.runs.filter((r) => r.projectId === project.id).sort((x, y) => x.startedAt - y.startedAt);
  assert.ok(r1.endedAt <= r2.startedAt, 'hai agent không làm cùng lúc trong một thư mục');
  assert.match((await kit('tickets/action', { id: a.ticket.id, op: 'merge' })).error, /trực tiếp/);
});

test('Hết hạn mức của CLI: không chạy lại ngay, ticket dừng và CEO được báo', { timeout: 15000 }, async (t) => {
  const hq = fixture(t), { store, dir } = hq;
  const kit = (route, data) => command(hq, '/hq/api/' + route, data);
  const folder = path.join(dir, 'quota');
  fs.mkdirSync(folder);
  const fake = writeAgent(dir, 'fake-quota', `
    await readPrompt();
    const message = "You've hit your 5-hour limit · resets 10am";
    console.error(message);
    emit({ type: 'result', is_error: true, result: message });
    process.exitCode = 1;
  `);
  Object.assign(store.db.settings, { bins: { codex: fake } });
  const { project } = await kit('projects', { name: 'Quota', repoPath: folder, workMode: 'direct' });
  const { ticket } = await kit('command', { projectId: project.id, to: 'codex', title: 'Việc thử', body: 'x' });
  store.db.settings.autoRun = true;
  hq.engine.kick();
  for (let i = 0; i < 100 && store.ticket(ticket.id).status !== 'blocked'; i++) await delay(50);
  const done = store.ticket(ticket.id);
  assert.equal(done.status, 'blocked');
  assert.equal(store.db.runs.filter((r) => r.ticketId === ticket.id).length, 1, 'chỉ chạy một lần');
  assert.ok(done.notes.some((n) => n.kind === 'quota'));
  assert.ok(store.db.messages.some((m) => m.to === 'commander' && /hết hạn mức/.test(m.body)));
});
