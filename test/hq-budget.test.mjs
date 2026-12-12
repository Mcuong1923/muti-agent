import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createHq } from '../server/hq/api.mjs';
import { normalizeUsage, quotaPool, isOut, pickBackup, ensureStandby, budgetBrief, kindOrder } from '../server/hq/budget.mjs';
import { createParser } from '../server/hq/adapters.mjs';
import { projectRoster } from '../server/hq/organization.mjs';
import { isolateHqFixtures, writeAgent } from './hq-fixture.mjs';

isolateHqFixtures();

const NOW = Date.now(), HOUR = 3600e3;
const gemini = { id: 'gemini', kind: 'agy', model: 'gemini-4-neon-high', role: 'dev' };
const opus = { id: 'agy-opus', kind: 'agy', model: 'claude-opus-5-5-high', role: 'dev' };

function agUsage(rows, until = NOW + HOUR) {
  return { ai: { ag: { now: 'g', list: [{ id: 'g', rows, until }] } } };
}
const RAW = {
  claude: { windows: [{ key: 'session', label: '5 giờ', pct: 99, resetsAt: NOW + 2 * HOUR }, { key: 'weekly', label: 'Tuần', pct: 30, resetsAt: NOW + 90 * HOUR }] },
  ai: {
    codex: { now: 'a', list: [{ id: 'a', label: 'pro', windows: [{ key: 'session', pct: 12, resetsAt: NOW + HOUR }, { key: 'weekly', pct: 40, resetsAt: NOW + 50 * HOUR }] }] },
    ag: { now: 'g', list: [{ id: 'g', label: 'g1', rows: [{ key: 'Gemini', label: 'Gemini', pct: 20, resetsAt: NOW + HOUR }] }] },
  },
};

test('Đọc hạn mức của cả Claude, Codex, Antigravity về một dạng; tài khoản gần cạn coi như hết', () => {
  const u = normalizeUsage(RAW, NOW);
  assert.equal(u.claude.pct, 99);
  assert.ok(isOut(u, {}, 'claude', NOW), 'Claude 99% coi như hết');
  assert.equal(u.codex.pct, 40);
  assert.deepEqual(u.codex.windows.map((w) => w.label), ['5 giờ', 'Tuần']);
  assert.equal(u.agy.pct, 20);
  assert.equal(isOut(u, {}, 'codex', NOW), false);
  assert.equal(isOut(u, { codex: NOW + 1000 }, 'codex', NOW), true, 'CLI vừa báo hết thì coi như hết');
  assert.deepEqual(kindOrder({}), ['codex', 'agy', 'claude']);
  const brief = budgetBrief(u, {}, {}, NOW);
  assert.match(brief, /Codex → Antigravity → Claude Code/);
  assert.match(brief, /Claude Code: HẾT hạn mức/);
  assert.deepEqual(normalizeUsage(null, NOW).codex.windows, [], 'không có dữ liệu thì không lỗi');
});

test('Gemini cạn vẫn chọn được Claude/GPT của Antigravity làm dự phòng', () => {
  const usage = normalizeUsage(agUsage([
    { key: 'Gemini 5h', pct: 100, resetsAt: NOW + HOUR },
    { label: 'Claude and GPT models', pct: 0, resetsAt: NOW + 2 * HOUR },
  ]), NOW);
  assert.equal(quotaPool({ kind: 'agy' }), 'agy:gemini');
  assert.equal(quotaPool(opus), 'agy:claude');
  assert.equal(quotaPool({ kind: 'agy', model: 'gpt-oss-120b' }), 'agy:claude');
  assert.equal(quotaPool({ kind: 'codex', model: 'gpt-6.3-astra' }), 'codex');
  assert.equal(quotaPool({ ...opus, kind: 'claude' }), 'claude');
  assert.ok(isOut(usage, {}, gemini, NOW));
  assert.equal(isOut(usage, {}, opus, NOW), false);
  assert.equal(usage.agy.until, 0);
  const brief = budgetBrief(usage, {}, {}, NOW, ['agy']);
  assert.match(brief, /^Antigravity \(Gemini\): HẾT hạn mức/m);
  assert.match(brief, /^Antigravity \(Claude\+GPT\): đã dùng 0%/m);
  const agents = [{ ...gemini, id: 'gemini-2' }, opus];
  const team = { standby: true, positions: agents.map(a => ({ role: a.role, agentId: a.id })) };
  const db = { agents, teams: [team] };
  assert.equal(pickBackup(db, gemini, usage, {}, NOW).agent.id, opus.id);
  const marks = { agy: NOW + 2 * HOUR };
  assert.equal(pickBackup(db, gemini, usage, marks, NOW), null);
  for (const agent of [gemini, opus]) {
    assert.ok(isOut(usage, marks, agent, NOW));
    assert.equal(isOut(usage, marks, agent, marks.agy), false);
  }
});

