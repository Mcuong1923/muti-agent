import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { prepareCommand, prependPath, windowsArg, writeHqShim } from '../server/hq/process.mjs';
import { inspectWindowsJob, spawnWindowsJob, windowsJobLifecycle } from '../server/hq/windows.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq argv '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('shim hq.cmd và Path dùng đúng đường dẫn có dấu và khoảng trắng', t => {
  const dir = fixture(t);
  const script = path.join(dir, 'văn phòng 25%.mjs');
  fs.writeFileSync(script, 'console.log(JSON.stringify(process.argv.slice(2)))');
  const file = writeHqShim(dir, { platform: 'win32', script });
  assert.equal(path.basename(file), 'hq.cmd');
  assert.match(fs.readFileSync(file, 'ascii'), /"%HQ_NODE_EXE%" "%~dp0hq\.cjs" %\*\r\n$/);
  const entry = path.join(dir, 'hq.cjs');
  assert.ok(fs.readFileSync(entry, 'utf8').includes(pathToFileURL(script).href));
  const args = ['kế hoạch', '{"scope":["a & b"]}', '%PATH%'];
  const command = prepareCommand(file, args, { platform: 'win32' });
  assert.deepEqual(JSON.parse(execFileSync(command.file, command.args, command.options)), args);
  const actualHq = writeHqShim(dir, { platform: 'win32' });
  const help = prepareCommand(actualHq, ['help'], { platform: 'win32' });
  assert.match(execFileSync(help.file, help.args, help.options).toString(), /hq whoami/);
  assert.deepEqual(prependPath({ Path: 'C:\\bin', HOME: 'here' }, dir, 'win32'), { Path: dir + ';C:\\bin', HOME: 'here' });
  assert.deepEqual(prependPath({ PATH: 'first', Path: 'second' }, dir, 'win32'), { PATH: dir + ';first' });
  assert.deepEqual(prependPath({ PATH: '/bin' }, dir, 'darwin'), { PATH: dir + ':/bin' });
});

test('prepareCommand giữ nguyên argv của .exe, POSIX và fixture Node', t => {
  const dir = fixture(t);
  const args = ['', 'a b', 'c"d', 'cuối\\', 'đỏ & %PATH% ! ^', 'hai\ndòng'];
  for (const ext of ['.cjs', '.mjs']) {
    const file = path.join(dir, 'lệnh' + ext);
    fs.writeFileSync(file, 'console.log(JSON.stringify(process.argv.slice(2)))');
    for (const platform of ['win32', 'darwin']) {
      const command = prepareCommand(file, args, { platform });
      assert.equal(command.file, process.execPath);
      assert.deepEqual(JSON.parse(execFileSync(command.file, command.args, command.options)), args);
    }
  }
  assert.deepEqual(prepareCommand('C:\\Apps\\agent.exe', args, { platform: 'win32' }), { file: 'C:\\Apps\\agent.exe', args, options: {} });
  assert.deepEqual(prepareCommand('/bin/tool', args, { platform: 'darwin' }), { file: '/bin/tool', args, options: {} });
  assert.equal(windowsArg('a\\"b\\'), '"a' + '\\'.repeat(3) + '"b' + '\\'.repeat(2) + '"');
});

