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
  const insideFixture = candidate => {
    const resolved = fs.realpathSync.native(candidate);
    const normalizeCase = value => process.platform === 'win32' ? value.toLowerCase() : value;
    return normalizeCase(resolved).startsWith(normalizeCase(root + path.sep));
  };
  if (!insideFixture('.')) throw new Error('CLI chạy ngoài fixture');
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
  if (!home || !insideFixture(home)) throw new Error('Môi trường CLI nằm ngoài fixture');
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
  if (agy && (outcome === 'third-party' || outcome === 'third-party-email') && e.HQ_AGENT === 'opus') {
    if (outcome === 'third-party-email') {
      const bareToken = ['ya29', 'fixture_oauth_secret_123456'].join('.');
      process.stderr.write('ERROR Third-party quota reached for opus.private+qa@example.test (' + bareToken + '). Resets in 99h27m53s.\n');
    } else {
      process.stderr.write('ERROR Third-party quota reached. Resets in 99h27m53s.\n');
    }
    process.exitCode = 1;
    return;
  }
  if (outcome === '429-step-email' && agy) {
    emit({
      event: 'step_update',
      step_update: {
        step_index: 2,
        step_type: 'agent_response',
        state: 'ERROR',
        text_delta: 'HTTP 429 quota for qa.person@example.test',
      },
    });
    return emit({ event: 'result', result: { status: 'ERROR', error: { code: 429 } } });
  }
  if (outcome === '429-step-split-email' && agy) {
    emit({
      event: 'step_update',
      step_update: {
        step_index: 2,
        step_type: 'agent_response',
        state: 'RUNNING',
        text_delta: 'HTTP 429 quota for qa.person',
      },
    });
    emit({
      event: 'step_update',
      step_update: {
        step_index: 2,
        step_type: 'agent_response',
        state: 'ERROR',
        text_delta: '@example.test',
      },
    });
    // Cố ý bỏ newline ở dòng JSON cuối để kiểm tra nhánh flush buf khi đóng stdout.
    process.stdout.write(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: { code: 429 } } }));
    process.stdin.destroy();
    return;
  }
  if (outcome === '429-step-split-eof' && agy) {
    emit({
      event: 'step_update',
      step_update: {
        step_index: 2,
        step_type: 'agent_response',
        state: 'RUNNING',
        text_delta: 'HTTP 429 quota for eof.person',
      },
    });
    // Dòng step_update cuối thiếu newline: phải ghép bước trước khi che và ghi log.
    process.stdout.write(JSON.stringify({
      event: 'step_update',
      step_update: {
        step_index: 2,
        step_type: 'agent_response',
        state: 'ERROR',
        text_delta: '@example.test',
      },
    }));
    process.exitCode = 1;
    process.stdin.destroy();
    return;
  }
  if (outcome === '429-em' || outcome === '429-strong') {
    const wrap = outcome === '429-em' ? '_' : '__';
    const address = ['qa.person', 'example.test'].join('@');
    emit({ type: 'turn.failed', error: { status: 429, message: 'Quota exceeded for ' + wrap + address + wrap } });
    process.exitCode = 1;
    return;
  }
  if (outcome === '429' || outcome === '429-email') {
    if (agy) {
      if (outcome === '429-email') {
        process.stderr.write('HTTP 429 quota for shared.gemini+1');
        await sleep(15);
        process.stderr.write('@example.test (email=shared@example.test)\n');
        return emit({ event: 'result', result: { status: 'ERROR', error: { code: 429, message: 'Quota exhausted for shared.gemini+1@example.test' } } });
      }
      return emit({ event: 'result', result: { status: 'ERROR', error: { code: 429, message: 'Quota exhausted' } } });
    }
    const authFile = path.join(home, 'auth.json');
    const auth = fs.existsSync(authFile) ? JSON.parse(fs.readFileSync(authFile, 'utf8')) : null;
    emit({ type: 'thread.started', thread_id: 'old-account-session' });
    emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Đã xử lý bước đầu' } });
    if (outcome === '429-email') {
      process.stderr.write('HTTP 429 cho ' + account + '.private+qa');
      await sleep(15);
      process.stderr.write('@example.test mailto:backup@example.test\n');
      emit({
        type: 'turn.failed',
        error: {
          status: 429,
          message: 'Quota exceeded for ' + account + '@example.test email=' + account + '.alt@example.test ' + (auth ? JSON.stringify(auth.tokens) : ''),
        },
      });
    } else {
      process.stderr.write('Thông tin OAuth ' + '{"refresh_');
      await sleep(15);
      process.stderr.write('token":' + JSON.stringify(auth.tokens.refresh_token) + '}\n');
      emit({ type: 'turn.failed', error: { status: 429, message: JSON.stringify(auth.tokens) } });
    }
    process.exitCode = 1;
    return;
  }
  if (agy) {
    emit({ event: 'step_update', step_update: { step_index: 1, step_type: 'agent_response', text_delta: 'Xong', state: 'DONE' } });
    emit({ event: 'result', result: {} });
  } else if (claude) emit({ type: 'result', subtype: 'success', result: 'Xong' });
  else emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Xong' } });
}