test('Hàng thiếu họ, thiếu số liệu hay đã đặt lại không khóa nhóm Antigravity', () => {
  const usage = normalizeUsage(agUsage([
    { label: 'Khác', pct: 100 }, { key: 'Gemini', pct: null },
    { key: 'Gemini', pct: 100, resetsAt: NOW }, { key: 'gpt-oss', pct: 98 },
  ]), NOW);
  assert.equal(usage['agy:gemini'].known, false);
  assert.equal(isOut(usage, {}, gemini, NOW), false);
  assert.ok(isOut(usage, {}, opus, NOW));
  assert.match(budgetBrief(usage, {}, {}, NOW), /^Antigravity \(Gemini\): chưa đọc được$/m);
  for (const agent of [gemini, opus]) {
    assert.equal(isOut(normalizeUsage(agUsage([]), NOW), {}, agent, NOW), false);
  }
});

test('Nhóm dự phòng: tạo một lần, có đủ 3 CLI; người thay cùng vai trò, khác CLI, theo thứ tự Codex → Antigravity → Claude', () => {
  const db = { teams: [], agents: [], settings: {} };
  const team = ensureStandby(db);
  ensureStandby(db);
  assert.equal(db.teams.length, 1);
  assert.ok(team.standby);
  assert.deepEqual(new Set(db.agents.map((a) => a.kind)), new Set(['codex', 'agy', 'claude']));
  const u = normalizeUsage(RAW, NOW);
  const opus = { id: 'opus', name: 'Opus', kind: 'claude', role: 'dev' };
  assert.equal(pickBackup(db, opus, u, {}, NOW).agent.kind, 'codex', 'Claude hết → Codex trước');
  assert.equal(pickBackup(db, opus, u, { codex: NOW + HOUR }, NOW).agent.kind, 'agy', 'Codex cũng hết → Antigravity');
  db.settings.tokenOrder = ['constructor', 'agy', 'agy'];
  assert.deepEqual(kindOrder(db.settings), ['agy', 'codex', 'claude']);
  assert.equal(pickBackup(db, opus, u, {}, NOW).agent.kind, 'agy');
  assert.equal(pickBackup(db, opus, u, {}, NOW, (a) => a.kind !== 'agy').agent.kind, 'codex');
  const qa = { id: 'qa', name: 'QA', kind: 'agy', role: 'tester' };
  const b = pickBackup(db, qa, u, {}, NOW);
  assert.equal(b.position.role, 'tester');
  assert.equal(b.agent.kind, 'codex');
  assert.equal(pickBackup(db, opus, u, { codex: NOW + HOUR, agy: NOW + HOUR }, NOW), null, 'không còn CLI nào thì không chuyển');
});

const FIXTURE_TIMEOUT_MS = process.platform === 'win32' ? 60_000 : 20_000;
const TERMINAL_STATUSES = new Set(['blocked', 'done']);

function describeTicketState(hq, ticket) {
  const runs = hq.store.db.runs
    .filter((r) => r.ticketId === ticket.id)
    .map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      exitCode: r.exitCode ?? null,
      stopReason: r.stopReason?.cause || null,
      summary: r.summary,
    }));
  const live = [...hq.engine.live.entries()].map(([id, entry]) => ({
    id,
    ticketId: entry.ticket.id,
    finishing: Boolean(entry.finishing),
    processExited: Boolean(entry.processExited),
  }));
  return JSON.stringify({
    ticket: {
      id: ticket.id,
      status: ticket.status,
      lock: ticket.lock,
      assignee: ticket.assignee,
      b2Count: ticket.b2Count || 0,
      attempts: ticket.attempts || 0,
      windowsJob: ticket.windowsJob || null,
    },
    autoRun: hq.store.db.settings.autoRun,
    runs,
    live,
    notes: (ticket.notes || []).slice(-6),
  });
}