test('npm theo thứ tự Path, nhận diện shim npm và giới hạn argv của batch tùy biến', t => {
  const dir = fixture(t);
  const npm = path.join(dir, 'npm.cmd');
  const entry = path.join(dir, 'npm.cjs');
  const options = { platform: 'win32', env: { Path: dir } };
  const args = ['exec', '-c', 'model_reasoning_effort="high"', '%X% & !'];
  fs.writeFileSync(entry, 'console.log(JSON.stringify(process.argv.slice(2)))');
  fs.writeFileSync(npm, '@echo off\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%" "%dp0%\\npm.cjs" %*\r\n');
  assert.deepEqual(prepareCommand('npm', args, options), { file: process.execPath, args: [entry, ...args], options: {} });
  fs.writeFileSync(npm, '@echo off\r\nnode "%~dp0npm.cjs" %*\r\n');
  assert.equal(prepareCommand('npm', args, options).args[0], entry);
  // Shim tùy biến chuyển qua cmd.exe.
  fs.writeFileSync(npm, '@echo off\r\n"' + process.execPath + '" "%~dp0npm.cjs" %*\r\n');
  const literals = ['run', 'build', '', 'văn phòng', 'cuối\\'];
  const command = prepareCommand('npm', literals, options);
  assert.equal(path.win32.basename(command.file), 'cmd.exe');
  assert.deepEqual(command.args.slice(0, 4), ['/d', '/v:off', '/s', '/c']);
  assert.equal(command.args[4], '"' + [npm, ...literals].map(windowsArg).join(' ') + '"');
  assert.deepEqual(command.options, { windowsVerbatimArguments: true });
  for (const arg of ['a&b', 'a|b', '"', '%X%', '!', '\r\n', '^', '>', '<', '()']) {
    assert.throws(() => prepareCommand(npm, [arg], options), /ký tự đặc biệt/);
  }
  if (process.platform === 'win32') {
    assert.deepEqual(JSON.parse(execFileSync(command.file, command.args, command.options)), literals);
    const hq = writeHqShim(dir);
    assert.match(execFileSync(command.file, ['/d', '/s', '/c', '""' + hq + '" help"'], {
      ...command.options, env: { ...process.env, HQ_NODE_EXE: process.execPath },
    }).toString(), /hq whoami/);
  }
});

test('Windows giữ khóa đến khi Job rỗng dù supervisor đã thoát; spawn lỗi không thăm PID', async () => {
  const calls = [];
  let confirm;
  const checked = new Promise(resolve => { confirm = resolve; });
  const child = { pid: 101, exitCode: null, signalCode: null, kill() { calls.push('stop'); } };
  const tree = windowsJobLifecycle(child, 'job-fixture', assert.fail, (name, drain) => {
    calls.push([name, drain]);
    return checked;
  });
  tree.stop();
  child.exitCode = 1;
  tree.stop();
  let released = false;
  const draining = tree.drain();
  assert.equal(draining, tree.drain());
  const done = draining.then(() => { released = true; });
  await Promise.resolve();
  assert.equal(released, false);
  assert.deepEqual(calls, ['stop', ['job-fixture', true]]);
  confirm(false);
  await done;
  assert.equal(released, true);
  const missing = windowsJobLifecycle({}, 'never-created', assert.fail, assert.fail);
  missing.stop();
  await missing.drain();
});


