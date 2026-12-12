import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createHq } from '../server/hq/api.mjs';
import { createEngine } from '../server/hq/engine.mjs';
import { createAccounts } from '../server/hq/accounts.mjs';
import { createStore } from '../server/hq/store.mjs';
import { isolateHqFixtures, waitForFixture } from './hq-fixture.mjs';

isolateHqFixtures();
const fakeSecret = ['t123', 'fixture', 'private'].join('-');

// Hàm này chạy trong tiến trình CLI giả, từ probe đăng nhập/RPC đến lượt làm việc.
async function fakeCli(root) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { createInterface } = await import('node:readline');
  const { setTimeout: sleep } = await import('node:timers/promises');
  if (!fs.realpathSync('.').startsWith(root + path.sep)) throw new Error('CLI chạy ngoài fixture');
  const e = process.env;
  const args = process.argv.slice(2);
  const emit = data => console.log(JSON.stringify(data));
  if (args.includes('models')) return;
  if (args.includes('login') || args.includes('auth')) {
    if (args.includes('--status')) return;
    if (args.includes('auth')) return emit({ configDirectory: e.CLAUDE_CONFIG_DIR, authMethod: 'claude.ai', loggedIn: true });
    console.log('Logged in using ChatGPT');
    return;
  }
  if (args.includes('app-server')) {
    const { email, pct, resetsAt } = JSON.parse(fs.readFileSync(path.join(e.CODEX_HOME, 'quota.json')));
    for await (const line of createInterface({ input: process.stdin })) {
      const { id } = JSON.parse(line);
      if (!id) continue;
      const result = id === 1 ? {} : id === 2 ? { account: { type: 'chatgpt', email } }
        : { rateLimits: { primary: { usedPercent: pct, resetsAt } } };
      emit({ id, result });
    }
    return;
  }
  if (args.includes('usage')) return emit({ groups: [{ buckets: [{ id: 'Gemini', remaining_fraction: .8 }] }] });
  const agy = args.includes('--input-format');
  const claude = args.includes('--output-format') && !agy;
  const home = agy ? e.HOME : claude ? e.CLAUDE_CONFIG_DIR : e.CODEX_HOME;
  if (!home?.startsWith(root + path.sep)) throw new Error('Môi trường CLI nằm ngoài fixture');
  const account = path.basename(home);
  let prompt = '';
  for await (const line of createInterface({ input: process.stdin })) {
    if (agy) { prompt = JSON.parse(line).message.content; break; }
    prompt += line + '\n';
  }
  const record = { home, account, prompt, agent: e.HQ_AGENT, args, isolated: !e.OPENAI_API_KEY };
  const frame = path.join(root, e.HQ_RUN + '.json');
  fs.writeFileSync(frame + '.tmp', JSON.stringify(record));
  fs.renameSync(frame + '.tmp', frame);
  const control = path.join(root, e.HQ_TICKET + '.' + account);
  const deadline = Date.now() + 30_000;
  while (!fs.existsSync(control)) {
    if (Date.now() > deadline) throw new Error('Thiếu tín hiệu fixture');
    await sleep(15);
  }
  const outcome = fs.readFileSync(control, 'utf8');
  if (agy && outcome === 'third-party' && e.HQ_AGENT === 'opus') {
    process.stderr.write('ERROR Third-party quota reached. Resets in 99h27m53s.\n');
    process.exitCode = 1;
    return;
  }
  if (outcome === '429') {
    if (agy) return emit({ event: 'result', result: { status: 'ERROR', error: { code: 429, message: 'Quota exhausted' } } });
    const auth = JSON.parse(fs.readFileSync(path.join(home, 'auth.json')));
    emit({ type: 'thread.started', thread_id: 'old-account-session' });
    emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Đã xử lý bước đầu' } });
    process.stderr.write('Thông tin OAuth ' + '{"refresh_');
    await sleep(15);
    process.stderr.write('token":' + JSON.stringify(auth.tokens.refresh_token) + '}\n');
    emit({ type: 'turn.failed', error: { status: 429, message: JSON.stringify(auth.tokens) } });
    process.exitCode = 1;
    return;
  }
  if (agy) {
    emit({ event: 'step_update', step_update: { step_index: 1, step_type: 'agent_response', text_delta: 'Xong', state: 'DONE' } });
    emit({ event: 'result', result: {} });
  } else if (claude) emit({ type: 'result', subtype: 'success', result: 'Xong' });
  else emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Xong' } });
}