// Giữ cả stderr thô lẫn stack lỗi trước khi Node/Windows Job đóng tiến trình.
async function runFakeCli(root) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const file = process.env.HQ_RUN && path.join(root, process.env.HQ_RUN + '.err');
  const write = process.stderr.write;
  if (file) process.stderr.write = function (chunk, ...args) {
    fs.appendFileSync(file, chunk);
    return write.call(this, chunk, ...args);
  };
  try {
    await fakeCli(root);
  } catch (err) {
    if (file) fs.appendFileSync(file, String(err.stack || err) + '\n');
    throw err;
  } finally {
    process.stderr.write = write;
  }
}

function fixture(t, rows, { gitOps, accountUsage, now = Date.now, allowedKinds = ['codex', 'agy'] } = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.resolve('accounts-engine-')));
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
  fs.writeFileSync(bin, fakeCli.toString() + '\n' + runFakeCli.toString() + '\nawait runFakeCli(' + JSON.stringify(root) + ');\n');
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
  const readDiagnostic = (file, lastLines) => {
    try {
      const text = fs.readFileSync(file, 'utf8');
      return lastLines ? text.replace(/\r?\n$/, '').split(/\r?\n/).slice(-lastLines).join('\n') : text;
    } catch (err) {
      return '[Không đọc được: ' + err.code + ']';
    }
  };
  const diagnostics = () => [
    'Chẩn đoán fixture: ' + root,
    'runs: ' + JSON.stringify(store.db.runs.map(run => ({
      id: run.id, ticketId: run.ticketId, status: run.status, summary: run.summary ?? null,
      stopReason: run.stopReason ?? null, exitCode: run.exitCode ?? null,
    }))),
    ...store.db.runs.flatMap(run => [
      '--- ' + path.join(engine.runsDir, run.id + '.log') + ' (40 dòng cuối) ---',
      readDiagnostic(path.join(engine.runsDir, run.id + '.log'), 40),
      '--- stderr CLI giả: ' + path.join(root, run.id + '.err') + ' ---',
      readDiagnostic(path.join(root, run.id + '.err')),
    ]),
  ].join('\n');
  const wait = (check, message) => waitForFixture(check, message, diagnostics);
  const turn = (ticket, index = 0) => wait(() => {
    const run = runs(ticket)[index];
    const file = run && path.join(root, run.id + '.json');
    return file && fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8'));
  }, 'CLI chưa nhận lượt ' + ticket.id + ' #' + (index + 1));
  const done = ticket => wait(() => ticket.status === 'done' && !ticket.lock, ticket.id + ' chưa hoàn thành');
  return { root, dataDir, profiles, repo, reset, engine, store, create, release, go, runs, turn, done, wait };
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
  await f.wait(() => retry.handover && !retry.lock);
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
  fs.mkdirSync(process.env.CODEX_HOME);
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
    await f.wait(() => preparing.length >= 3);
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
  await f.wait(() => review.handover && !review.lock);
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
  await f.wait(() => first.status === 'blocked' && !first.lock, 'Gemini chưa bị chặn');
  assert.deepEqual(f.runs(first).map(r => [r.accountId, r.stopReason?.cause]), [['shared', 'quota']]);
  const stillBlocked = f.create({ assignee: gemini.id });
  await f.wait(() => stillBlocked.status === 'blocked' && !stillBlocked.lock);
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

