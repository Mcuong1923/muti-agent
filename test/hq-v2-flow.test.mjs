import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createCI } from '../server/hq/ci.mjs';
import { createEngine } from '../server/hq/engine.mjs';
import { createShardQueue } from '../server/hq/shards.mjs';
import { createStore } from '../server/hq/store.mjs';
import { writeFakeAgent, writeFakeTaskChecks } from './fake-agent.mjs';
import { fakeNpmEnv, isolateHqFixtures, writeAgent } from './hq-fixture.mjs';

isolateHqFixtures();

const POSIX_FLOW_WAIT_MS = 105_000;
const POSIX_FLOW_TEST_TIMEOUT_MS = 120_000;
const WIN32_FLOW_WAIT_MS = 300_000;
const WIN32_FLOW_TEST_TIMEOUT_MS = 330_000;

function flowTimeouts(platform = process.platform) {
  // Windows CI chạy tuần tự nhiều bước (agent, gate, shard) qua Windows Job nên cần hạn chờ cao hơn có giới hạn.
  return platform === 'win32'
    ? { waitMs: WIN32_FLOW_WAIT_MS, testMs: WIN32_FLOW_TEST_TIMEOUT_MS }
    : { waitMs: POSIX_FLOW_WAIT_MS, testMs: POSIX_FLOW_TEST_TIMEOUT_MS };
}

function describeFlowProgress({ reason, startedAt, lastChangeAt, waitMs, store, engine, events }) {
  const now = Date.now();
  const live = [...(engine?.live?.entries() || [])].map(([id, entry]) => ({
    id,
    ticketId: entry.ticket?.id || null,
    mode: entry.mode || null,
    agentId: entry.agent?.id || null,
    finishing: Boolean(entry.finishing),
    processExited: Boolean(entry.processExited),
  }));
  const runs = (store.db.runs || []).map(r => ({
    id: r.id,
    ticketId: r.ticketId,
    mode: r.mode,
    agentId: r.agentId,
    status: r.status,
    durationMs: r.startedAt ? (r.endedAt || now) - r.startedAt : 0,
    stopReason: r.stopReason?.cause || null,
  }));
  const tickets = (store.db.tickets || []).map(k => ({
    id: k.id,
    status: k.status,
    assignee: k.assignee,
    reviewer: k.reviewer,
    lock: k.lock || null,
    rejects: k.rejects || 0,
    merged: Boolean(k.merged),
    approved: Boolean(k.approved),
    shardsActive: Boolean(k.shardsActive),
    windowsJob: k.windowsJob || null,
    gates: (k.gates || []).map(g => ({ ok: g.ok, done: Boolean(g.endedAt) })),
    notes: (k.notes || []).slice(-4),
  }));
  return `${reason}: ${JSON.stringify({
    platform: process.platform,
    node: process.versions.node,
    elapsedMs: now - startedAt,
    idleMs: now - lastChangeAt,
    timeoutMs: waitMs,
    events,
    live,
    runs,
    tickets,
  })}`;
}

async function waitForFlow({ root, store, engine, events, waitMs, pollMs = 30, getLastChangeAt = () => Date.now() }) {
  const startedAt = Date.now();
  const deadline = startedAt + waitMs;
  while (root.status !== 'done') {
    const problem = store.db.tickets.find(k => k.status === 'blocked' || k.commanderReviewRequested || k.rejects > 1);
    if (problem) {
      assert.fail(describeFlowProgress({
        reason: `Dừng sớm tại ${problem.id} (status=${problem.status}, rejects=${problem.rejects || 0}, commanderReview=${Boolean(problem.commanderReviewRequested)})`,
        startedAt,
        lastChangeAt: getLastChangeAt(),
        waitMs,
        store,
        engine,
        events,
      }));
    }
    if (Date.now() > deadline) {
      assert.fail(describeFlowProgress({
        reason: `Quá hạn chờ luồng HQ v2 sau ${Date.now() - startedAt}ms (giới hạn ${waitMs}ms)`,
        startedAt,
        lastChangeAt: getLastChangeAt(),
        waitMs,
        store,
        engine,
        events,
      }));
    }
    await delay(pollMs);
  }
}

const { waitMs: FLOW_WAIT_MS, testMs: FLOW_TEST_TIMEOUT_MS } = flowTimeouts();