function fixture(t, rows, { gitOps, accountUsage, now = Date.now, allowedKinds = ['codex', 'agy'] } = {}) {
  const root = fs.mkdtempSync(path.resolve('accounts-engine-'));
  const dataDir = path.join(root, 'hq');
  const repo = path.join(root, 'project');
  const profiles = path.join(dataDir, 'accounts');
  const reset = now() + 3_600_000;
  fs.mkdirSync(repo);
  fs.mkdirSync(profiles, { recursive: true });
  const metadata = rows.map(({ id, kind = 'codex', enabled = true, maxConcurrent = 1, loggedIn = true, pct = 5 }) => {
    const home = path.join(profiles, id);
    const email = id + '@example.test';
    fs.mkdirSync(home);
    fs.writeFileSync(path.join(home, 'quota.json'), JSON.stringify({ pct, resetsAt: reset, email }));
    if (loggedIn) {
      if (kind === 'codex') {
        const claims = Buffer.from(JSON.stringify({ email })).toString('base64url');
        const tokens = { id_token: 'fixture.' + claims + '.fixture', refresh_token: fakeSecret };
        fs.writeFileSync(path.join(home, 'auth.json'), JSON.stringify({ tokens }), { mode: 0o600 });
      } else if (kind === 'agy') {
        const dir = path.join(home, '.gemini', 'antigravity-cli');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'antigravity-oauth-token'), fakeSecret, { mode: 0o600 });
      } else fs.writeFileSync(path.join(home, '.credentials.json'), '{}', { mode: 0o600 });
    }
    return { id, kind, enabled, maxConcurrent, loginState: 'idle' };
  });
  fs.writeFileSync(path.join(profiles, 'accounts.json'), JSON.stringify({ version: 1, profiles: metadata }));
  const bin = path.join(root, 'agent.mjs');
  fs.writeFileSync(bin, fakeCli.toString() + '\nawait fakeCli(' + JSON.stringify(root) + ');\n');
  let engine, store;
  if (gitOps || accountUsage) {
    store = createStore(dataDir);
    const accounts = createAccounts({ dir: dataDir, resolveBin: () => bin, now });
    engine = createEngine({ store, dataDir, port: 0, gitOps, accountUsage, now, getAccounts: () => accounts });
  } else {
    ({ engine, store } = createHq({ dataDir: root, port: 0, isLoopback: () => true }));
  }
  Object.assign(store.db.settings, { autoRun: false, bins: { codex: bin, agy: bin, claude: bin }, maxConcurrent: 1 });
  store.db.projects.push({ id: 'p', name: 'Fixture', repoPath: repo, allowedKinds, workMode: gitOps ? 'git' : 'direct' });
  t.after(() => { store.db.settings.autoRun = false; return engine.shutdown(); });
  let sequence = 0;
  const create = (extra = {}) => engine.createTicket({ projectId: 'p', title: 'Việc thử', scope: ['file-' + ++sequence], assignee: 'codex', ...extra });
  const release = (ticket, id, outcome = 'ok') => {
    const file = path.join(root, ticket.id + '.' + id);
    fs.writeFileSync(file + '.tmp', outcome);
    fs.renameSync(file + '.tmp', file);
  };
  const go = () => { store.db.settings.autoRun = true; engine.kick(); };
  const runs = ticket => store.db.runs.filter(r => r.ticketId === ticket.id);
  const turn = (ticket, index = 0) => waitForFixture(() => {
    const run = runs(ticket)[index];
    const file = run && path.join(root, run.id + '.json');
    return file && fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8'));
  }, 'CLI chưa nhận lượt ' + ticket.id + ' #' + (index + 1));
  const done = ticket => waitForFixture(() => ticket.status === 'done' && !ticket.lock, ticket.id + ' chưa hoàn thành');
  return { root, dataDir, profiles, repo, reset, engine, store, create, release, go, runs, turn, done };
}

