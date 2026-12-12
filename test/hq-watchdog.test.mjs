import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createHq } from '../server/hq/api.mjs';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { trackScope } from '../server/hq/handover.mjs';
import { createEngine } from '../server/hq/engine.mjs';
import { createStore } from '../server/hq/store.mjs';
import { descendantCpu, monitorRun, timeBox, stallMetrics, ticketLimits } from '../server/hq/watchdog.mjs';
import { isolateHqFixtures, writeAgent } from './hq-fixture.mjs';

isolateHqFixtures();

async function until(condition, { timeout = 10_000, state = () => '' } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (condition()) return;
    await delay(20);
  }
  assert.fail('Quá hạn chờ watchdog: ' + state());
}

function fixture(t, source, { minute = 60000, cpu, eta, assignee = 'codex', relay = false, gitOps, workflow, lead = false } = {}) {
  const dir = fs.mkdtempSync(path.resolve('watch-'));
  const repo = path.join(dir, 'repo'), dataDir = path.join(dir, 'data');
  fs.mkdirSync(repo);
  const bin = writeAgent(dir, 'fake', 'const prompt = await readPrompt();\n' + source);
  const store = createStore(dataDir);
  const engine = createEngine({ store, dataDir, port: 0, gitOps, workflow, watchdog: { minute, cpu } });
  t.after(() => engine.shutdown());
  const db = store.db;
  db.projects.push({ id: 'p', name: 'Fixture', repoPath: repo, workMode: gitOps ? 'git' : 'direct', allowedKinds: ['codex', 'agy'] });
  db.settings.bins = { codex: bin, agy: bin, claude: bin };
  store.agent('antigravity').enabled = relay;
  if (lead) store.agent('sol-lead').teamOnly = false;
  const ticket = engine.createTicket({ projectId: 'p', assignee, title: 'Thử treo', scope: ['src/'], eta, accept: ['npm test'] });
  return { ticket, engine, db, repo, dataDir, wait: () => until(() => !ticket.lock && ['done', 'blocked'].includes(ticket.status)) };
}

test('time box theo vai trò, ETA và CPU chỉ tính cây con', () => {
  const box = (role, mode) => timeBox({}, { role }, mode);
  assert.deepEqual(['lead', 'dev', 'frontend', 'devops', 'tester'].map(r => box(r)), [15, 30, 30, 30, 25]);
  assert.equal(box('lead', 'review'), 10);
  assert.equal(timeBox({}, { role: 'dev' }, 'work', { timeBoxes: { dev: 19 } }), 19);
  assert.equal(timeBox({ eta: 7 }, { role: 'dev' }), 10.5);
  assert.equal(descendantCpu(9, '9 1 90\n10 9 0\n11 10 6.1\n12 1 88'), 6.1);
  assert.throws(() => ticketLimits(-5), /eta/);
  assert.throws(() => ticketLimits(5, [true]), /accept/);
});

for (const cpu of [5, 6]) test('S1 và B1 · CPU con ' + cpu + '%', async t => {
  const f = fixture(t, `
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio:'ignore'});
    fs.writeFileSync('child.pid', String(child.pid));
    setInterval(() => {}, 1000);
  `, { minute: 85, cpu: async () => cpu });
  await f.wait();
  const r = f.db.runs[0];
  assert.equal(r.stopReason.code, 'S1');
  const pid = Number(fs.readFileSync(path.join(f.repo, 'child.pid')));
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.ok(r.stopReason.minutes >= (cpu > 5 ? 20 : 10));
  assert.equal(f.ticket.notes.filter(n => n.text.includes('B1')).length, 1);
  const m = stallMetrics(f.db.runs);
  assert.deepEqual([m.b1, m.b2, m.reasons.S1], [1, 1, 1]);
  assert.ok(m.savedMin > 0 && m.lostMin > 0);
});

test('S2 vẫn dừng khi CLI liên tục phát sự kiện', async t => {
  const f = fixture(t, "setInterval(() => emit({type:'item.completed',item:{type:'agent_message',text:'Đang làm'}}), 20);",
    { minute: 100, eta: 4 });
  await f.wait();
  assert.equal(f.db.runs[0].timeBoxMin, 6);
  assert.equal(f.db.runs[0].stopReason.code, 'S2');
});

