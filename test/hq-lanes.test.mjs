import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import { promisify } from 'node:util';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createHq } from '../server/hq/api.mjs';
import { normalizeScope, relatedRoots, scopesOverlap, reservationScope } from '../server/hq/lanes.mjs';
import { initRepo, ensureIntegration, ensureWorktree, git } from '../server/hq/git.mjs';
import { freePort } from '../server/hq/verify.mjs';
import { fakeNpmEnv, hqScript, isolateHqFixtures, linkDirectory, writeAgent } from './hq-fixture.mjs';

isolateHqFixtures();

function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-lanes-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  return root;
}

test('scope bao cả file tương lai, tiền tố và glob nhiều cấp', () => {
  for (const [a, b, overlap] of [
    ['src/a*.js', 'src/*b.js', true], ['src/a?.js', 'src/a.js', false],
    ['src/**/x', 'src/x', true], ['src/**/x', 'src/a/b/x/new', true],
    ['src/**/a*.js', 'src/future/ab.js', true], ['café/', 'cafe\u0301/a', true],
    ['one/', 'one/two', true], ['test/', 'tests/', false], ['a', 'a/b', true],
    ['src/a*.js', 'src/b*.js', false], ['Đội/', 'đội/test', true], ['a?.js', 'aß.js', true],
  ]) {
    assert.equal(scopesOverlap([a], [b]), overlap, a + ' / ' + b);
    assert.equal(scopesOverlap([b], [a]), overlap);
  }
  assert.ok(scopesOverlap([], ['x']));
  const repo = path.resolve('repo');
  assert.ok(relatedRoots(repo, path.join(repo, 'sub')));
  assert.equal(relatedRoots(repo, path.resolve('repo2')), false);
});

test('scope từ chối đầu vào sai và alias, giữ khóa rộng khi glob có alias', (t) => {
  const root = temporary(t);
  const target = path.join(root, 'target');
  fs.mkdirSync(target);
  linkDirectory(target, path.join(root, 'alias'));
  for (const bad of [null, 'src', [''], ['/tmp'], ['a/../x'], ['src/[abc]'], ['a/**x'], ['alias/file']]) {
    assert.throws(() => normalizeScope(root, bad));
  }
  fs.writeFileSync(path.join(root, 'original'), '');
  fs.linkSync(path.join(root, 'original'), path.join(root, 'duplicate'));
  assert.throws(() => normalizeScope(root, ['duplicate']), /liên kết/);
  assert.deepEqual(normalizeScope(root, ['src/a', 'src/a']), ['src/a']);
  assert.deepEqual(reservationScope(root, ['*/a']), []);
});

test('worktree mới và dùng lại nạp được dependency, git giữ cây sạch', async (t) => {
  const root = temporary(t), repo = path.join(root, 'repo'), wt = path.join(root, 'ticket');
  const pkg = path.join(repo, 'node_modules', 'dep');
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, 'index.js'), 'module.exports = 34;');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n');
  await initRepo(repo);
  await ensureIntegration(repo, 'main');
  for (const reused of [false, true]) {
    assert.equal((await ensureWorktree(repo, wt, 'hq/t-34')).reused, reused);
    assert.equal(fs.realpathSync.native(path.join(wt, 'node_modules')), fs.realpathSync.native(path.dirname(pkg)));
    assert.equal(execFileSync(process.execPath, ['-p', 'require("dep")'], { cwd: wt, encoding: 'utf8' }).trim(), '34');
    assert.equal((await git(wt, ['status', '--porcelain'])).out, '');
  }
});

async function until(check) {
  for (let i = 0; i < 600; i++) {
    const result = check();
    if (result) return result;
    await delay(20);
  }
  assert.fail('Làn chưa đến trạng thái mong đợi');
}