test('engine win32 giữ khóa direct và verify qua stop, kiểm tra Job cũ trước retry', async t => {
  const dir = fixture(t);
  t.mock.method(os, 'tmpdir', () => dir); // Khóa verify thật của hệ thống nằm ngoài fixture.
  const { createStore } = await import('../server/hq/store.mjs');
  const { createEngine } = await import('../server/hq/engine.mjs');
  const dataDir = path.join(dir, 'store');
  const store = createStore(dataDir);
  const fake = path.join(dir, 'agent.cjs');
  fs.writeFileSync(fake, 'setInterval(() => {}, 1000)');
  Object.assign(store.db.settings, { autoRun: false, bins: { codex: fake } });
  store.db.projects.push({ id: 'p', name: 'Fixture', repoPath: dir, workMode: 'direct' });
  const lost = { id: 'T-0', lock: 'R-lost', windowsJob: 'fixture-lost', status: 'doing', projectId: 'p' };
  store.db.tickets.push(lost);
  let oldJobActive = true, confirmEmpty;
  const empty = new Promise(resolve => { confirmEmpty = resolve; });
  let draining = false;
  const windows = {
    spawn(name, command, options) {
      assert.equal(command.file, process.execPath);
      assert.equal(command.args[0], fake);
      assert.equal(options.env.HQ_NODE_EXE, process.execPath);
      const tempDir = options.env.TMPDIR;
      assert.equal(options.env.TMP, tempDir);
      assert.equal(options.env.TEMP, tempDir);
      assert.ok(fs.existsSync(tempDir));
      assert.deepEqual(JSON.parse(command.args.find(arg => arg.startsWith('sandbox_workspace_write.writable_roots=')).split('=')[1]), [tempDir]);
      return spawn(command.file, command.args, { ...options, env: {} });
    },
    inspect(name, drain) {
      if (name === 'fixture-lost') { assert.equal(drain, undefined); return oldJobActive; }
      assert.ok(drain);
      draining = true;
      return empty;
    },
  };
  const engine = createEngine({ store, dataDir, port: 0, platform: 'win32', windows });
  const until = async check => {
    for (let i = 0; i < 300 && !check(); i++) await delay(20);
    assert.ok(check());
  };
  try {
    assert.ok(lost.recoveryHold);
    const retry = () => engine.commanderAction(lost.id, 'retry', { note: 'đã kiểm tra tiến trình' });
    await assert.rejects(retry(), /xác minh nhóm/);
    oldJobActive = false;
    await retry();
    assert.equal(lost.recoveryHold, undefined);
    lost.status = 'cancelled';
    const ticket = engine.createTicket({ projectId: 'p', assignee: 'codex', title: 'Job giả' });
    store.db.settings.autoRun = true;
    engine.kick();
    await until(() => engine.live.has(ticket.lock));
    store.db.settings.autoRun = false;
    const run = engine.live.get(ticket.lock);
    const tempDir = path.join(dataDir, 'tmp', fs.readdirSync(path.join(dataDir, 'tmp'))[0]);
    await engine.agentOp(run.run.pass, 'verify', { kind: 'build' });
    const owner = path.join(dir, 'hypexus-verify.lock', 'owner.json');
    assert.equal(JSON.parse(fs.readFileSync(owner)).windowsJob, ticket.windowsJob);
    await engine.commanderAction(ticket.id, 'stop');
    await until(() => draining);
    assert.equal(ticket.lock, run.run.id);
    assert.ok(engine.live.has(ticket.lock));
    assert.ok(fs.existsSync(owner));
    assert.ok(fs.existsSync(tempDir));
    confirmEmpty(false);
    await until(() => !ticket.lock);
    assert.equal(fs.existsSync(owner), false);
    assert.equal(fs.existsSync(tempDir), false);
    assert.equal(ticket.windowsJob, undefined);
  } finally {
    store.db.settings.autoRun = false;
    confirmEmpty(false);
    for (const id of engine.live.keys()) engine.stopRun(id);
    await until(() => !engine.live.size);
    store.flush();
  }
});

test('engine dọn thư mục tạm Codex khi thoát bình thường, lỗi và lỗi spawn', async t => {
  const dir = fixture(t);
  const { createStore } = await import('../server/hq/store.mjs');
  const { createEngine } = await import('../server/hq/engine.mjs');
  const dataDir = path.join(dir, 'store');
  const store = createStore(dataDir);
  const fake = path.join(dir, 'agent.cjs');
  fs.writeFileSync(fake, 'process.exit(Number(process.env.FIXTURE_EXIT))');
  Object.assign(store.db.settings, { autoRun: false, bins: { codex: fake } });
  store.db.projects.push({ id: 'p', name: 'Fixture', repoPath: dir, workMode: 'direct' });
  let tempDir, behavior;
  const windows = {
    spawn(name, command, options) {
      tempDir = options.env.TMPDIR;
      assert.ok(fs.existsSync(tempDir));
      assert.equal(options.env.TMP, tempDir);
      assert.equal(options.env.TEMP, tempDir);
      if (behavior === 'spawn') throw new Error('spawn fixture');
      return spawn(command.file, command.args, { ...options, env: { ...options.env, FIXTURE_EXIT: behavior } });
    },
    inspect() { return false; },
  };
  const engine = createEngine({ store, dataDir, port: 0, platform: 'win32', windows, log: { error() {} } });
  const until = async check => {
    for (let i = 0; i < 300 && !check(); i++) await delay(20);
    assert.ok(check());
  };
  try {
    for (behavior of ['0', '1', 'spawn']) {
      tempDir = undefined;
      const ticket = engine.createTicket({ projectId: 'p', assignee: 'codex', title: 'Thư mục tạm' });
      store.db.settings.autoRun = true;
      engine.kick();
      await until(() => tempDir && !ticket.lock);
      store.db.settings.autoRun = false;
      assert.equal(fs.existsSync(tempDir), false);
      ticket.status = 'cancelled';
    }
  } finally {
    store.db.settings.autoRun = false;
    await engine.shutdown();
  }
});