test('Hai profile Codex chạy đồng thời cùng persona, ưu tiên quota và bỏ profile 97%, tắt hoặc đăng xuất', async t => {
  const f = fixture(t, [
    { id: 'saturated', pct: 97 }, { id: 'off', enabled: false, pct: 0 },
    { id: 'logged-out', loggedIn: false, pct: 0 }, { id: 'second', pct: 65 }, { id: 'first', pct: 10 },
  ]);
  const tickets = [f.create(), f.create(), f.create()];
  f.go();
  const [a, b] = await Promise.all(tickets.slice(0, 2).map(ticket => f.turn(ticket)));
  assert.deepEqual([a.home, b.home], ['first', 'second'].map(id => path.join(f.profiles, id)));
  assert.equal(a.agent, b.agent);
  assert.equal(tickets[2].lock, null);
  assert.equal(f.store.db.runs.length, 2);
  f.release(tickets[1], 'second');
  assert.equal((await f.turn(tickets[2])).account, 'second');
  f.release(tickets[0], 'first');
  f.release(tickets[2], 'second');
  await Promise.all(tickets.map(f.done));
});

test('429 giữ vé cho profile cùng CLI dù đang đầy, mở đầu bằng bàn giao, bỏ resume và lọc credential', async t => {
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = fakeSecret;
  t.after(() => { if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey; });
  const f = fixture(t, [{ id: 'first', pct: 2 }, { id: 'second', pct: 10 }, { id: 'backup', kind: 'agy' }]);
  const retry = f.create({ skill: 'server' }), busy = f.create();
  f.go();
  await Promise.all([f.turn(retry), f.turn(busy)]);
  f.release(retry, 'first', '429');
  await waitForFixture(() => retry.handover && !retry.lock);
  assert.equal(retry.status, 'todo');
  assert.equal(f.store.db.accountOutUntil.first, f.reset);
  assert.ok(!f.engine.quota().outMarks.codex);
  const file = retry.handover;
  const report = fs.readFileSync(file, 'utf8');
  assert.match(report, /^# Bàn giao/);
  assert.match(report, /Đã xử lý bước đầu/);
  retry.poolWaitSince = Date.now() - 600_000;
  f.engine.kick();
  await new Promise(resolve => setTimeout(resolve, 180));
  assert.equal(retry.assignee, 'codex');
  assert.equal(f.runs(retry).length, 1);
  f.release(busy, 'second');
  const next = await f.turn(retry, 1);
  assert.equal(next.home, path.join(f.profiles, 'second'));
  assert.ok(next.prompt.startsWith(report));
  assert.ok(next.prompt.includes(file));
  assert.ok(!next.args.includes('resume') && !next.args.includes('old-account-session'));
  assert.ok(next.isolated);
  f.release(retry, 'second');
  await f.done(retry);
  assert.deepEqual(f.runs(retry).map(r => [r.accountId, r.status]), [['first', 'error'], ['second', 'ok']]);
  f.store.flush();
  const logs = f.runs(retry).map(r => fs.readFileSync(path.join(f.engine.runsDir, r.id + '.log'), 'utf8'));
  for (const text of [report, next.prompt, fs.readFileSync(path.join(f.dataDir, 'db.json'), 'utf8'), ...logs]) {
    assert.ok(!text.includes(fakeSecret) && !text.includes('@example.test'), 'Dữ liệu riêng của profile lọt vào đầu ra');
  }
});

test('Ba profile liên tiếp báo 429 rồi chuyển sang Antigravity theo projectKinds, giữ file bàn giao cuối', async t => {
  const f = fixture(t, [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'gemini', kind: 'agy' }]);
  f.store.db.settings.tokenOrder = ['claude', 'agy', 'codex'];
  f.store.db.agents.push({ ...f.store.agent('codex'), id: 'outside', kind: 'claude' });
  const ticket = f.create();
  for (const id of ['a', 'b', 'c']) f.release(ticket, id, '429');
  f.release(ticket, 'gemini');
  f.go();
  await f.done(ticket);
  const runs = f.runs(ticket);
  assert.deepEqual(runs.map(r => r.accountId), ['a', 'b', 'c', 'gemini']);
  assert.deepEqual(runs.map(r => r.kind), ['codex', 'codex', 'codex', 'agy']);
  const final = await f.turn(ticket, 3);
  assert.equal(final.home, path.join(f.profiles, 'gemini'));
  assert.ok(final.prompt.startsWith(fs.readFileSync(runs[2].handover, 'utf8')));
  assert.ok(!final.args.includes('--conversation'));
});