test('làn direct giữ scope từ starting tới khi nhóm thoát, reader chạy cạnh writer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-live-'));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(dir, 'helper.cjs'), `
    process.on('SIGTERM', () => {});
    const fs = require('node:fs');
    fs.writeFileSync('orphan.tmp', String(process.pid));
    fs.renameSync('orphan.tmp', 'orphan.pid');
    setTimeout(() => process.exit(0), 30_000);
  `);
  const checkCwd = `if (fs.realpathSync.native(cwd) !== fs.realpathSync.native(${JSON.stringify(repo)})) throw new Error('Sai thư mục dự án');`;
  const fake = writeAgent(dir, 'fake', `
    ${checkCwd}
    await readPrompt();
    if (fs.existsSync('orphan-test')) {
      spawn(process.execPath, [${JSON.stringify(path.join(dir, 'helper.cjs'))}], { stdio: 'ignore' }).unref();
    }
    await waitForFile(ticket + '.release');
    emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Đã hoàn tất lượt trong làn.' } });
  `);
  const agy = writeAgent(dir, 'fake-agy', `
    ${checkCwd}
    await readPrompt();
    fs.writeFileSync(ticket + '.started', '');
    await waitForFile(ticket + '.release');
    emit({ event: 'result', result: { status: 'SUCCESS', response: 'Đã kiểm tra' } });
  `);
  let nextAfterCancel, orphanPid, orphanStateAtStart;
  // Mô phỏng lượt im lặng, không phụ thuộc mức CPU lúc fixture khởi động trên CI.
  const { engine, store } = createHq({ dataDir: dir, port: 0, isLoopback: () => true, watchdog: { cpu: async () => 0 }, emitHook(event) {
    if (event.hook_event_name !== 'SessionStart' || !nextAfterCancel || !event.hq_name.endsWith(' · ' + nextAfterCancel.id)) return;
    try {
      process.kill(orphanPid, 0);
      orphanStateAtStart = 'alive';
    } catch (err) {
      orphanStateAtStart = err.code;
    }
  } });
  Object.assign(store.db.settings, { autoRun: false, bins: { codex: fake, agy }, maxConcurrent: 5 });
  store.db.projects.push({ id: 'p', name: 'Fixture', repoPath: repo, workMode: 'direct' });
  store.agent('codex').maxParallel = 5;
  store.db.agents.push({ ...store.agent('codex'), id: 'audit', role: 'security' });
  const add = (scope, assignee = 'codex') => engine.createTicket({ projectId: 'p', assignee, title: 'Thử', scope });
  const live = (t) => [...engine.live.values()].find((l) => l.ticket === t);
  const release = (t) => fs.writeFileSync(path.join(repo, t.id + '.release'), '');
  try {
    const a = add(['a']), b = add(['b']), same = add(['a']), full = add([]), late = add(['c']);
    delete full.scope; // Vé cũ nạp từ trước T-34.
    const depends = engine.createTicket({ projectId: 'p', assignee: 'codex', title: 'Đọc kết quả', scope: ['d'], dependsOn: [late.id] });
    store.db.settings.autoRun = true; engine.kick();
    await until(() => live(a) && live(b));
    assert.equal(same.status, 'todo');
    assert.equal(late.status, 'todo');
    await engine.agentOp(live(a).run.pass, 'done', { text: 'xong' });
    assert.equal(same.status, 'todo');
    release(a); release(b);
    await until(() => live(same)); release(same);
    await until(() => live(full));
    const reader = add([], 'audit');
    await until(() => live(reader));
    await assert.rejects(engine.agentOp(live(reader).run.pass, 'image', { text: 'x' }), /chỉ đọc/);
    await assert.rejects(engine.agentOp(live(reader).run.pass, 'verify', { kind: 'build' }), /lượt ghi/);
    assert.equal(late.status, 'todo');
    release(full); release(reader);
    await until(() => live(late));
    await engine.agentOp(live(late).run.pass, 'done', { text: 'bàn giao' });
    assert.equal(depends.status, 'todo');
    release(late);
    await until(() => live(depends));
    assert.equal(late.status, 'done');
    assert.equal(late.merged, true);
    release(depends);
    await until(() => !engine.live.size && depends.status === 'done');

    for (const [firstScope, secondScope, overlap] of [
      ['future/a*.js', 'future/*b.js', true],
      ['future/**/x', 'future/next/x', true],
      ['src/', 'src/new/file', true],
      ['test/', 'tests/', false],
    ]) {
      const writer = add([firstScope]), second = add([secondScope], 'antigravity');
      await until(() => live(writer));
      if (overlap) assert.equal(second.status, 'todo');
      else await until(() => fs.existsSync(path.join(repo, second.id + '.started')));
      release(writer);
      await until(() => fs.existsSync(path.join(repo, second.id + '.started')));
      if (overlap) assert.equal(writer.merged, true);
      release(second);
      await until(() => writer.merged && second.merged && !engine.live.size);
    }

    // Giữ làn đến khi cả tiến trình con dừng. POSIX chờ tăng cấp từ TERM sang KILL.
    fs.writeFileSync(path.join(repo, 'orphan-test'), '');
    const cancelled = add(['z']), next = add(['z']);
    nextAfterCancel = next;
    await until(() => live(cancelled) && fs.existsSync(path.join(repo, 'orphan.pid')));
    fs.unlinkSync(path.join(repo, 'orphan-test'));
    orphanPid = Number(fs.readFileSync(path.join(repo, 'orphan.pid'), 'utf8'));
    assert.ok(Number.isSafeInteger(orphanPid) && orphanPid > 0);
    process.kill(orphanPid, 0);
    await engine.commanderAction(cancelled.id, 'cancel');
    if (process.platform !== 'win32') {
      await delay(100);
      assert.equal(next.status, 'todo');
      await assert.rejects(engine.commanderAction(cancelled.id, 'retry'), /Đang có lượt chạy/);
      process.kill(orphanPid, 0);
    }
    await until(() => live(next));
    assert.equal(orphanStateAtStart, 'ESRCH');
    release(next);
    await until(() => !engine.live.size && next.status === 'done');

    const downstream = engine.createTicket({ projectId: 'p', assignee: 'codex', title: 'Chờ thay thế', dependsOn: [cancelled.id] });
    const replacement = engine.createTicket({ projectId: 'p', assignee: 'codex', title: 'Thay thế', replaces: cancelled.id });
    await until(() => live(replacement));
    assert.equal(downstream.status, 'todo');
    release(replacement);
    await until(() => live(downstream));
    assert.ok(replacement.merged);
    release(downstream);
    await until(() => downstream.merged);

    store.db.settings.runTimeoutMin = 0.01;
    const timed = add(['future/*.js']), afterTimeout = add(['future/new.js']);
    await until(() => live(timed));
    assert.equal(afterTimeout.status, 'todo');
    store.db.settings.runTimeoutMin = 5;
    await until(() => live(afterTimeout));
    assert.equal(timed.status, 'blocked');
    assert.ok(timed.notes.some((n) => n.text.includes('Không có phản hồi')));
    release(afterTimeout);
    await engine.commanderAction(timed.id, 'retry');
    await until(() => live(timed));
    release(timed);
    await until(() => timed.merged && !engine.live.size);
  } finally {
    store.db.settings.autoRun = false;
    for (const id of engine.live.keys()) engine.stopRun(id);
    await until(() => !engine.live.size);
    store.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CTO giao một thành viên, chờ con và nhận báo cáo theo ticket', async (t) => {
  const dir = temporary(t);
  const { engine, store } = createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  store.db.settings.autoRun = false;
  const team = store.db.teams.find((x) => x.positions.some((p) => p.role === 'dev' && p.agentId));
  const dev = team.positions.find((p) => p.role === 'dev').agentId;
  const cto = store.agent(store.db.settings.ctoAgentId);
  store.db.projects.push({ id: 'p', name: 'Fixture', teamId: team.id, repoPath: dir, workMode: 'direct' });
  const parent = engine.createTicket({ projectId: 'p', assignee: cto.id, title: 'Việc nhỏ' });
  engine.live.set('fixture', { run: { pass: 'pass' }, ticket: parent, mode: 'work', agent: { ...cto, teamId: team.id } });
  const args = { to: dev, title: 'Sửa một file', scope: ['x.js'] };
  const op = (cmd, data) => engine.agentOp('pass', cmd, data);
  try {
    await assert.rejects(op('task-create', { ...args, directToMember: true }), /kế hoạch/);
    await op('plan-save', { text: 'Sửa x.js rồi thử lại' });
    await assert.rejects(op('task-create', args), /không được giao/);
    const rosterCto = engine.live.get('fixture').agent;
    rosterCto.role = 'dev';
    await assert.rejects(op('task-create', { ...args, directToMember: true }), /Đường tắt/);
    rosterCto.role = 'cto';
    rosterCto.teamId = 'phong-khac';
    await assert.rejects(op('task-create', { ...args, directToMember: true }), /phòng ban/);
    rosterCto.teamId = team.id;
    const perms = rosterCto.perms;
    rosterCto.perms = { ...perms, createTicket: false };
    await assert.rejects(op('task-create', { ...args, directToMember: true }), /không có quyền tạo ticket/);
    rosterCto.perms = { ...perms, assign: ['self'] };
    await assert.rejects(op('task-create', { ...args, directToMember: true }), /Đường tắt/);
    rosterCto.perms = perms;
    store.agent(dev).enabled = false;
    await assert.rejects(op('task-create', { ...args, directToMember: true }), /đang tắt/);
    store.agent(dev).enabled = true;
    await op('task-create', { ...args, directToMember: true });
    await assert.rejects(op('task-create', { ...args, directToMember: true }), /một thành viên/);
    const child = store.db.tickets.at(-1);
    assert.equal(child.delegatedBy, cto.id);
    assert.equal(child.parentId, parent.id);
    parent.status = 'waiting';
    await engine.commanderAction(child.id, 'cancel');
    assert.equal(parent.status, 'todo');
    parent.status = 'waiting';
    await assert.rejects(engine.commanderAction(parent.id, 'approve'), /ticket con/);
    await assert.rejects(op('task-create', { ...args, directToMember: true }), /một thành viên/);
    await op('task-create', { ...args, directToMember: true, replaces: child.id });
    const replacement = store.db.tickets.at(-1);
    assert.equal(child.replacedBy, replacement.id);
    assert.equal(replacement.replaces, child.id);
    await assert.rejects(engine.commanderAction(child.id, 'retry'), /thay thế/);
    assert.deepEqual(child.scope, args.scope);
    parent.status = 'waiting'; replacement.status = 'review';
    await engine.commanderAction(replacement.id, 'approve');
    assert.equal(parent.status, 'todo');
    assert.equal(store.db.messages.at(-1).to, cto.id);
  } finally { engine.live.delete('fixture'); store.flush(); }
});