test('verify nền trả lỗi spawn khi cwd đã mất', async t => {
  const { backgroundVerify } = await import('../server/hq/verify-background.mjs');
  const cwd = path.join(fixture(t), 'đã gỡ');
  const worker = backgroundVerify({ cwd, kind: 'test', ticket: 'T-1', runId: 'R-1',
    drainGroup: assert.fail, write() {} });
  const { ok, detail } = await worker.done;
  assert.equal(ok, false);
  assert.match(detail, /ENOENT|ENOTDIR/);
});

test('Windows native dọn tiến trình cháu giả sau khi CLI thoát và khi commander dừng', { skip: process.platform !== 'win32', timeout: 90000 }, async t => {
  const cwd = fixture(t);
  const file = path.join(cwd, 'giả.cjs');
  fs.writeFileSync(file, [
    "const fs = require('node:fs');",
    "if (process.argv[2] === 'grandchild') { fs.writeFileSync('ready.tmp', String(process.pid)); fs.renameSync('ready.tmp', 'ready'); setInterval(() => {}, 500); }",
    "else { console.log(JSON.stringify([fs.readFileSync(0, 'utf8'), ...process.argv.slice(3)]));",
    "const child = require('node:child_process').spawn(process.execPath, [__filename, 'grandchild'], { stdio: 'inherit' });",
    "child.unref(); const timer = setInterval(() => { if (fs.existsSync('ready') && process.argv[2] === 'exit') { clearInterval(timer); process.exitCode = 7; } }, 20); }",
  ].join('\n'));
  for (const action of ['exit', 'stop']) {
    const name = 'Local\\Hypexus-test-' + randomUUID();
    const args = ['thư mục', 'effort="high"', '%X% & !', '', 'x\\'];
    const input = 'Nội dung qua stdin\r\n';
    const child = spawnWindowsJob(name, prepareCommand(file, [action, ...args]), { cwd, env: process.env, stdio: 'pipe' });
    let stderr = '', stdout = '';
    child.stderr.on('data', data => { stderr += data; });
    child.stdout.setEncoding('utf8').on('data', data => { stdout += data; });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    const closed = once(child, 'close');
    const ready = path.join(cwd, 'ready');
    try {
      for (let i = 0; i < 1000 && !fs.existsSync(ready) && child.exitCode === null; i++) await delay(20);
      assert.ok(fs.existsSync(ready), stderr || 'CLI giả chưa chạy');
      const pid = Number(fs.readFileSync(ready, 'utf8'));
      const tree = windowsJobLifecycle(child, name, assert.fail);
      if (action === 'stop') tree.stop();
      const [code] = await closed;
      if (action === 'exit') assert.equal(code, 7, stderr);
      assert.deepEqual(JSON.parse(stdout), [input, ...args]);
      await tree.drain();
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      fs.unlinkSync(ready);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await closed;
      await inspectWindowsJob(name, true);
    }
  }
});