function fixtureGit(repo, onMerge) {
  // repo giữ nội dung đã gộp. Mỗi nhánh lưu hai bản chụp của các tệp đầu ra.
  const trees = new Map(), branches = new Map();
  const snapshot = dir => Object.fromEntries(fs.readdirSync(dir)
    .filter(file => file.endsWith('.txt')).map(file => [file, fs.readFileSync(path.join(dir, file), 'utf8')]));
  const changed = (base, head) => Object.keys({ ...base, ...head }).filter(file => head[file] !== base[file]);
  function checkout(dir) {
    fs.cpSync(repo, dir, { recursive: true });
    const base = snapshot(dir);
    return { base, head: base };
  }
  function files(branch) {
    const { base, head } = branches.get(branch);
    return changed(base, head);
  }
  return {
    INTEGRATION: 'hq/integration',
    isRepo: cwd => cwd === repo,
    ensureIntegration: cwd => assert.equal(cwd, repo),
    ensureWorktree(_, dir, branch) {
      if (branches.has(branch)) return { reused: true };
      const tree = checkout(dir);
      branches.set(branch, tree);
      trees.set(dir, tree);
      return { reused: false };
    },
    gitDirOf: dir => path.dirname(dir),
    commitAll(dir) { trees.get(dir).head = snapshot(dir); },
    changedFiles: (_, branch) => files(branch),
    aheadCount: (_, branch) => Number(files(branch).length > 0),
    git(dir, args) {
      const tree = trees.get(dir);
      switch (args[0]) {
        case 'diff': {
          assert.equal(dir, repo);
          const branch = args.at(-2).split('...')[1];
          assert.deepEqual(args, ['diff', '--name-only', '--no-renames', '-z', 'hq/integration...' + branch, '--']);
          return { out: files(branch).map(file => file + '\0').join('') };
        }
        case 'rev-parse': return { out: JSON.stringify(tree.head) };
        case 'status': return { out: changed(tree.head, snapshot(dir)).join('\n') };
        case 'merge':
          assert.deepEqual(args, ['merge', '--ff-only', 'hq/integration']);
          Object.assign(tree, checkout(dir));
          return { out: '' };
        default: throw new Error('gitOps ngoài fixture: ' + args[0]);
      }
    },
    mergeInto(cwd, branch, target) {
      assert.equal(cwd, repo);
      assert.equal(target, 'hq/integration');
      const { head } = branches.get(branch);
      for (const file of files(branch)) fs.writeFileSync(path.join(repo, file), head[file]);
      onMerge(branch);
      return { ok: true };
    },
    removeWorktree(_, dir) {
      fs.rmSync(dir, process.platform === 'win32' ? { recursive: true, maxRetries: 10, retryDelay: 100 } : { recursive: true });
    },
  };
}