test('Chẩn đoán 429 kèm email (profile HQ và legacy) được che ở log, DB, bàn giao và prompt', async t => {
  const f = fixture(t, [{ id: 'first', pct: 2 }, { id: 'second', pct: 10 }]);
  const ticket = f.create({ skill: 'server' });
  f.release(ticket, 'first', '429-email');
  f.go();
  await f.wait(() => ticket.handover && !ticket.lock);
  assert.equal(f.store.db.accountOutUntil.first, f.reset);
  const report = fs.readFileSync(ticket.handover, 'utf8');
  assert.match(report, /429/);
  const next = await f.turn(ticket, 1);
  assert.equal(next.account, 'second');
  assert.ok(next.prompt.startsWith(report));
  f.release(ticket, 'second');
  await f.done(ticket);
  f.store.flush();
  const logs = f.runs(ticket).map(r => fs.readFileSync(path.join(f.engine.runsDir, r.id + '.log'), 'utf8'));
  const dbText = fs.readFileSync(path.join(f.dataDir, 'db.json'), 'utf8');
  for (const text of [report, next.prompt, dbText, ...logs]) {
    assert.ok(!text.includes('@example.test') && !text.includes(fakeSecret), 'Email hoặc secret lọt vào đầu ra 429');
  }

  // Trường hợp CLI không dùng profile HQ (legacy) gặp 429 kèm email rồi bàn giao sang Antigravity.
  const legacy = fixture(t, [], { allowedKinds: ['codex', 'agy'] });
  const oldHome = process.env.CODEX_HOME;
  const oldUserHome = process.env.HOME;
  process.env.CODEX_HOME = path.join(legacy.root, 'legacy-codex');
  process.env.HOME = path.join(legacy.root, 'legacy-agy');
  fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });
  fs.mkdirSync(process.env.HOME, { recursive: true });
  t.after(() => {
    if (oldHome === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = oldHome;
    if (oldUserHome === undefined) delete process.env.HOME; else process.env.HOME = oldUserHome;
  });
  const legacyTicket = legacy.create();
  legacy.release(legacyTicket, 'legacy-codex', '429-email');
  legacy.release(legacyTicket, 'legacy-agy');
  legacy.go();
  await legacy.done(legacyTicket);
  const legacyRuns = legacy.runs(legacyTicket);
  assert.deepEqual(legacyRuns.map(r => r.kind), ['codex', 'agy']);
  const legacyReport = fs.readFileSync(legacyRuns[0].handover, 'utf8');
  const legacyNext = await legacy.turn(legacyTicket, 1);
  assert.ok(legacyNext.prompt.startsWith(legacyReport));
  legacy.store.flush();
  const legacyLogs = legacyRuns.map(r => fs.readFileSync(path.join(legacy.engine.runsDir, r.id + '.log'), 'utf8'));
  const legacyDb = fs.readFileSync(path.join(legacy.dataDir, 'db.json'), 'utf8');
  for (const text of [legacyReport, legacyNext.prompt, legacyDb, ...legacyLogs]) {
    assert.ok(!text.includes('@example.test'), 'Email lọt vào đầu ra 429 của lượt legacy');
  }
});

test('429 Gemini kèm email ẩn email ở log, DB và bàn giao, vẫn giữ phân nhóm Gemini và Claude/GPT', async t => {
  const f = fixture(t, [{ id: 'shared', kind: 'agy' }], {
    allowedKinds: ['agy'], accountUsage: async () => ({ windows: [], until: 0 }),
  });
  const gemini = f.store.agent('antigravity');
  gemini.model = 'gemini-4-neon-high';
  const first = f.create({ assignee: gemini.id });
  f.release(first, 'shared', '429-email');
  f.go();
  await f.wait(() => first.status === 'blocked' && !first.lock, 'Gemini chưa bị chặn');
  assert.deepEqual(f.runs(first).map(r => [r.accountId, r.stopReason?.cause]), [['shared', 'quota']]);
  assert.match(f.runs(first)[0].stopReason.reason, /429/);
  for (const model of ['claude-opus-5-5-high', 'gpt-oss-120b']) {
    f.store.db.agents.push({ ...gemini, id: model, model });
    const next = f.create({ assignee: model });
    f.release(next, 'shared');
    await f.done(next);
    assert.deepEqual(f.runs(next).map(r => [r.accountId, r.model]), [['shared', model]]);
  }
  f.store.flush();
  const report = fs.readFileSync(first.handover, 'utf8');
  const log = fs.readFileSync(path.join(f.engine.runsDir, f.runs(first)[0].id + '.log'), 'utf8');
  const dbText = fs.readFileSync(path.join(f.dataDir, 'db.json'), 'utf8');
  for (const text of [report, log, dbText]) {
    assert.ok(!text.includes('@example.test'), 'Email lọt vào đầu ra 429 của Gemini');
  }
});