async function waitUntil(check, { timeoutMs = FIXTURE_TIMEOUT_MS, intervalMs = 25, label = 'điều kiện', describe = () => '' } = {}) {
  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  while (!check()) {
    if (Date.now() >= deadline) {
      const detail = describe();
      throw new Error(`Quá hạn chờ ${label} sau ${Date.now() - startedAt}ms (giới hạn ${timeoutMs}ms)${detail ? `: ${detail}` : ''}`);
    }
    await delay(intervalMs);
  }
}

function setup(t, raw) {
  const dir = fs.mkdtempSync(path.resolve('hq-budget-'));
  const hq = createHq({ dataDir: dir, port: 0, isLoopback: () => true, usage: () => raw });
  hq.store.db.settings.autoRun = false;
  t.after(() => {
    hq.store.db.settings.autoRun = false;
    return hq.engine.shutdown();
  });
  const call = (route, body) => new Promise((resolve) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.headers = { 'x-hq': '1' }; req.method = body ? 'POST' : 'GET';
    hq.handle(req, { writeHead(code) { this.code = code; return this; }, end(data) { resolve({ code: this.code, ...JSON.parse(data) }); } }, new URL(route, 'http://localhost'));
  });
  return { hq, dir, call };
}

test('Việc của người hết hạn mức tự chuyển cho Nhóm dự phòng trước khi chạy; việc khẩn cấp có ưu tiên cao', { timeout: process.platform === 'win32' ? 60_000 : 15_000 }, async (t) => {
  const { hq, dir, call } = setup(t, RAW);
  assert.equal((await call('/hq/api/teams/standby', {})).code, 200);
  const folder = path.join(dir, 'p'); fs.mkdirSync(folder);
  const [team] = hq.store.db.teams;
  const { project } = await call('/hq/api/projects', { name: 'P', repoPath: folder, teamId: team.id, workMode: 'direct' });
  const roster = projectRoster(hq.store.db, hq.store.project(project.id));
  assert.ok(roster.some((a) => a.standby && a.kind === 'codex'), 'nhóm dự phòng có trong đội của dự án');

  const { ticket } = await call('/hq/api/chat/send', { channel: `p:${project.id}`, text: 'Sửa gấp trang lỗi', to: 'opus-dev', mode: 'task', urgent: true });
  assert.equal(ticket.priority, 10);
  assert.match(ticket.title, /^🔥/);
  const fake = writeAgent(dir, 'fake', "fs.writeFileSync('ready', '');\nsetInterval(() => {}, 1000);");
  hq.store.db.settings.bins = { claude: fake, codex: fake, agy: fake };
  const ready = path.join(folder, 'ready');
  hq.store.db.settings.autoRun = true;
  try {
    hq.engine.kick();
    await waitUntil(() => fs.existsSync(ready), {
      timeoutMs: FIXTURE_TIMEOUT_MS,
      intervalMs: 50,
      label: 'fixture ghi tệp ready',
      describe: () => describeTicketState(hq, hq.store.ticket(ticket.id)),
    });
  } finally {
    hq.store.db.settings.autoRun = false;
  }
  const moved = hq.store.ticket(ticket.id);
  assert.notEqual(moved.assignee, 'opus-dev', 'Opus (Claude 99%) không nhận việc');
  assert.equal(hq.store.agent(moved.assignee).kind, 'codex');
  assert.ok(moved.notes.some((n) => n.kind === 'reroute'));
  assert.ok(fs.existsSync(ready), JSON.stringify(moved.notes));
  const state = await call('/hq/api/state');
  assert.equal(state.quota.usage.claude.pct, 99);
  assert.deepEqual(state.quota.order, ['codex', 'agy', 'claude']);

  const stopped = moved.lock;
  await hq.engine.shutdown();
  assert.equal(hq.engine.live.size, 0);
  assert.equal(moved.lock, null);
  assert.match(fs.readFileSync(path.join(hq.engine.runsDir, `${stopped}.log`), 'utf8'), /### EXIT /);
  const db = JSON.parse(fs.readFileSync(path.join(dir, 'hq', 'db.json'), 'utf8'));
  assert.equal(db.runs.find(r => r.id === stopped).status, 'stopped');
  assert.equal(db.tickets.find(t => t.id === moved.id).lock, null);
  assert.ok(!fs.readdirSync(path.join(dir, 'hq')).some(file => /^db\.json\..+\.tmp$/.test(file)));
});

test('Codex và Antigravity chỉ dùng số liệu của tài khoản đang hoạt động', () => {
  for (const [tool, kind, field] of [['codex', 'codex', 'windows'], ['ag', 'agy', 'rows']]) {
    const list = [null, { id: 'old', [field]: [{ pct: 100 }] }, { id: 'new', email: 'new@example.test', [field]: [{ pct: 0 }] }];
    const read = (now) => normalizeUsage({ ai: { [tool]: { list, now } } }, NOW)[kind];
    assert.equal(read('new').account, 'new@example.test');
    assert.equal(read('new').pct, 0);
    assert.equal(read('old').pct, 100);
    for (const id of [null, 'missing']) {
      assert.equal(read(id).known, false);
      assert.equal(read(id).until, 0);
    }
  }
});

test('Phân biệt số 0 với dữ liệu thiếu, bỏ cửa sổ hết hạn và giới hạn phần trăm trong 0–100', () => {
  const windows = [null, {}, ...[null, '', ' ', false, 'abc', Infinity, -2, 0, '84.5', 101].map((pct) => ({ pct })),
    { pct: 30, resetsAt: NOW }];
  assert.deepEqual(normalizeUsage({ claude: { windows } }, NOW).claude.windows.map((w) => w.pct), [0, 0, 84.5, 100]);
  const expired = normalizeUsage({ claude: { until: NOW } }, NOW).claude;
  assert.equal(expired.known, false);
  assert.equal(expired.pct, null);
  const blocked = normalizeUsage({ claude: { until: NOW + HOUR } }, NOW).claude;
  assert.equal(blocked.known, true);
  assert.equal(blocked.until, NOW + HOUR);
});

test('Ngưỡng hết hạn mức là 97% và phải đợi tất cả cửa sổ cạn đặt lại', () => {
  const read = (five, seven) => normalizeUsage({ claude: { five, seven } }, NOW);
  assert.equal(isOut(read({ pct: 96.9 }), {}, 'claude', NOW), false);
  assert.equal(read({ pct: 97 }).claude.until, NOW + HOUR);
  const usage = read({ pct: 100, resetsAt: NOW + HOUR }, { pct: 97, resetsAt: NOW + 2 * HOUR });
  assert.deepEqual(usage.claude.windows.map((w) => w.label), ['5 giờ', 'Tuần']);
  assert.equal(usage.claude.until, NOW + 2 * HOUR);
  assert.equal(isOut(usage, {}, 'claude', NOW + 2 * HOUR - 1), true);
  assert.equal(isOut(usage, {}, 'claude', NOW + 2 * HOUR), false);
  const end = NOW + 3 * HOUR;
  const label = new Date(end).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
  assert.ok(budgetBrief(usage, { claude: end }, {}, NOW).includes('Claude Code: HẾT hạn mức (đặt lại ' + label + ')'));
});

async function runFixture(t, { raw, standby, script, timeoutMs = FIXTURE_TIMEOUT_MS }) {
  const { hq, dir, call } = setup(t, raw);
  const db = hq.store.db;
  const repo = path.join(dir, 'repo'), bin = writeAgent(dir, 'fake', script);
  fs.mkdirSync(repo);
  Object.assign(db.settings, { maxConcurrent: 1, bins: { claude: bin, agy: bin, codex: bin } });
  const teamId = db.teams[0].id;
  if (standby) ensureStandby(db);
  db.projects.push({ id: 'p', name: 'Fixture', workMode: 'direct', repoPath: repo, teamId });
  const ticket = hq.engine.createTicket({ projectId: 'p', assignee: 'opus-dev', title: 'Thử quota' });
  const isSettled = () => TERMINAL_STATUSES.has(ticket.status)
    && !ticket.lock
    && !ticket.windowsJob
    && ![...hq.engine.live.values()].some((entry) => entry.ticket.id === ticket.id)
    && db.runs.filter((r) => r.ticketId === ticket.id).every((r) => r.status !== 'running');
  db.settings.autoRun = true;
  try {
    hq.engine.kick();
    await waitUntil(isSettled, {
      timeoutMs,
      label: `ticket ${ticket.id} đạt trạng thái cuối và nhả khóa`,
      describe: () => describeTicketState(hq, ticket),
    });
  } finally {
    db.settings.autoRun = false;
  }
  return { hq, ticket, call, runs: db.runs.filter((r) => r.ticketId === ticket.id) };
}

for (const source of ['đồng hồ', 'lỗi 429']) {
  test('Chạy được Opus cùng CLI khi Gemini cạn theo ' + source, async t => {
    const raw = source === 'đồng hồ' ? agUsage([{ label: 'Gemini models', pct: 100 }]) : null;
    const { hq, dir } = setup(t, raw);
    const db = hq.store.db;
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(repo);
    db.projects.push({ id: 'p', name: 'Fixture', repoPath: repo, workMode: 'direct', allowedKinds: ['agy'] });
    const base = hq.store.agent('antigravity');
    Object.assign(base, { model: gemini.model });
    db.agents.push({ ...base, ...opus });
    db.settings.bins = { agy: writeAgent(dir, 'agy', `
      await readPrompt();
      if (process.env.HQ_AGENT === 'antigravity') {
        emit({event:'result', result:{status:'ERROR', error:{code:429, message:'Quota exhausted'}}});
      } else {
        emit({event:'result', result:{status:'SUCCESS', response:'Đã xong'}});
      }
    `) };
    const create = assignee => hq.engine.createTicket({ projectId: 'p', assignee, title: 'Tách nhóm hạn mức' });
    const first = create(base.id);
    db.settings.autoRun = true;
    hq.engine.kick();
    const settled = ticket => waitUntil(() => !ticket.lock && TERMINAL_STATUSES.has(ticket.status), {
      describe: () => describeTicketState(hq, ticket),
    });
    await settled(first);
    if (source === 'đồng hồ') {
      assert.equal(first.status, 'blocked');
      assert.equal(db.runs.length, 0);
      const second = create(opus.id);
      await settled(second);
      assert.equal(second.status, 'done');
      assert.deepEqual(db.runs.map(r => r.model), [opus.model]);
    } else {
      assert.equal(first.status, 'done');
      assert.deepEqual(db.runs.map(r => r.model), [gemini.model, opus.model]);
      const { outMarks } = hq.engine.quota();
      assert.deepEqual(Object.keys(outMarks), ['agy:gemini']);
      assert.ok(outMarks['agy:gemini'] > Date.now());
    }
  });
}

test('Quota trước lượt và thiếu người thay: không mở CLI', async (t) => {
  const { ticket, runs } = await runFixture(t, { raw: RAW, script: 'process.exit(1);' });
  assert.equal(ticket.status, 'blocked');
  assert.equal(runs.length, 0);
  assert.equal(ticket.notes.at(-1).kind, 'quota');
});

test('Sự kiện rejected giữa lượt chuyển sang Codex và đánh dấu đúng giờ reset', async (t) => {
  const reset = Math.floor(Date.now() / 1000) + 600;
  const event = JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: reset } });
  const { hq, ticket, runs } = await runFixture(t, {
    standby: true,
    script: `process.stdin.resume();
process.stdin.on('end', () => {
  if (process.argv[2] === 'exec') {
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Xong' } }));
  } else {
    console.log(${JSON.stringify(event)});
  }
});`,
  });
  assert.equal(ticket.status, 'done');
  assert.equal(hq.store.agent(ticket.assignee).kind, 'codex');
  assert.equal(runs.length, 2);
  assert.equal(hq.engine.quota().outMarks.claude, reset * 1000);
});