// Chuyển yêu cầu mang mã phiên của bin/hq.mjs tới engine của fixture.
async function listenForAgents(agentOp) {
  const server = http.createServer(async (req, res) => {
    const route = /^\/hq\/agent\/([a-z-]+)$/.exec(req.url);
    if (req.method !== 'POST' || !route) return res.writeHead(404).end();
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const out = await agentOp(req.headers['x-hq-pass'], route[1], JSON.parse(Buffer.concat(chunks)));
      res.end(JSON.stringify({ ok: true, out }));
    } catch (err) {
      res.writeHead(400).end(JSON.stringify({ ok: false, error: err.message }));
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return server;
}

test('hạn chờ luồng HQ v2 giữ POSIX, giới hạn trên Windows, fail sớm khi blocked và báo tiến độ', async () => {
  assert.deepEqual(flowTimeouts('darwin'), { waitMs: 105_000, testMs: 120_000 });
  assert.deepEqual(flowTimeouts('linux'), { waitMs: 105_000, testMs: 120_000 });
  const win = flowTimeouts('win32');
  assert.deepEqual(win, { waitMs: 300_000, testMs: 330_000 });
  assert.ok(win.waitMs > 105_000 && win.testMs - win.waitMs >= 15_000 && win.testMs <= 360_000);

  const root = { id: 'T-1', status: 'waiting', notes: [] };
  const blocked = { id: 'T-2', status: 'blocked', rejects: 0, notes: [{ kind: 'error', text: 'lỗi giả' }] };
  const store = { db: { tickets: [root, blocked], runs: [{ id: 'R-1', ticketId: 'T-2', mode: 'work', agentId: 'codex', status: 'error', pass: 'secret-pass', startedAt: Date.now() - 50, endedAt: Date.now() }] } };
  const engine = { live: new Map() };
  await assert.rejects(
    waitForFlow({ root, store, engine, events: [['merge', 'hq/t-2', true, 'hệ thống']], waitMs: 5_000, pollMs: 10 }),
    err => {
      assert.match(err.message, /Dừng sớm tại T-2 \(status=blocked/);
      assert.match(err.message, /"events":\[\["merge","hq\/t-2",true,"hệ thống"\]\]/);
      assert.match(err.message, /"runs":\[/);
      assert.match(err.message, /"tickets":\[/);
      assert.doesNotMatch(err.message, /secret-pass/);
      return true;
    },
  );

  const pending = { id: 'T-2', status: 'doing', lock: 'R-2', shardsActive: true, gates: [{ ok: true, endedAt: Date.now() }], notes: [] };
  const slowStore = { db: { tickets: [root, pending], runs: [] } };
  const slowEngine = { live: new Map([['R-2', { ticket: pending, mode: 'work', agent: { id: 'codex' }, finishing: true, processExited: true }]]) };
  await assert.rejects(
    waitForFlow({ root, store: slowStore, engine: slowEngine, events: [], waitMs: 25, pollMs: 5, getLastChangeAt: () => Date.now() - 15 }),
    err => {
      assert.match(err.message, /Quá hạn chờ luồng HQ v2 sau \d+ms \(giới hạn 25ms\)/);
      assert.match(err.message, /"shardsActive":true/);
      assert.match(err.message, /"finishing":true/);
      assert.match(err.message, /"idleMs":\d+/);
      return true;
    },
  );
});

test('HQ CLI → gate trả đúng tác giả → tự gộp low, peer duyệt high → Lead đọc CI', { timeout: FLOW_TEST_TIMEOUT_MS }, async t => {
  const dir = fs.mkdtempSync(path.resolve('v2-'));
  const repo = path.join(dir, 'repo');
  writeFakeTaskChecks(repo);
  fs.mkdirSync(path.join(repo, 'scripts'));
  fs.writeFileSync(path.join(repo, 'scripts/module-map.mjs'),
    "import assert from 'node:assert/strict';\nassert.deepEqual(process.argv.slice(2), ['--check']);\n");

  const events = [], externalCalls = [];
  const store = createStore(path.join(dir, 'store'));
  let engine;
  const server = await listenForAgents((...args) => engine.agentOp(...args));
  t.after(async () => {
    try { await engine?.shutdown(); }
    finally { await new Promise(resolve => server.close(resolve)); }
  });
  let lastChangeAt = Date.now();
  const markProgress = () => { lastChangeAt = Date.now(); };
  const gitOps = fixtureGit(repo, branch => {
    const ticket = store.db.tickets.find(k => k.branch === branch);
    events.push(['merge', branch, ticket.gates.at(-1).ok, ticket.notes.findLast(n => n.kind === 'approve')?.by]);
    markProgress();
  });
  const shards = createShardQueue({ env: fakeNpmEnv(dir, `
    const assert = require('node:assert/strict');
    const buildId = path.join(process.env.OFFICE_DIST_DIR, 'BUILD_ID');
    const content = fs.readFileSync('a.txt', 'utf8');
    if (process.argv[3] === 'build') {
      fs.mkdirSync(process.env.OFFICE_DIST_DIR, { recursive: true });
      fs.writeFileSync(buildId, content);
    } else {
      assert.equal(process.argv[3], 'test:e2e');
      assert.ok(process.argv.includes('--shard=2/2'));
      assert.equal(fs.readFileSync(buildId, 'utf8'), content);
    }
  `) });
  engine = createEngine({ store, dataDir: dir, port: server.address().port, gitOps,
    workflow: { shards, ci: { createCI(options) {
      // Giữ hàng đợi và status thật. Runner CI không thực thi bất cứ lệnh ngoài nào.
      const ci = createCI({ ...options, run(file, args) {
        externalCalls.push([file, ...args]);
        throw new Error('CI fixture chỉ nghiệm thu trạng thái hàng đợi');
      } });
      return { ...ci, merged(ticket) {
        events.push(['ci', ticket.branch, ticket.merged]);
        markProgress();
        return ci.merged(ticket);
      } };
    } } },
  });

  const codex = writeAgent(dir, 'codex-flow', `
    const prompt = await readPrompt();
    if (process.env.HQ_AGENT === 'sol-lead') {
      if (prompt.includes('Các ticket con bạn đã chia ra')) {
        hq('done', hq('ci', 'status'));
        return;
      }
      hq('plan', 'save', 'Gộp a.txt rồi kiểm tra b.txt.');
      const low = hq('task', 'create', '--skill', 'server', '--title', 'Tạo a.txt',
        '--scope', '["a.txt"]', '--accept', 'node --test test/a.test.mjs').match(/T-\\d+/)[0];
      hq('task', 'create', '--to', 'antigravity', '--title', 'Tạo b.txt', '--depends', low,
        '--scope', '["b.txt"]', '--accept', 'node --test test/b.test.mjs', '--risk', 'high');
      hq('done', 'Đã giao hai vé');
    } else if (prompt.includes('Việc của bạn: REVIEW')) {
      hq('review', 'approve', hq('ci', 'status'));
    } else {
      // Bản đầu sai tiêu chí T-110. Tác giả sửa ngay tại worktree của lượt trước.
      const retry = fs.existsSync('a.txt');
      fs.writeFileSync('a.txt', retry ? 'codex ' + ticket + '\\n' : 'thiếu mã ticket\\n');
      if (retry) hq('checkpoint', hq('verify', 'e2e', '--shard', '2/2'));
      hq('done', hq('ci', 'status'));
    }
  `);
  const project = { id: 'v2', name: 'Fixture', repoPath: repo, allowedKinds: ['codex', 'agy'] };
  store.db.projects.push(project);
  store.agent('sol-lead').teamOnly = false;
  Object.assign(store.db.settings, { bins: { codex, agy: writeFakeAgent(dir) }, maxConcurrent: 1 });
  const root = engine.createTicket({ projectId: project.id, title: 'Nghiệm thu hai đầu ra', assignee: 'sol-lead' });

  let returned;
  store.on('change', () => {
    markProgress();
    const low = store.db.tickets.find(k => k.title === 'Tạo a.txt');
    if (!returned && low?.status === 'todo' && low.gates?.[0]?.ok === false) {
      returned = { assignee: low.assignee, reviewer: low.reviewer, merged: low.merged, events: [...events] };
    }
  });
  await waitForFlow({ root, store, engine, events, waitMs: FLOW_WAIT_MS, getLastChangeAt: () => lastChangeAt });

  const children = store.db.tickets.filter(k => k.parentId === root.id);
  assert.equal(children.length, 2);
  const [low, high] = children;
  assert.deepEqual([low.skill, low.scope, low.accept], ['server', ['a.txt'], ['node --test test/a.test.mjs']]);
  assert.deepEqual([high.risk, high.scope, high.accept, high.dependsOn],
    ['high', ['b.txt'], ['node --test test/b.test.mjs'], [low.id]]);
  assert.deepEqual(returned, { assignee: 'codex', reviewer: '', merged: false, events: [] });
  assert.equal(low.rejects, 1);
  assert.deepEqual(low.gates.map(g => g.ok), [false, true]);
  const gateLogs = low.notes.filter(n => n.kind === 'gate');
  assert.match(gateLogs[0].text, /node --test test\/a\.test\.mjs → exit 1/);
  assert.match(gateLogs[1].text, /node --test test\/a\.test\.mjs → exit 0/);
  assert.match(gateLogs[1].text, /module-map\.mjs --check → exit 0/);
  const queued = JSON.parse(low.checkpoint);
  assert.equal(queued.queued, true);
  const report = JSON.parse(fs.readFileSync(queued.report, 'utf8'));
  assert.deepEqual([report.ticket, report.shard, report.state, report.srcHash], [low.id, '2/2', 'passed', queued.sourceHash]);
  assert.ok(low.notes.some(n => n.kind === 'verify' && n.text.includes(queued.report)));
  assert.ok(store.db.messages.some(m => m.ticketId === low.id && m.to === low.assignee && m.body.includes(queued.report)));
  const runs = ticket => store.db.runs.filter(r => r.ticketId === ticket.id);
  assert.deepEqual(runs(low).map(r => [r.mode, r.agentId, r.status]),
    [['work', 'codex', 'ok'], ['work', 'codex', 'ok']]);
  assert.ok(low.notes.some(n => n.kind === 'approve' && n.by === 'hệ thống'));
  assert.deepEqual(high.gates.map(g => g.ok), [true]);
  assert.deepEqual(runs(high).map(r => [r.mode, r.agentId, r.status]),
    [['work', 'antigravity', 'ok'], ['review', 'codex', 'ok']]);
  assert.notEqual(high.reviewer, root.assignee);
  assert.notEqual(high.reviewer, high.assignee);
  assert.equal(high.reviewer, 'codex');
  assert.ok(high.notes.some(n => n.kind === 'approve' && n.by === high.reviewer));

  for (const ticket of children) {
    assert.equal(ticket.status, 'done');
    assert.equal(ticket.merged, true);
    assert.equal(ticket.approved, true);
    assert.deepEqual(ticket.files, ticket.scope);
    assert.equal(fs.readFileSync(path.join(repo, ticket.files[0]), 'utf8'), ticket.assignee + ' ' + ticket.id + '\n');
  }
  assert.deepEqual(events, [['merge', low.branch, true, 'hệ thống'], ['ci', low.branch, true],
    ['merge', high.branch, true, high.reviewer], ['ci', high.branch, true]]);
  const states = [runs(low)[1].summary, runs(high)[1].summary, root.result].map(raw => JSON.parse(raw));
  assert.deepEqual(states.map(s => [s.projectId, s.branch, s.state, s.ticket]), [
    [project.id, 'hq/integration', 'idle', undefined],
    [project.id, 'hq/integration', 'queued', low.id],
    [project.id, 'hq/integration', 'queued', high.id],
  ]);
  assert.deepEqual(externalCalls, []);
});
