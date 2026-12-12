import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createHq } from '../server/hq/api.mjs';
import { normalizeUsage, isOut, pickBackup, ensureStandby, budgetBrief, kindOrder } from '../server/hq/budget.mjs';
import { createParser } from '../server/hq/adapters.mjs';
import { projectRoster } from '../server/hq/organization.mjs';
import { isolateHqTests } from './fake-agent.mjs';

isolateHqTests();

const NOW = Date.now(), HOUR = 3600e3;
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

function writeAgent(file, body) {
  fs.writeFileSync(file, `#!/usr/bin/env node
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
${body}
`, { mode: 0o755 });
  return file;
}

function setup(t, raw) {
  const dir = fs.mkdtempSync(path.resolve('hq-budget-'));
  const hq = createHq({ dataDir: dir, port: 0, isLoopback: () => true, usage: () => raw });
  hq.store.db.settings.autoRun = false;
  t.after(() => { hq.store.db.settings.autoRun = false; hq.store.flush(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = (route, body) => new Promise((resolve) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.headers = { 'x-hq': '1' }; req.method = body ? 'POST' : 'GET';
    hq.handle(req, { writeHead(code) { this.code = code; return this; }, end(data) { resolve({ code: this.code, ...JSON.parse(data) }); } }, new URL(route, 'http://localhost'));
  });
  return { hq, dir, call };
}

test('Việc của người hết hạn mức tự chuyển cho Nhóm dự phòng trước khi chạy; việc khẩn cấp có ưu tiên cao', { timeout: 15000 }, async (t) => {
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
  const fake = writeAgent(path.join(dir, 'fake.cjs'), 'process.stdin.resume();\nsetTimeout(() => {}, 5000);');
  hq.store.db.settings.bins = { claude: fake, codex: fake, agy: fake };
  hq.store.db.settings.autoRun = true;
  hq.engine.kick();
  for (let i = 0; i < 60 && hq.store.ticket(ticket.id).assignee === 'opus-dev'; i++) await delay(50);
  const moved = hq.store.ticket(ticket.id);
  hq.store.db.settings.autoRun = false;
  for (const r of hq.engine.live.keys()) hq.engine.stopRun(r);
  assert.notEqual(moved.assignee, 'opus-dev', 'Opus (Claude 99%) không nhận việc');
  assert.equal(hq.store.agent(moved.assignee).kind, 'codex');
  assert.ok(moved.notes.some((n) => n.kind === 'reroute'));
  const state = await call('/hq/api/state');
  assert.equal(state.quota.usage.claude.pct, 99);
  assert.deepEqual(state.quota.order, ['codex', 'agy', 'claude']);
  await delay(300);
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

async function runFixture(t, { raw, standby, script }) {
  const { hq, dir, call } = setup(t, raw);
  const db = hq.store.db;
  const repo = path.join(dir, 'repo'), bin = writeAgent(path.join(dir, 'fake.cjs'), script);
  fs.mkdirSync(repo);
  Object.assign(db.settings, { maxConcurrent: 1, bins: { claude: bin, agy: bin, codex: bin } });
  const teamId = db.teams[0].id;
  if (standby) ensureStandby(db);
  db.projects.push({ id: 'p', name: 'Fixture', workMode: 'direct', repoPath: repo, teamId });
  const ticket = hq.engine.createTicket({ projectId: 'p', assignee: 'opus-dev', title: 'Thử quota' });
  db.settings.autoRun = true;
  hq.engine.kick();
  for (let i = 0; i < 200 && (ticket.lock || !['blocked', 'done'].includes(ticket.status)); i++) await delay(25);
  db.settings.autoRun = false;
  return { hq, ticket, call, runs: db.runs.filter((r) => r.ticketId === ticket.id) };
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
    const raw = { ai: { codex: { now: 'x', list: [{ id: 'x', until }] }, ag: { now: 'x', list: [{ id: 'x', until }] } } };
    const { hq, dir, call } = setup(t, raw);
    const db = hq.store.db;
    const team = db.teams[0];
    if (legacy) team.description = 'Chỉ dùng Codex và Antigravity để tiết kiệm token Claude.';
    ensureStandby(db);
    const bin = writeAgent(path.join(dir, 'fixture.cjs'), 'process.exit(1);');
    Object.assign(db.settings, { tokenOrder: ['claude', 'agy'], bins: { claude: bin, agy: bin, codex: bin } });
    const { project } = await call('/hq/api/projects', {
      name: 'Giới hạn CLI', repoPath: dir, teamId: team.id, workMode: 'direct', ...(legacy ? {} : { allowedKinds: ['codex', 'agy'] }),
    });
    const assign = assignee => hq.engine.createTicket({ projectId: project.id, title: 'Kiểm tra', assignee });
    assert.throws(() => assign('opus-dev'), /quyền/);
    const dev = db.agents.find(a => a.standby && a.kind === 'codex' && a.role === 'dev');
    const ticket = assign(dev.id);
    db.settings.autoRun = true;
    hq.engine.kick();
    for (let i = 0; i < 100 && ticket.status !== 'blocked'; i++) await delay(20);
    assert.equal(ticket.status, 'blocked');
    assert.equal(ticket.notes.at(-1).kind, 'quota');
    assert.equal(ticket.assignee, dev.id);
    assert.equal(db.runs.length, 0);
  });
}