test('lượt mất dấu PID giữ khóa qua nhiều lần khởi động lại', async (t) => {
  const dir = temporary(t);
  const mk = () => createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  const a = mk();
  a.store.db.settings.autoRun = false;
  a.store.db.projects.push({ id: 'p', name: 'Fixture', repoPath: dir, workMode: 'direct' });
  const ticket = a.engine.createTicket({ projectId: 'p', assignee: 'codex', title: 'Việc' });
  Object.assign(ticket, { status: 'doing', lock: 'R-99' });
  a.store.flush();
  const b = mk(); b.store.flush();
  const c = mk();
  assert.equal(c.store.ticket(ticket.id).status, 'blocked');
  await assert.rejects(c.engine.commanderAction(ticket.id, 'retry'), /xác minh/);
  await c.engine.commanderAction(ticket.id, 'retry', { note: 'đã kiểm tra tiến trình' });
  assert.equal(c.store.ticket(ticket.id).status, 'todo');
  c.store.flush();
});

test('tìm nhóm cổng động thử lại khi cổng bị từ chối hoặc đã dùng', async () => {
  let baseCalls = 0;
  const result = await freePort(async port => {
    if (port === 0) return 40000 + 100 * baseCalls++;
    if (port <= 32000 || port === 40007) throw Object.assign(new Error('reserved'), { code: 'EACCES' });
    if (port === 40147) throw Object.assign(new Error('busy'), { code: 'EADDRINUSE' });
    return port;
  });
  assert.equal(result, 40200);
  assert.equal(baseCalls, 3);
});