test('CLI từ chối cấu hình model/effort: chỉ chạy một lần và không đánh dấu quota', async (t) => {
  const { hq, ticket, runs } = await runFixture(t, {
    script: `process.stdin.resume();
process.stdin.on('end', () => {
  console.error('error: invalid model selection: --model conflicts with --effort');
  process.exitCode = 2;
});`,
  });
  assert.equal(ticket.status, 'blocked');
  assert.equal(runs.length, 1);
  assert.deepEqual(hq.engine.quota().outMarks, {});
  assert.match(ticket.notes.at(-1).text, /invalid model selection/);
});

test('Cảnh báo 97% giữ lượt hiện tại và không lấy trạng thái overage làm trạng thái tài khoản', () => {
  const parse = createParser('claude');
  const event = (status, utilization) => parse(JSON.stringify({ type: 'rate_limit_event',
    rate_limit_info: { status, utilization, resetsAt: 1800000000, overageStatus: 'rejected' } }));
  assert.deepEqual(event('allowed_warning', 0.9), []);
  assert.deepEqual(event('allowed', 0.1), []);
  assert.deepEqual(event('allowed_warning', 0.97), [{ t: 'quota', rejected: false, resetsAt: 1800000000000 }]);
});

test('Quota từ stderr chặn sau một lượt; lỗi tạm thời vẫn được thử lại', async (t) => {
  for (const [reason, count] of [['Individual quota reached', 1], ['Connection lost', 2]]) {
    await t.test(reason, async (sub) => {
      const { hq, ticket, runs } = await runFixture(sub, {
        script: `process.stdin.resume();
process.stdin.on('end', () => {
  console.error(${JSON.stringify(reason)});
  process.exitCode = 1;
});`,
      });
      assert.equal(ticket.status, 'blocked');
      assert.equal(runs.length, count);
      assert.equal(hq.engine.quota().outMarks.claude > Date.now(), count === 1);
    });
  }
});