test('429 third-party kèm email và token trần vẫn che sạch, giữ đúng mốc reset và bàn giao sang Gemini', async t => {
  const at = Date.now();
  const f = fixture(t, [{ id: 'shared', kind: 'agy' }], {
    allowedKinds: ['agy'], now: () => at, accountUsage: async () => ({ windows: [], until: 0 }),
  });
  const gemini = f.store.agent('antigravity');
  gemini.model = 'gemini-4-neon-high';
  f.store.db.agents.push({ ...gemini, id: 'opus', model: 'claude-opus-5-5-high' },
    { ...gemini, id: 'sonnet', model: 'claude-sonnet-5-5-high' });
  const first = f.create({ assignee: 'opus' });
  f.release(first, 'shared', 'third-party-email');
  f.go();
  await f.done(first);
  assert.deepEqual(f.runs(first).map(r => r.agentId), ['opus', gemini.id]);
  assert.equal(f.store.db.accountOutUntil['shared:agy:claude'], at + (99 * 3600 + 27 * 60 + 53) * 1000);
  const second = f.create({ assignee: 'sonnet' });
  f.release(second, 'shared');
  await f.done(second);
  assert.deepEqual(f.runs(second).map(r => r.agentId), [gemini.id]);
  f.store.flush();
  const handover = fs.readFileSync(f.runs(first)[0].handover, 'utf8');
  const nextTurn = await f.turn(first, 1);
  assert.ok(nextTurn.prompt.startsWith(handover));
  const logs = f.runs(first).map(r => fs.readFileSync(path.join(f.engine.runsDir, r.id + '.log'), 'utf8'));
  const dbText = fs.readFileSync(path.join(f.dataDir, 'db.json'), 'utf8');
  const bareToken = ['ya29', 'fixture_oauth_secret_123456'].join('.');
  for (const text of [handover, nextTurn.prompt, dbText, ...logs]) {
    assert.ok(!text.includes('@example.test') && !text.includes(bareToken), 'Email hoặc token trần lọt vào đầu ra third-party 429');
  }
});

test('Antigravity legacy phát step_update ERROR kèm email trước 429 được che ở DB, log, bàn giao, prompt và chuyển Codex', async t => {
  const f = fixture(t, [], { allowedKinds: ['codex', 'agy'] });
  const oldCodexHome = process.env.CODEX_HOME;
  const oldUserHome = process.env.HOME;
  process.env.CODEX_HOME = path.join(f.root, 'legacy-codex');
  process.env.HOME = path.join(f.root, 'legacy-agy');
  fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });
  fs.mkdirSync(process.env.HOME, { recursive: true });
  t.after(() => {
    if (oldCodexHome === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = oldCodexHome;
    if (oldUserHome === undefined) delete process.env.HOME; else process.env.HOME = oldUserHome;
  });
  const ticket = f.create({ assignee: 'antigravity' });
  f.release(ticket, 'legacy-agy', '429-step-email');
  f.release(ticket, 'legacy-codex');
  f.go();
  await f.done(ticket);
  const runs = f.runs(ticket);
  assert.deepEqual(runs.map(r => r.kind), ['agy', 'codex']);
  assert.equal(runs[0].stopReason?.cause, 'quota');
  assert.match(runs[0].stopReason.reason, /429/);
  assert.ok(runs[0].tail.some(line => line.includes('💬 HTTP 429 quota for [ẩn]')));
  const report = fs.readFileSync(runs[0].handover, 'utf8');
  assert.match(report, /HTTP 429 quota for \[ẩn\]/);
  const next = await f.turn(ticket, 1);
  assert.equal(next.agent, 'codex');
  assert.ok(next.prompt.startsWith(report));
  f.store.flush();
  const logs = runs.map(r => fs.readFileSync(path.join(f.engine.runsDir, r.id + '.log'), 'utf8'));
  const dbText = fs.readFileSync(path.join(f.dataDir, 'db.json'), 'utf8');
  for (const text of [report, next.prompt, dbText, ...logs]) {
    assert.ok(!text.includes('qa.person@example.test') && !text.includes('@example.test'), 'Email trong step_update ERROR lọt vào đầu ra legacy 429');
  }
});