for (const step of [0, 1]) {
  test(`tìm nhóm cổng khi hệ điều hành cấp cổng ${step ? 'liền nhau' : 'lặp lại'} sát dải dành riêng`, async () => {
    let dynamicCalls = 0;
    const fixedProbes = [];
    const result = await freePort(async port => {
      if (port === 0) return 50000 + step * dynamicCalls++;
      if (port >= 50007 && port <= 50038) throw Object.assign(new Error('reserved'), { code: 'EACCES' });
      if (port >= 20000 && port <= 32000) {
        fixedProbes.push(port);
        if (fixedProbes.length === 1) throw Object.assign(new Error('busy base'), { code: 'EADDRINUSE' });
      }
      return port;
    });
    assert.equal(dynamicCalls, 0);
    assert.ok(Math.abs(result - fixedProbes[0]) > 47);
    const offsets = [0, 7, 30, 31, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47];
    assert.deepEqual(fixedProbes.slice(1), offsets.map(offset => result + offset));
  });
}

test('tìm nhóm cổng dừng sau 32 lần khi hết cổng', async () => {
  const attempts = [];
  await assert.rejects(freePort(async port => {
    attempts.push(port);
    if (port === 0 || port === 50000) return 50000;
    throw Object.assign(new Error('reserved'), { code: 'EACCES' });
  }), /Chưa tìm được nhóm cổng E2E trống/);
  const fixed = attempts.slice(0, 28);
  assert.equal(new Set(fixed).size, 28);
  assert.ok(fixed.every(port => port >= 20000 && port + 47 <= 32000));
  assert.deepEqual(attempts.slice(28), Array.from({ length: 4 }, () => [0, 50000, 50007]).flat());
});