for (const legacy of [false, true]) {
  test('Fallback tôn trọng hạn chế CLI ' + (legacy ? 'của đội hiện có' : 'qua API dự án'), async t => {
    const until = NOW + HOUR;
    const raw = agUsage([{ label: 'Gemini', pct: 100, resetsAt: until }]);
    raw.ai.codex = { now: 'x', list: [{ id: 'x', until }] };
    const { hq, dir, call } = setup(t, raw);
    const db = hq.store.db;
    const team = db.teams[0];
    if (legacy) team.description = 'Chỉ dùng Codex và Antigravity để tiết kiệm token Claude.';
    ensureStandby(db);
    const bin = writeAgent(dir, 'fixture', 'process.exit(1);');
    Object.assign(db.settings, { tokenOrder: ['claude', 'agy'], bins: { claude: bin, agy: bin, codex: bin } });
    const { project } = await call('/hq/api/projects', {
      name: 'Giới hạn CLI', repoPath: dir, teamId: team.id, workMode: 'direct', ...(legacy ? {} : { allowedKinds: ['codex', 'agy'] }),
    });
    const assign = assignee => hq.engine.createTicket({ projectId: project.id, title: 'Kiểm tra', assignee });
    assert.throws(() => assign('opus-dev'), /quyền/);
    const dev = db.agents.find(a => a.standby && a.kind === 'codex' && a.role === 'dev');
    const ticket = assign(dev.id);
    db.settings.autoRun = true;
    try {
      hq.engine.kick();
      await waitUntil(() => ticket.status === 'blocked' && !ticket.lock, {
        timeoutMs: FIXTURE_TIMEOUT_MS,
        intervalMs: 20,
        label: `ticket ${ticket.id} bị chặn do hết hạn mức`,
        describe: () => describeTicketState(hq, ticket),
      });
    } finally {
      db.settings.autoRun = false;
    }
    assert.equal(ticket.status, 'blocked');
    assert.equal(ticket.notes.at(-1).kind, 'quota');
    assert.equal(ticket.assignee, dev.id);
    assert.equal(db.runs.length, 0);
  });
}