test('Antigravity legacy tách email qua nhiều step_update RUNNING/ERROR và dòng cuối thiếu newline được ghép che trước khi ghi log, DB, bàn giao, prompt và chuyển Codex', async t => {
  const f = fixture(t, [], { allowedKinds: ['codex', 'agy'] });
  const oldCodexHome = process.env.CODEX_HOME;
  const oldUserHome = process.env.HOME;
  process.env.CODEX_HOME = path.join(f.root, 'legacy-codex');
  process.env.HOME = path.join(f.root, 'legacy-agy');
  fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });
  fs.mkdirSync(process.env.HOME, { recursive: true });
  t.after(() => {
    if (oldCodexHome === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = oldCodexHome;
    if (oldUserHome === undefined) delete process.env.HOME; else process.env.HOME = oldUserHome;
  });

  const ticket = f.create({ assignee: 'antigravity' });
  f.release(ticket, 'legacy-agy', '429-step-split-email');
  f.release(ticket, 'legacy-codex');
  f.go();
  await f.done(ticket);
  const runs = f.runs(ticket);
  assert.deepEqual(runs.map(r => r.kind), ['agy', 'codex']);
  assert.equal(runs[0].stopReason?.cause, 'quota');
  assert.match(runs[0].stopReason.reason, /429/);
  assert.ok(runs[0].tail.some(line => line.includes('💬 HTTP 429 quota for [ẩn]')));
  const report = fs.readFileSync(runs[0].handover, 'utf8');
  assert.match(report, /HTTP 429 quota for \[ẩn\]/);
  const next = await f.turn(ticket, 1);
  assert.equal(next.agent, 'codex');
  assert.ok(next.prompt.startsWith(report));
  f.store.flush();
  const logs = runs.map(r => fs.readFileSync(path.join(f.engine.runsDir, r.id + '.log'), 'utf8'));
  assert.match(logs[0], /HTTP 429 quota for \[ẩn\]/);
  const dbText = fs.readFileSync(path.join(f.dataDir, 'db.json'), 'utf8');
  for (const text of [report, next.prompt, dbText, ...logs]) {
    assert.ok(
      !text.includes('qa.person') && !text.includes('@example.test') && !text.includes('qa.person@example.test'),
      'Mảnh email trong step_update RUNNING/ERROR lọt vào đầu ra legacy 429',
    );
  }

  // Kiểm tra riêng trường hợp dòng step_update ERROR cuối cùng thiếu newline ở EOF.
  const eofFixture = fixture(t, [], { allowedKinds: ['codex', 'agy'] });
  process.env.CODEX_HOME = path.join(eofFixture.root, 'legacy-codex');
  process.env.HOME = path.join(eofFixture.root, 'legacy-agy');
  fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });
  fs.mkdirSync(process.env.HOME, { recursive: true });
  const eofTicket = eofFixture.create({ assignee: 'antigravity' });
  eofFixture.go();
  await eofFixture.turn(eofTicket);
  eofFixture.store.db.settings.autoRun = false;
  eofFixture.release(eofTicket, 'legacy-agy', '429-step-split-eof');
  await eofFixture.wait(() => eofTicket.handover && !eofTicket.lock);
  const eofRun = eofFixture.runs(eofTicket)[0];
  assert.ok(eofRun.tail.some(line => line.includes('💬 HTTP 429 quota for [ẩn]')));
  const eofReport = fs.readFileSync(eofRun.handover, 'utf8');
  assert.match(eofReport, /HTTP 429 quota for \[ẩn\]/);
  const eofLog = fs.readFileSync(path.join(eofFixture.engine.runsDir, eofRun.id + '.log'), 'utf8');
  assert.match(eofLog, /HTTP 429 quota for \[ẩn\]/);
  eofFixture.store.flush();
  const eofDbText = fs.readFileSync(path.join(eofFixture.dataDir, 'db.json'), 'utf8');
  for (const text of [eofReport, eofDbText, eofLog]) {
    assert.ok(
      !text.includes('eof.person') && !text.includes('@example.test') && !text.includes('eof.person@example.test'),
      'Mảnh email ở dòng step_update cuối thiếu newline lọt vào log, DB hoặc bàn giao',
    );
  }
});

for (const outcome of ['429-em', '429-strong']) {
  test(`Codex ${outcome} che email Markdown trước khi chuyển profile`, async t => {
    const f = fixture(t, [{ id: 'first', pct: 2 }, { id: 'second', pct: 10 }]);
    const ticket = f.create({ skill: 'server' });
    f.release(ticket, 'first', outcome);
    f.go();
    const next = await f.turn(ticket, 1);
    assert.equal(next.account, 'second');
    f.release(ticket, 'second');
    await f.done(ticket);
    f.store.flush();
    const runs = f.runs(ticket);
    assert.equal(runs.length, 2);
    assert.equal(runs[0].stopReason?.cause, 'quota');
    const report = fs.readFileSync(runs[0].handover, 'utf8');
    assert.match(report, /429/);
    assert.ok(next.prompt.startsWith(report));
    const db = fs.readFileSync(path.join(f.dataDir, 'db.json'), 'utf8');
    const logs = runs.map(r => fs.readFileSync(path.join(f.engine.runsDir, r.id + '.log'), 'utf8'));
    for (const text of [db, report, next.prompt, ...logs]) {
      assert.ok(!text.includes('qa.person') && !text.includes('@example.test'), 'Email Markdown xuất hiện trong kết quả');
    }
  });
}