const loop = String.raw`
for (let i = 0; i < 4; i++) {
  const item = {id: 'c' + i, type:'command_execution', command: i % 2 ? "/bin/zsh -lc 'node  repair.mjs'" : 'node repair.mjs'};
  emit({type:'item.started', item});
  emit({type:'item.completed', item:{...item, exit_code:1, aggregated_output:'failed ' + i}});
}
setInterval(() => {}, 1000);`;

test('S3 → B2 không commit, có đủ 8 mục, B3 giữ nhánh, file và mở phiên khác', async t => {
  let commits = 0, worktree;
  const workflow = { gate: { runGate({ ticket, files }) {
    assert.equal(commits, 1);
    assert.equal(ticket.assignee, 'antigravity');
    assert.deepEqual(files, ['src/result.js']);
    return { ok: true };
  } } };
  const gitOps = {
    INTEGRATION: 'hq/integration',
    isRepo: () => true, ensureIntegration() {}, gitDirOf: () => '',
    ensureWorktree(repo, dir) { worktree = dir; fs.mkdirSync(dir, { recursive: true }); return { reused: false }; },
    commitAll() { commits++; }, changedFiles: () => [], aheadCount: () => 0, removeWorktree() {},
    git(dir, args) {
      if (args[0] === 'diff' && args.includes('--name-only')) {
        assert.equal(commits, 1);
        return { out: 'src/result.js\0' };
      }
      assert.equal(commits, 0);
      assert.ok(args.includes(':(glob)src/**'));
      return { out: args[0] === 'ls-files' ? 'src/result.js\0' : args[0] === 'diff' ? '1 insertion(+)' : '?? src/result.js' };
    },
  };
  const f = fixture(t, `
    if (process.env.HQ_AGENT === 'antigravity') {
      fs.writeFileSync('received', prompt);
      await waitForFile('release');
      emit({event:'result',result:{status:'SUCCESS',response:'Đã tiếp sức'}});
      return;
    }
    fs.mkdirSync('src');
    fs.writeFileSync('src/result.js', 'progress');
    fs.writeFileSync('outside', 'outside-scope');
    await waitForFile('run-loop');
    ${loop} `, { relay: true, gitOps, workflow });
  await until(() => f.engine.live.has(f.ticket.lock));
  f.engine.live.get(f.ticket.lock).run.startedAt -= 5 * 60_000;
  fs.writeFileSync(path.join(worktree, 'run-loop'), '');
  await until(() => worktree && fs.existsSync(path.join(worktree, 'received')));
  assert.equal(commits, 0);
  await f.engine.agentOp(f.engine.live.get(f.ticket.lock).run.pass, 'done', { text: 'Đã tiếp sức' });
  fs.writeFileSync(path.join(worktree, 'release'), '');
  await f.wait();
  const r = f.db.runs[0];
  assert.equal(r.stopReason.code, 'S3');
  assert.equal(commits, 1);
  assert.deepEqual(f.ticket.gates.map(g => g.ok), [true]);
  assert.equal(f.ticket.status, 'done');
  assert.equal(f.ticket.assignee, 'antigravity');
  const file = path.join(f.dataDir, 'handover', f.ticket.id, r.id + '.md');
  const report = fs.readFileSync(file, 'utf8');
  assert.equal(report.match(/^## \d\./gm).length, 8);
  for (const value of ['node repair.mjs', 'exit 1', 'failed 2', '+progress', '1 insertion(+)', f.ticket.branch]) assert.ok(report.includes(value), value);
  assert.ok(!report.includes('outside-scope'));
  assert.ok(fs.readFileSync(path.join(worktree, 'received'), 'utf8').startsWith(report.trim()));
  assert.equal(fs.readFileSync(path.join(worktree, 'src/result.js'), 'utf8'), 'progress');
  assert.equal(f.db.runs[1].resumedFrom, undefined);
});

test('S3 lỗi giống nhau, B4 lần 2 báo Lead, lần 3 dừng ở commander', async t => {
  const f = fixture(t, String.raw`
    for (let i=0; i<3; i++) emit({type:'item.completed',item:{type:'command_execution',id:i,command:'test '+i,exit_code:1,aggregated_output:'same failure'}});
    setInterval(() => {}, 1000);`, { lead: true });
  await f.wait();
  assert.equal(f.db.runs[0].stopReason.code, 'S3');
  await f.engine.commanderAction(f.ticket.id, 'retry');
  await f.wait();
  assert.equal(f.ticket.b2Count, 3);
  assert.ok(f.db.messages.some(m => m.to === 'sol-lead' && m.body.includes('lần 2')));
  assert.ok(f.db.messages.some(m => m.to === 'commander' && m.body.includes('lần 3') && m.body.includes('same failure')));
});

test('Codex nối lại rồi hoàn tất trong một lượt', async t => {
  const f = fixture(t, `
    emit({type:'error',message:'Reconnecting... 1/5'});
    emit({type:'item.completed',item:{type:'agent_message',text:'Đã hoàn tất'}});
    emit({type:'turn.completed'});`);
  await f.wait();
  assert.equal(f.ticket.status, 'done');
  assert.equal(f.db.runs.length, 1);
  assert.equal(f.db.runs[0].stopReason, undefined);
  assert.ok(f.db.runs[0].tail.some(line => line.includes('Reconnecting... 1/5')));
  assert.deepEqual(f.engine.quota().outMarks, {});
});

test('S4 · 429 chuyển ngay sang CLI khác dù CLI cũ chưa thoát', async t => {
  const f = fixture(t, String.raw`
    if (process.env.HQ_AGENT === 'codex') {
      emit({type:'error',message:'HTTP 429 Too Many Requests'});
      setInterval(() => {}, 1000);
    } else emit({event:'result',result:{status:'SUCCESS',response:'Đã nhận'}});`, { relay: true });
  await f.wait();
  assert.equal(f.db.runs[0].stopReason.cause, 'quota');
  assert.equal(f.db.runs[1].kind, 'agy');
  assert.equal(f.ticket.status, 'done');
  assert.ok(f.engine.quota().outMarks.codex > Date.now());
});

for (const [field, value] of [['code', 429], ['status', '429']]) {
  test('S4 · Antigravity → Codex khi error.' + field + ' là 429', async t => {
    const error = { [field]: value, message: 'Request rejected' };
    const f = fixture(t, `
      if (process.env.HQ_AGENT === 'antigravity') {
        emit({event:'result', result:{status:'ERROR', error:${JSON.stringify(error)}}});
        ${field === 'status' ? 'setInterval(() => {}, 1000);' : ''}
      } else {
        fs.writeFileSync('received', prompt);
        emit({type:'item.completed',item:{type:'agent_message',text:'Đã nhận'}});
        emit({type:'turn.completed'});
      }`, { assignee: 'antigravity', relay: true });
    await f.wait();
    assert.deepEqual(f.db.runs.map(r => [r.kind, r.stopReason?.cause]), [['agy', 'quota'], ['codex', undefined]]);
    const first = f.db.runs[0];
    assert.equal(first.stopReason.code, 'S4');
    assert.match(first.stopReason.reason, /HTTP 429.*Request rejected/);
    assert.ok(fs.readFileSync(path.join(f.repo, 'received'), 'utf8').startsWith(fs.readFileSync(first.handover, 'utf8').trim()));
    assert.equal(f.ticket.status, 'done');
    assert.equal(f.ticket.assignee, 'codex');
    const { outMarks } = f.engine.quota();
    assert.ok(outMarks['agy:gemini'] > Date.now());
    assert.equal(outMarks['agy:claude'], undefined);
    assert.equal(outMarks.agy, undefined);
    assert.equal(outMarks.codex, undefined);
  });
}

test('S4 · Antigravity báo lỗi 503 có số thứ tự 429 vẫn được thử lại cùng CLI', async t => {
  const f = fixture(t, `
    if (!fs.existsSync('attempted')) {
      fs.writeFileSync('attempted', '');
      emit({event:'result',result:{status:'ERROR',error:{code:503,message:'Failed indexing file 429 of 600'}}});
    } else emit({event:'result',result:{status:'SUCCESS',response:'Đã thử lại'}});`,
  { assignee: 'antigravity', relay: true });
  await f.wait();
  assert.deepEqual(f.db.runs.map(r => [r.kind, r.stopReason?.cause]), [['agy', 'exit'], ['agy', undefined]]);
  assert.deepEqual(f.engine.quota().outMarks, {});
  assert.equal(f.ticket.status, 'done');
});

test('S4 · số thứ tự 429 và thông tin hạn mức không khóa CLI', async t => {
  const f = fixture(t, `
    console.error('INFO indexing file 429 of 600');
    console.error('INFO rate limit remaining: 429');
    emit({type:'item.completed',item:{type:'agent_message',text:'Đã lập chỉ mục'}});
    emit({type:'turn.completed'});`);
  await f.wait();
  assert.deepEqual(f.engine.quota().outMarks, {});
  assert.equal(f.ticket.status, 'done');
  assert.equal(f.db.runs[0].stopReason, undefined);
});

test('S4 · khi CLI thoát lỗi, dòng tiến độ có chữ quota không đổi nguyên nhân', async t => {
  const f = fixture(t, `
    console.error('INFO indexing quota.md file 429 of 600');
    console.error('Connection lost');
    process.exitCode = 1;`);
  await f.wait();
  assert.deepEqual(f.db.runs.map(r => r.stopReason.cause), ['exit', 'exit']);
  assert.deepEqual(f.engine.quota().outMarks, {});
});

test('B2 · giữ trạng thái đang làm trong lúc ghi chậm, báo quota trước khi chặn', async t => {
  const f = fixture(t, `
    await waitForFile('continue');
    emit({type:'turn.failed',error:{status:429,message:'Request rejected'}});
    setInterval(() => {}, 1000);`);
  await until(() => f.engine.live.has(f.ticket.lock));
  const { scopeTracker, run } = f.engine.live.get(f.ticket.lock);
  const report = scopeTracker.report;
  let release, writing = false;
  const gate = new Promise(resolve => { release = resolve; });
  scopeTracker.report = async git => {
    writing = true;
    await gate;
    return report(git);
  };
  fs.writeFileSync(path.join(f.repo, 'continue'), '');
  try {
    await until(() => writing);
    assert.equal(f.ticket.status, 'doing');
    assert.equal(run.status, 'running');
    assert.equal(f.ticket.handover, undefined);
  } finally {
    release();
  }
  await until(() => f.ticket.status === 'blocked');
  assert.ok(fs.existsSync(f.ticket.handover));
  assert.equal(run.stopReason.cause, 'quota');
  assert.equal(f.ticket.notes.at(-1).kind, 'quota');
  assert.ok(f.db.messages.some(m => m.to === 'commander' && m.body.includes('hết hạn mức')));
});

test('S4 · sandbox từ chối hai lần, không tiếp sức', async t => {
  const f = fixture(t, "console.error('Permission denied'); console.error('Permission denied'); setInterval(() => {}, 1000);", { relay: true });
  await f.wait();
  assert.equal(f.db.runs[0].stopReason.cause, 'permission');
  assert.equal(f.db.runs.length, 1);
  assert.ok(f.db.messages.some(m => m.to === 'commander'));
});

for (const progress of ['outside', 'src/a.js', 'checkpoint']) test('S5 · cache và ' + progress, async t => {
  const f = fixture(t, `
    fs.mkdirSync('src');
    fs.writeFileSync(${JSON.stringify(progress)}, 'done');
    if (${progress === "checkpoint"}) await waitForFile('continue');
    emit({type:'item.completed',item:{type:'agent_message',text:'Đã xong'}});
    emit({type:'turn.completed',usage:{input_tokens:2000001,cached_input_tokens:1900000,output_tokens:50}});`);
  if (progress === 'checkpoint') {
    await until(() => fs.existsSync(path.join(f.repo, 'checkpoint')));
    await f.engine.agentOp(f.engine.live.get(f.ticket.lock).run.pass, 'checkpoint', { text: 'Đã điều tra' });
    fs.writeFileSync(path.join(f.repo, 'continue'), '');
  }
  await f.wait();
  if (progress === 'outside') assert.equal(f.db.runs[0].stopReason.code, 'S5');
  else assert.equal(f.ticket.status, 'done');
});

test('S3 · không tính lời nói, đối số chứa retry hoặc đếm đôi lời và lệnh', async () => {
  const run = { startedAt: Date.now(), timeBoxMin: 30 };
  let checks = 0;
  const watch = monitorRun({ run, stop() {}, warn() {}, changed: async () => { checks++; return false; } });
  for (const text of ['Không chạy lại lệnh đó', 'Chưa cần chạy lại test', 'Đừng chạy lại CI']) {
    watch.event({ t: 'text', text });
  }
  for (const command of ['grep retry src/a', 'npm test', 'npm test', 'npm test']) {
    watch.event({ t: 'text', text: 'Chạy lại test' });
    watch.event({ t: 'tool', input: { command } });
  }
  await watch.close();
  assert.equal(run.stopReason, undefined);
  assert.equal(checks, 0);
});

function commandMonitor(minutes, changed = async () => false) {
  const run = { startedAt: Date.now() - minutes * 60_000, timeBoxMin: 30 };
  const watch = monitorRun({ run, stop() {}, warn() {}, changed });
  let nextId = 0;
  function start(command) {
    const id = ++nextId;
    watch.event({ t: 'tool', id, input: { command } });
    return (failed = false, error = 'kết quả ' + id) => watch.event({ t: 'toolDone', id, failed, error });
  }
  return { run, watch, start };
}

test('R-256 · sửa lookups.js, kiểm tra và thử Chromium hai lần ở phút 2,03', async () => {
  const { run, watch, start } = commandMonitor(2.03);
  const prefix = 'PATH=/opt/homebrew/opt/node@24/bin:$PATH ';
  const lint = "/bin/zsh -lc '" + prefix + "npx eslint server/hq/ui/app.js server/hq/ui/lookups.js'";
  const inbox = '/project/data/hq/bin/hq inbox';
  const chromium = prefix + `node --input-type=module -e 'import { chromium } from "@playwright/test"; await chromium.launch()'`;
  start(inbox)();
  watch.event({ t: 'tool', name: 'Edit', input: { file_path: 'server/hq/ui/lookups.js' } });
  start(lint)();
  start(prefix + 'node --test test/hq-drive.test.mjs')(true, 'failed');
  start('ls "$HOME/Library/Caches/ms-playwright"')();
  start("ls /Applications | grep -E 'Chrome|Chromium|Safari'")();
  start(inbox)();
  start(lint)();
  start('shasum -a 256 server/hq/ui/app.js server/hq/ui/lookups.js')();
  start(chromium)(true, 'browserType.launch: EPERM: operation not permitted, mkdtemp');
  // Lần thử thứ hai trong log R-256 chỉ có trạng thái failed.
  start(chromium)(true, 'failed');
  start(inbox)();
  await watch.close();
  assert.equal(run.stopReason, undefined);
});

test('S3 · lệnh đọc và kiểm tra được lặp sau năm phút', async () => {
  let snapshots = 0;
  const { run, watch, start } = commandMonitor(6, async () => { snapshots++; return false; });
  for (const command of [
    "/bin/zsh -lc 'PATH=/node/bin:$PATH npx eslint src'", 'node --test test/a.mjs', 'npm test',
    'npm run lint', 'npx tsc --noEmit', 'git status', 'git diff', 'git log', 'shasum -a 256 src/a',
    'ls', 'cat src/a', "sed -n '1,5p' src/a", 'grep x src/a', 'rg x 2>&1 | head', 'head src/a', 'tail src/a',
    '/project/bin/hq inbox', 'hq msg send --body "x; y"', 'hq checkpoint ok',
  ]) for (let i = 0; i < 4; i++) start(command)(true);
  await watch.close();
  assert.equal(snapshots, 0);
  assert.equal(run.stopReason, undefined);
});

for (const minutes of [4, 5]) test('S3 · cùng lệnh lỗi 4 lần ở phút ' + minutes, async () => {
  const { run, watch, start } = commandMonitor(minutes);
  for (let i = 0; i < 4; i++) start('node repair.mjs')(true);
  await watch.close();
  if (minutes < 5) assert.equal(run.stopReason, undefined);
  else assert.match(run.stopReason.reason, /Cùng lệnh 4 lần/);
});

for (const minutes of [4, 5]) test('S3 · ba lần chạy lại xen kẽ ở phút ' + minutes, async () => {
  const { run, watch, start } = commandMonitor(minutes);
  for (const command of ['a', 'b', 'a', 'b', 'a']) start(command)(true);
  await watch.close();
  if (minutes < 5) assert.equal(run.stopReason, undefined);
  else assert.match(run.stopReason.reason, /3 lần không đổi/);
});

test('S3 · lệnh thành công và các lần còn đang chạy không phải retry', async () => {
  const { run, watch, start } = commandMonitor(6);
  for (let i = 0; i < 5; i++) start('repair')();
  const jobs = Array.from({ length: 4 }, () => start('repair'));
  jobs.pop()();
  for (const done of jobs.reverse()) done(true);
  start('repair')(true);
  await watch.close();
  assert.equal(run.stopReason, undefined);
});

test('S3 · đổi scope trong khi chạy lệnh khác đặt lại cả hai bộ đếm', async () => {
  const scopes = [false, false, false, true, false, false, false];
  const { run, watch, start } = commandMonitor(6, async () => scopes.shift());
  for (let i = 0; i < 3; i++) start('repair')(true);
  start('generate')();
  for (let i = 0; i < 3; i++) start('repair')(true);
  await watch.close();
  assert.deepEqual(scopes, []);
  assert.equal(run.stopReason, undefined);
});

test('S3 · lệnh sửa sau lệnh đọc và eslint --fix vẫn được theo dõi', async () => {
  for (const cmd of ['cat src/a && node repair.mjs', 'npx eslint --fix src/a']) {
    const { run, watch, start } = commandMonitor(6);
    for (let i = 0; i < 4; i++) start(cmd)(true);
    await watch.close();
    assert.match(run.stopReason.reason, /Cùng lệnh 4 lần/);
  }
});

test('B0 cô lập khi khóa mặc định đang bận', async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'occupied-verify-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const lock = path.join(temp, 'hypexus-verify.lock');
  fs.mkdirSync(lock);
  const owner = path.join(lock, 'owner.json');
  fs.writeFileSync(owner, 'khóa giả');
  const env = { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp };
  delete env.NODE_TEST_CONTEXT;
  let stdout;
  try {
    ({ stdout } = await promisify(execFile)(process.execPath, [
      '--test', '--test-reporter=tap', '--test-name-pattern=^B0 · từ CLI', fileURLToPath(import.meta.url),
    ], { env, timeout: 90_000 }));
  } catch (error) {
    t.diagnostic(`Kết quả B0 con:\n${error.stdout || ''}\n${error.stderr || ''}`);
    throw error;
  }
  assert.match(stdout, /# pass 1\b/);
  assert.equal(fs.readFileSync(owner, 'utf8'), 'khóa giả');
});

test('B0 · từ CLI qua server giả: ETA, nhiều accept, checkpoint, verify nền và Cài đặt', async t => {
  const dir = fs.mkdtempSync(path.resolve('verify-watch-'));
  const server = http.createServer((req, res) => hq.handle(req, res, new URL(req.url, 'http://localhost')));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const hq = createHq({ dataDir: dir, port, isLoopback: () => true });
  t.after(async () => { await hq.engine.shutdown(); server.close(); });
  const repo = path.join(dir, 'repo');
  for (const name of ['test', 'tests/unit']) fs.mkdirSync(path.join(repo, name), { recursive: true });
  fs.writeFileSync(path.join(repo, 'test', 'ok.test.mjs'), `
    import fs from 'node:fs';
    import { setTimeout } from 'node:timers/promises';
    while (!fs.existsSync('pending-status')) await setTimeout(25);
    fs.writeFileSync('tested', 'ok');
  `);
  const bin = writeAgent(dir, 'fake', `
    await readPrompt();
    if (ticket === 'T-1') {
      hq('task','create','--to','codex','--title','Con','--scope','["src/"]','--eta','8','--accept','node --version','--accept=npm test');
      hq('checkpoint','Đã tạo vé');
      fs.writeFileSync('response', hq('verify','test','--background'));
      let status = hq('verify','status');
      fs.writeFileSync('pending-status', status);
      // Đọc API trong cùng tiến trình khi chờ PowerShell, kiểm trạng thái cuối bằng CLI.
      const deadline = Date.now() + (process.platform === 'win32' ? 50_000 : 8_000);
      while (status === 'hq verify test đang chạy ở nền' && Date.now() < deadline) {
        await delay(100);
        const response = await fetch(process.env.HQ_URL + '/hq/agent/verify-status', {
          method: 'POST', headers: { 'X-HQ-Pass': process.env.HQ_RUN_PASS }, body: '{}',
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        status = result.out;
      }
      status = hq('verify','status');
      fs.writeFileSync('final-status', status);
      if (status !== 'hq verify test đạt') throw new Error('B0 kết thúc chờ: ' + status);
    }
    hq('done','Xong');
  `);
  const { db } = hq.store;
  Object.assign(db.settings, { bins: { codex: bin, agy: bin, claude: bin }, autoRun: false });
  const settings = values => fetch('http://127.0.0.1:' + port + '/hq/api/settings', {
    method: 'POST', headers: { 'X-HQ': '1' }, body: JSON.stringify({ timeBoxes: values }),
  });
  assert.equal((await settings({ dev: -1 })).status, 400);
  assert.equal((await (await settings({ dev: 33 })).json()).settings.timeBoxes.tester, 25);
  db.projects.push({ id: 'p', name: 'Fixture', repoPath: repo, workMode: 'direct' });
  const ticket = hq.engine.createTicket({ projectId: 'p', assignee: 'codex', title: 'Nền' });
  const diagnostics = () => {
    const run = db.runs[0];
    const log = run && path.join(hq.engine.runsDir, run.id + '.log');
    const output = log && fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('### OUTPUT\n')[1] : '';
    return JSON.stringify({ status: ticket.status, lock: ticket.lock, verification: run?.verification,
      stop: run?.stopReason, output: output?.slice(-4000) });
  };
  db.settings.autoRun = true;
  hq.engine.kick();
  await until(() => !ticket.lock && (ticket.status === 'blocked' || ticket.status === 'waiting' || ticket.status === 'done'), {
    timeout: process.platform === 'win32' ? 60_000 : 10_000,
    state: diagnostics,
  });
  db.settings.autoRun = false;
  assert.equal(db.runs[0].timeBoxMin, 33);
  assert.equal(db.tickets[1]?.eta, 8, db.runs[0].summary);
  assert.deepEqual(db.tickets[1].accept, ['node --version', 'npm test']);
  assert.equal(ticket.checkpoint, 'Đã tạo vé');
  assert.match(fs.readFileSync(path.join(repo, 'response'), 'utf8'), /đang chạy ở nền/);
  assert.equal(db.runs[0].verification, 'hq verify test đạt', diagnostics());
  assert.equal(fs.readFileSync(path.join(repo, 'pending-status'), 'utf8'), 'hq verify test đang chạy ở nền');
  assert.equal(fs.readFileSync(path.join(repo, 'tested'), 'utf8'), 'ok');
  assert.equal(fs.readFileSync(path.join(repo, 'final-status'), 'utf8'), db.runs[0].verification);
});

for (const code of [0, 7]) test('B0 · agent thoát ' + code + ' khi worker còn chạy', async t => {
  const f = fixture(t, `
    while (!fs.existsSync('agent-exit')) await delay(25);
    emit({type:'item.completed',item:{type:'agent_message',text:'Kết thúc'}});
    process.exitCode = ${code};
  `);
  for (const name of ['test', 'tests/unit']) fs.mkdirSync(path.join(f.repo, name), { recursive: true });
  fs.writeFileSync(path.join(f.repo, 'test', 'pending.test.mjs'), `
    import fs from 'node:fs';
    import { setTimeout } from 'node:timers/promises';
    fs.writeFileSync('test-start', '');
    while (!fs.existsSync('test-release')) await setTimeout(25);
  `);
  await until(() => f.engine.live.has(f.ticket.lock));
  f.db.settings.autoRun = false;
  const live = f.engine.live.get(f.ticket.lock);
  const wait = { timeout: process.platform === 'win32' ? 60_000 : 10_000,
    state: () => fs.readFileSync(path.join(f.engine.runsDir, live.run.id + '.log'), 'utf8').split('### OUTPUT\n')[1]?.slice(-4000) };
  await f.engine.agentOp(live.run.pass, 'verify', { kind: 'test', background: true });
  await until(() => fs.existsSync(path.join(f.repo, 'test-start')), wait);
  fs.writeFileSync(path.join(f.repo, 'agent-exit'), '');
  if (code === 0) {
    await until(() => live.finishing, wait);
    assert.equal(f.ticket.lock, live.run.id);
    assert.equal(live.run.verification, 'hq verify test đang chạy ở nền');
    fs.writeFileSync(path.join(f.repo, 'test-release'), '');
  }
  await until(() => !f.ticket.lock, wait);
  if (code === 0) assert.equal(live.run.verification, 'hq verify test đạt', wait.state());
  else assert.match(live.run.verification, /hq verify test lỗi \(.+, agent thoát 7\)/, wait.state());
});

test('QA báo lỗi mở ngay một vé sửa cho Lead trong khi QA còn chạy', async t => {
  const f = fixture(t, 'setInterval(() => {}, 1000);', { lead: true });
  f.db.agents.find(a => a.id === 'codex').role = 'tester';
  await until(() => f.engine.live.has(f.ticket.lock));
  f.db.settings.autoRun = false;
  const pass = f.engine.live.get(f.ticket.lock).run.pass;
  const bug = () => f.engine.agentOp(pass, 'qa-bug', { title: 'Logo 404', body: 'Trang chat thiếu ảnh', scope: ['public/logo.svg'] });
  await bug();
  await bug();
  assert.equal(f.ticket.status, 'doing');
  assert.equal(f.db.tickets.length, 2);
  assert.equal(f.db.tickets[1].assignee, 'sol-lead');
  assert.deepEqual(f.db.tickets[1].dependsOn, []);
});

test('Direct với scope src/ ghi patch cho file lồng và bỏ qua thư mục ngoài scope', async () => {
  const worktree = fs.mkdtempSync(path.resolve('scope-watch-'));
  const file = path.join(worktree, 'src', 'nested', 'a.js');
  const outside = path.join(worktree, 'src-other', 'nested', 'a.js');
  for (const name of [file, outside]) {
    fs.mkdirSync(path.dirname(name), { recursive: true });
    fs.writeFileSync(name, 'A');
  }
  const tracker = await trackScope({ worktree, scope: ['src/'] });
  fs.writeFileSync(outside, 'outside-scope');
  assert.equal(await tracker.changed('start'), false);
  assert.equal(await tracker.changed('retry'), false);

  fs.writeFileSync(file, 'B');
  assert.equal(await tracker.changed('start'), true);
  assert.equal(await tracker.changed('retry'), true);
  assert.equal(await tracker.changed('retry'), false);
  const diff = await tracker.report(null);
  assert.ok(diff.includes('--- a/src/nested/a.js\n+++ b/src/nested/a.js\n'));
  assert.match(diff, /-A\n\+B/);
  assert.doesNotMatch(diff, /src-other|outside-scope/);
});

test('Direct chỉ tính thay đổi trong glob và phát hiện khôi phục nội dung', async () => {
  const worktree = fs.mkdtempSync(path.resolve('scope-watch-'));
  const file = path.join(worktree, 'src', 'nested', 'a1.js');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'A');
  const tracker = await trackScope({ worktree, scope: ['src/**/a?.js'] });
  fs.writeFileSync(path.join(worktree, 'src', 'ignore.js'), 'out');
  assert.equal(await tracker.changed('retry'), false);
  fs.writeFileSync(file, 'B');
  assert.equal(await tracker.changed('retry'), true);
  assert.equal(await tracker.changed('retry'), false);
  const diff = await tracker.report(null);
  assert.match(diff, /-A\n\+B/);
  assert.doesNotMatch(diff, /ignore/);
  fs.writeFileSync(file, 'A');
  assert.equal(await tracker.changed('start'), false);
});