test('Claude nhận CLAUDE_CONFIG_DIR; CLI chưa cấu hình giữ môi trường và giới hạn cũ', async t => {
  const f = fixture(t, [{ id: 'claude-test', kind: 'claude' }], {
    accountUsage: async () => ({ windows: [], until: 0 }), allowedKinds: ['claude', 'codex'],
  });
  f.store.db.agents.push({ ...f.store.agent('codex'), id: 'claude-fixture', kind: 'claude' });
  const old = process.env.CODEX_HOME;
  process.env.CODEX_HOME = path.join(f.root, 'legacy');
  t.after(() => { if (old === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = old; });
  const claude = f.create({ assignee: 'claude-fixture' }), first = f.create(), second = f.create();
  f.go();
  const [managed, legacy] = await Promise.all([f.turn(claude), f.turn(first)]);
  assert.equal(managed.home, path.join(f.profiles, 'claude-test'));
  assert.equal(legacy.home, process.env.CODEX_HOME);
  assert.equal(second.lock, null);
  for (const [ticket, id] of [[claude, 'claude-test'], [first, 'legacy'], [second, 'legacy']]) f.release(ticket, id);
  await Promise.all([claude, first, second].map(f.done));
  assert.equal(f.runs(second)[0].accountId, undefined);
});

test('Giữ chỗ ngay khi starting, cộng sức chứa 2+1 và truyền scope của từng vé vào commitAll', async t => {
  const commitScopes = [];
  const preparing = [];
  let finishPrepare;
  const gate = new Promise(resolve => { finishPrepare = resolve; });
  const gitOps = {
    isRepo: async () => true, ensureIntegration: async () => {},
    ensureWorktree: async (_repo, dir) => {
      preparing.push(dir);
      await gate;
      fs.mkdirSync(dir, { recursive: true });
      return { reused: false };
    },
    gitDirOf: async () => '', commitAll: async (_dir, _message, options) => { commitScopes.push(options.scope); },
    changedFiles: async () => [], aheadCount: async () => 0, removeWorktree: async () => {},
  };
  const f = fixture(t, [{ id: 'pair', pct: 5, maxConcurrent: 2 }, { id: 'single', pct: 50 }], { gitOps });
  f.store.db.agents.push({ ...f.store.agent('codex'), id: 'colleague' });
  const tickets = [f.create(), f.create(), f.create({ assignee: 'colleague' }), f.create({ assignee: 'colleague' })];
  f.go();
  try {
    await waitForFixture(() => preparing.length >= 3);
    f.engine.kick();
    assert.equal(preparing.length, 3);
    assert.equal(f.store.db.runs.length, 0);
    assert.equal(f.engine.live.size, 0);
    assert.equal(tickets.filter(ticket => ticket.lock).length, 3);
    assert.equal(tickets[3].lock, null);
  } finally { finishPrepare(); }
  const first = await Promise.all(tickets.slice(0, 3).map(ticket => f.turn(ticket)));
  assert.deepEqual(first.map(run => run.account), ['pair', 'single', 'pair']);
  assert.equal(tickets[3].lock, null);
  tickets.forEach(ticket => { f.release(ticket, 'pair'); f.release(ticket, 'single'); });
  await Promise.all(tickets.map(f.done));
  assert.deepEqual(commitScopes.sort(), tickets.map(ticket => ticket.scope).sort());
});

test('Profile bị 429 được bỏ qua cho tới đúng giờ reset, kể cả với vé mới', async t => {
  let clock = Date.now();
  const reset = clock + 120_000;
  const f = fixture(t, [{ id: 'main' }, { id: 'reserve' }], {
    now: () => clock, accountUsage: async row => ({
      windows: [{ pct: row.id === 'main' ? 0 : 50, resetsAt: reset }], until: 0,
    }),
  });
  const first = f.create();
  f.release(first, 'main', '429');
  f.release(first, 'reserve');
  f.go();
  await f.done(first);
  assert.deepEqual(f.runs(first).map(r => r.accountId), ['main', 'reserve']);
  assert.equal(f.store.db.accountOutUntil.main, reset);
  f.store.flush();
  assert.equal(createStore(f.dataDir).db.accountOutUntil.main, reset);
  clock = reset - 1;
  const before = f.create();
  f.release(before, 'reserve');
  await f.done(before);
  assert.equal(f.runs(before)[0].accountId, 'reserve');
  clock = reset;
  const after = f.create();
  f.release(after, 'main');
  await f.done(after);
  assert.equal(f.runs(after)[0].accountId, 'main');
});

test('Peer bị 429 giữ reviewer và lượt review cho đến khi tài khoản cùng CLI trống', async t => {
  const f = fixture(t, [{ id: 'first', pct: 2 }, { id: 'second', pct: 10 }], {
    gitOps: { git: async () => ({ out: 'head' }) },
  });
  f.store.project('p').workMode = 'direct';
  const review = f.create({ assignee: 'antigravity' });
  Object.assign(review, { status: 'review', reviewer: 'codex', peerReview: true, reviewRequestedAt: Date.now() });
  const busy = f.create();
  f.go();
  await Promise.all([f.turn(review), f.turn(busy)]);
  f.release(review, 'first', '429');
  await waitForFixture(() => review.handover && !review.lock);
  assert.equal(review.status, 'review');
  f.release(busy, 'second');
  const next = await f.turn(review, 1);
  assert.equal(next.account, 'second');
  assert.equal(next.agent, 'codex');
  const run = f.runs(review)[1];
  assert.equal(run.mode, 'review');
  await f.engine.agentOp(run.pass, 'review', { verdict: 'approve', text: 'Đã duyệt fixture' });
  f.release(review, 'second');
  await f.done(review);
  assert.equal(review.approved, true);
  assert.equal(review.commanderReviewRequested, undefined);
});

test('429 Gemini chỉ chặn Gemini, Claude và GPT vẫn chạy trên cùng profile Antigravity', async t => {
  const f = fixture(t, [{ id: 'shared', kind: 'agy' }], {
    allowedKinds: ['agy'], accountUsage: async () => ({ windows: [], until: 0 }),
  });
  const gemini = f.store.agent('antigravity');
  gemini.model = 'gemini-4-neon-high';
  const first = f.create({ assignee: gemini.id });
  f.release(first, 'shared', '429');
  f.go();
  await waitForFixture(() => first.status === 'blocked' && !first.lock, 'Gemini chưa bị chặn');
  assert.deepEqual(f.runs(first).map(r => [r.accountId, r.stopReason?.cause]), [['shared', 'quota']]);
  const stillBlocked = f.create({ assignee: gemini.id });
  await waitForFixture(() => stillBlocked.status === 'blocked' && !stillBlocked.lock);
  assert.equal(f.runs(stillBlocked).length, 0);
  for (const model of ['claude-opus-5-5-high', 'gpt-oss-120b']) {
    f.store.db.agents.push({ ...gemini, id: model, model });
    const next = f.create({ assignee: model });
    f.release(next, 'shared');
    await f.done(next);
    assert.deepEqual(f.runs(next).map(r => [r.accountId, r.model]), [['shared', model]]);
  }
});

test('Opus hết hạn mức 99 giờ thì Sonnet chờ đúng mốc, Gemini nhận việc ngay', async t => {
  const at = Date.now();
  const f = fixture(t, [{ id: 'shared', kind: 'agy' }], {
    allowedKinds: ['agy'], now: () => at, accountUsage: async () => ({ windows: [], until: 0 }),
  });
  const gemini = f.store.agent('antigravity');
  gemini.model = 'gemini-4-neon-high';
  f.store.db.agents.push({ ...gemini, id: 'opus', model: 'claude-opus-5-5-high' },
    { ...gemini, id: 'sonnet', model: 'claude-sonnet-5-5-high' });
  const first = f.create({ assignee: 'opus' });
  f.release(first, 'shared', 'third-party');
  f.go();
  await f.done(first);
  assert.deepEqual(f.runs(first).map(r => r.agentId), ['opus', gemini.id]);
  assert.equal(f.store.db.accountOutUntil['shared:agy:claude'], at + (99 * 3600 + 27 * 60 + 53) * 1000);
  const second = f.create({ assignee: 'sonnet' });
  f.release(second, 'shared');
  await f.done(second);
  assert.deepEqual(f.runs(second).map(r => r.agentId), [gemini.id]);
});

test('Antigravity xếp profile theo họ model, kể cả khi họ còn lại hết hạn mức', async t => {
  const reset = Date.now() + 3600_000;
  const usage = { first: [5, 81], second: [65, 14] };
  const f = fixture(t, [{ id: 'first', kind: 'agy' }, { id: 'second', kind: 'agy' }], {
    allowedKinds: ['agy'],
    accountUsage: async ({ id }) => {
      const [gemini, claude] = usage[id];
      return {
        windows: [
          { key: 'Gemini', pct: gemini, resetsAt: reset },
          { key: 'other', label: 'Claude and GPT models', pct: claude, resetsAt: reset },
        ],
        until: Math.max(gemini, claude) >= 97 ? reset : 0,
      };
    },
  });
  const gemini = f.store.agent('antigravity');
  gemini.model = 'gemini-4-neon-high';
  const opus = { ...gemini, id: 'opus-agy', model: 'claude-opus-5-5-high' };
  f.store.db.agents.push(opus);
  f.go();
  async function checkProfile(agent, expected) {
    const ticket = f.create({ assignee: agent.id });
    for (const id of Object.keys(usage)) f.release(ticket, id);
    await f.done(ticket);
    assert.deepEqual(f.runs(ticket).map(r => [r.accountId, r.model]), [[expected, agent.model]]);
  }
  await checkProfile(gemini, 'first');
  await checkProfile(opus, 'second');
  usage.first = [100, 16];
  usage.second = [11, 99];
  await checkProfile(gemini, 'second');
  await checkProfile(opus, 'first');
});

test('Hai họ model Antigravity dùng chung giới hạn số lượt của profile', async t => {
  const f = fixture(t, [{ id: 'single', kind: 'agy', maxConcurrent: 1 }], {
    allowedKinds: ['agy'], accountUsage: async () => ({ windows: [], until: 0 }),
  });
  const gemini = f.store.agent('antigravity');
  gemini.model = 'gemini-4-neon-high';
  const opus = { ...gemini, id: 'opus-agy', model: 'claude-opus-5-5-high' };
  f.store.db.agents.push(opus);
  const first = f.create({ assignee: gemini.id });
  const second = f.create({ assignee: opus.id });
  f.go();
  await f.turn(first);
  assert.equal(second.lock, null);
  assert.equal(f.runs(second).length, 0);
  f.release(first, 'single');
  assert.equal((await f.turn(second)).account, 'single');
  f.release(second, 'single');
  await Promise.all([f.done(first), f.done(second)]);
});