test('tìm nhóm cổng truyền nguyên lỗi ngoài các mã xung đột cổng', async () => {
  const error = Object.assign(new Error('other'), { code: 'EINVAL' });
  await assert.rejects(freePort(async () => { throw error; }), err => err === error);
  await assert.rejects(freePort(async port => {
    if (port === 0) throw error;
    throw Object.assign(new Error('reserved'), { code: 'EACCES' });
  }), err => err === error);
});

test('verify khóa giữa dự án và dùng cùng dist cho build và E2E', (t) => {
  const dir = temporary(t);
  const output = path.join(dir, 'test-results-verify');
  fs.mkdirSync(output);
  const env = fakeNpmEnv(dir, `
    const { OFFICE_DIST_DIR, E2E_OUT, E2E_PORT = '' } = process.env;
    fs.appendFileSync('test-results-verify/commands', [...process.argv.slice(2), OFFICE_DIST_DIR, E2E_OUT, E2E_PORT].join(' ') + '\\n');
    if (process.argv[3] === 'build') {
      fs.mkdirSync(OFFICE_DIST_DIR, { recursive: true });
      fs.writeFileSync(path.join(OFFICE_DIST_DIR, 'BUILD_ID'), 'fixture');
    }
  `);
  const verifyModule = new URL('../server/hq/verify.mjs', import.meta.url).href;
  const script = `
    import assert from 'node:assert/strict';
    import { reserveVerify, releaseVerify, verify } from ${JSON.stringify(verifyModule)};
    const run = { ticket: { id: 'T-2' }, child: { pid: process.pid } };
    reserveVerify(run, process.cwd());
    try {
      assert.throws(() => reserveVerify({ ...run, ticket: { id: 'T-3' } }, '/p2'), /đang bận/);
      await verify('e2e', { ticket: run.ticket.id, cwd: process.cwd() });
    } finally { releaseVerify(); }
    reserveVerify(run, process.cwd()); releaseVerify();
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: dir, env: { ...env, TMPDIR: output, TEMP: output, TMP: output },
  });
  const [build, e2e] = fs.readFileSync(path.join(output, 'commands'), 'utf8').trim().split('\n');
  const built = /^run build -- --webpack (\.next-verify-t-2-[a-f0-9]{64}) test-results-t-2/.exec(build);
  const tested = /^run test:e2e (\.next-verify-t-2-[a-f0-9]{64}) test-results-t-2 [1-9]\d+$/.exec(e2e);
  assert.ok(built && tested);
  assert.equal(built[1], tested[1]);
});

test('desk direct từ chối --out cũ và mới, lưu ảnh thủ công ngoài repo', async (t) => {
  const root = temporary(t);
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  const { engine, store } = createHq({ dataDir: root, port: 0, isLoopback: () => true });
  store.db.settings.autoRun = false;
  const team = store.db.teams.find((x) => x.positions.some((p) => p.role === 'dev' && p.agentId));
  const assignee = team.positions.find((p) => p.role === 'dev').agentId;
  store.db.projects.push({ id: 'p', teamId: team.id, repoPath: repo, workMode: 'direct' });
  const ticket = engine.createTicket({ projectId: 'p', title: 'Ảnh', assignee });
  engine.live.set('fixture', { run: { pass: 'fixture' }, agent: store.agent(assignee), ticket, mode: 'work' });
  try {
    const ask = (out) => engine.agentOp('fixture', 'image', { text: 'Ảnh thử', out });
    await assert.rejects(ask('asset.png'), /Bỏ --out/);
    store.db.settings.gemini = { mode: 'manual' };
    await ask();
    const lookup = store.db.lookups.at(-1);
    const answer = { id: lookup.id, image: 'data:image/png;base64,AA==' };
    lookup.out = 'old.png'; delete lookup.direct;
    assert.throws(() => engine.desk.answer(answer), /Bỏ --out/);
    assert.equal(lookup.status, 'pending');
    lookup.out = '';
    const saved = engine.desk.answer(answer).image;
    assert.ok(path.relative(repo, saved).startsWith('..' + path.sep));
    assert.deepEqual(fs.readFileSync(saved), Buffer.from([0]));
  } finally { engine.live.delete('fixture'); store.flush(); }
});

test('API chặn gốc lồng, CLI giữ nguyên JSON scope và cờ một thành viên khi phòng thiếu Lead', async (t) => {
  const dir = temporary(t);
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
  const server = http.createServer((req, res) => hq.handle(req, res, new URL(req.url, 'http://localhost')));
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const hq = createHq({ dataDir: dir, port, isLoopback: () => true });
  const { engine, store } = hq;
  store.db.settings.autoRun = false;
  const url = 'http://127.0.0.1:' + port;
  const post = async (route, payload, expectedStatus) => {
    const response = await fetch(url + '/hq/api/' + route, {
      method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/json' }, body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (expectedStatus !== undefined) assert.equal(response.status, expectedStatus, JSON.stringify(result));
    return result;
  };
  try {
    const team = store.db.teams.find((x) => x.positions.some((p) => p.role === 'dev' && p.agentId));
    team.positions.find((p) => p.role === 'lead').agentId = '';
    const dev = team.positions.find((p) => p.role === 'dev').agentId;
    const project = (await post('projects', { repoPath: repo, workMode: 'direct', teamId: team.id })).project;
    assert.match((await post('projects', { repoPath: path.join(repo, 'sub'), workMode: 'direct' })).error, /lồng/);
    const alias = path.join(dir, 'RUNNER~1');
    linkDirectory(repo, alias);
    assert.match((await post('projects', { repoPath: path.join(alias, 'sub'), workMode: 'direct' })).error, /lồng/);
    store.project(project.id).repoPath = alias;
    assert.match((await post('projects', { repoPath: path.join(repo, 'sub'), workMode: 'direct' })).error, /lồng/);
    assert.equal(store.db.projects.length, 1);
    const command = { projectId: project.id, title: 'Lệnh thử' };
    assert.match((await post('command', command)).error, /Tech Lead/);
    assert.match((await post('command', { ...command, directToMember: true, to: dev })).error, /CTO/);
    assert.match((await post('command', { ...command, directToMember: true, scope: 'src' })).error, /mảng/);
    const { ticket } = await post('command', { ...command, directToMember: true, scope: ['src/'] });
    assert.equal(ticket.id, 'T-1');
    assert.equal(ticket.singleMember, true);
    await t.test('ticket mở cho phép đổi tên qua alias cũ và chặn chuyển gốc', async () => {
      const other = path.join(dir, 'repo khác');
      fs.mkdirSync(other);
      for (const repoPath of [other, path.join(alias, 'sub')]) {
        const move = await post('projects', { id: project.id, repoPath }, 400);
        assert.match(move.error, /ticket mở/);
        assert.equal(store.project(project.id).repoPath, alias);
      }
      const rename = await post('projects', { id: project.id, name: 'Tên mới', repoPath: alias }, 200);
      assert.equal(rename.project.name, 'Tên mới');
      assert.equal(rename.project.repoPath, fs.realpathSync.native(repo));
      assert.equal(rename.project.id, project.id);
    });
    await t.test('chặn đăng ký lại gốc direct cũ ở chế độ git dù thư mục chưa có Git', async () => {
      store.project(project.id).repoPath = alias;
      const duplicate = await post('projects', { name: 'Dự án khác', repoPath: alias, workMode: 'git' }, 400);
      assert.match(duplicate.error, /đã được đăng ký/);
      assert.equal(store.db.projects.length, 1);
    });
    const agent = { ...store.agent(ticket.assignee), teamId: team.id };
    engine.live.set('fixture', { run: { pass: 'fixture' }, agent, ticket: store.ticket(ticket.id), mode: 'work' });
    const cli = async (...args) => (await promisify(execFile)(process.execPath, [hqScript, ...args], {
      cwd: repo, env: { ...process.env, HQ_URL: url, HQ_RUN_PASS: 'fixture' },
    })).stdout;
    await cli('plan', 'save', 'Sửa một file');
    await cli('task', 'create', '--to', dev, '--title', 'Sửa', '--direct-to-member', '--scope=["src/a=b.js"]');
    const child = store.db.tickets.at(-1);
    assert.match(await cli('task', 'show', child.id), /Phạm vi: src\/a=b\.js/);
    const detail = await (await fetch(url + '/hq/api/tickets/' + child.id)).json();
    assert.deepEqual(detail.ticket.scope, ['src/a=b.js']);
    await cli('checkpoint', 'Đã kiểm tra phạm vi');
    assert.equal(store.ticket(ticket.id).checkpoint, 'Đã kiểm tra phạm vi');
    await engine.commanderAction(child.id, 'cancel');
    await cli('task', 'create', '--to', dev, '--title', 'Thử lại', '--replaces', child.id, '--direct-to-member');
    assert.deepEqual(store.ticket(child.replacedBy).scope, child.scope);
    await cli('done', 'Chờ nghiệm thu', '--aggregate');
    assert.equal(engine.live.get('fixture').decision.aggregate, true);
    store.flush();
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'hq', 'db.json'), 'utf8'));
    assert.deepEqual(saved.tickets.find((k) => k.id === child.id).scope, child.scope);
  } finally {
    engine.live.delete('fixture');
    store.flush();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('gốc direct cũ qua liên kết thư mục giữ khóa recovery và tuần tự hóa với gốc con', async (t) => {
  const dir = temporary(t);
  const repo = path.join(dir, 'repo'), sub = path.join(repo, 'nested'), alias = path.join(dir, 'alias');
  fs.mkdirSync(sub, { recursive: true });
  linkDirectory(repo, alias);
  const fake = writeAgent(dir, 'agent', `
    await readPrompt();
    fs.writeFileSync(ticket + '.started', '');
    await waitForFile('release');
    emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Hoàn tất' } });
  `);
  const mk = () => createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  const initial = mk();
  const db = initial.store.db;
  Object.assign(db.settings, { autoRun: false, bins: { codex: fake }, maxConcurrent: 3 });
  initial.store.agent('codex').maxParallel = 3;
  for (const [id, repoPath] of [['outer', alias], ['inner', sub]]) db.projects.push({ id, repoPath, workMode: 'direct', name: id });
  const add = (projectId, scope) => initial.engine.createTicket({ projectId, scope, title: 'Làn', assignee: 'codex' });
  const outer = add('outer', ['outside']), inner = add('inner', ['inside']);
  Object.assign(outer, { lock: 'R-lost', status: 'doing' });
  initial.store.flush();
  const { engine, store } = mk();
  const recovered = store.ticket(outer.id), queued = store.ticket(inner.id);
  assert.deepEqual(queued.scope, ['inside']);
  try {
    store.db.settings.autoRun = true;
    engine.kick();
    await delay(100);
    assert.equal(queued.status, 'todo');
    assert.equal(store.db.runs.length, 0);
    await engine.commanderAction(outer.id, 'retry', { note: 'đã kiểm tra tiến trình' });
    await until(() => fs.existsSync(path.join(repo, outer.id + '.started')));
    assert.equal(queued.status, 'todo');
    fs.writeFileSync(path.join(repo, 'release'), '');
    await until(() => fs.existsSync(path.join(sub, inner.id + '.started')));
    assert.equal(recovered.merged, true);
    fs.writeFileSync(path.join(sub, 'release'), '');
    await until(() => queued.merged && !engine.live.size);
  } finally {
    store.db.settings.autoRun = false;
    for (const id of engine.live.keys()) engine.stopRun(id);
    await until(() => !engine.live.size);
    store.flush();
  }
});

test('lỗi trước spawn và lỗi khởi chạy CLI không kẹt scope khi thử lại', async (t) => {
  const dir = temporary(t), repo = path.join(dir, 'repo'), invalidBin = path.join(dir, 'invalid-cli');
  fs.mkdirSync(repo);
  fs.mkdirSync(invalidBin); // Có đường dẫn nhưng hệ điều hành không thể chạy một thư mục.
  const { store, engine } = createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  Object.assign(store.db.settings, { autoRun: false, bins: { codex: invalidBin } });
  store.db.projects.push({ id: 'p', name: 'Fixture', repoPath: repo, workMode: 'direct' });
  const ticket = engine.createTicket({ projectId: 'p', title: 'Thử', assignee: 'codex', scope: ['future.js'] });
  try {
    linkDirectory(invalidBin, path.join(repo, 'future.js'));
    store.db.settings.autoRun = true;
    engine.kick();
    await until(() => ticket.status === 'blocked');
    assert.equal(store.db.runs.length, 0);
    assert.equal(ticket.lock, null);
    fs.rmSync(path.join(repo, 'future.js'), { recursive: true });
    await engine.commanderAction(ticket.id, 'retry');
    await until(() => ticket.status === 'blocked' && ticket.lock === null);
    assert.equal(ticket.attempts, 2);
    assert.equal(store.db.runs.length, 2);
    for (const run of store.db.runs) {
      assert.equal(run.status, 'error');
      if (process.platform === 'win32') {
        // Supervisor khởi động được và chuyển lỗi CreateProcess của CLI qua stderr.
        assert.ok(Number.isInteger(run.exitCode) && run.exitCode !== 0);
        assert.ok(run.tail.some((line) => /^⚠️\s+\S/u.test(line)), JSON.stringify(run.tail));
      } else {
        assert.match(run.summary, /Không chạy được:/);
      }
    }
    store.db.settings.bins.codex = writeAgent(dir, 'fake', `
      await readPrompt();
      emit({ type: 'item.completed', item: { type: 'agent_message', text: 'Đã thử lại' } });
    `);
    await engine.commanderAction(ticket.id, 'retry');
    await until(() => ticket.merged && ticket.lock === null);
    assert.deepEqual(store.db.runs.map((run) => run.status), ['error', 'error', 'ok']);
    assert.equal(ticket.result, 'Đã thử lại');
  } finally {
    store.db.settings.autoRun = false;
    for (const id of engine.live.keys()) engine.stopRun(id);
    await until(() => !engine.live.size);
    store.flush();
  }
});
