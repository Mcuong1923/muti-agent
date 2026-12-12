import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createCliDiscovery } from '../server/hq/adapters.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hq adapters '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'User Home');
  const env = { ...process.env, APPDATA: path.join(root, 'App Data'), LOCALAPPDATA: path.join(root, 'Local Data') };
  function write(file, text = '') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  }
  function shim(file, source) {
    const entry = write(file.replace(/\.cmd$/, ' entry.cjs'), source);
    return write(file, `@echo off\r\n@node "%~dp0${path.basename(entry)}" %*\r\n`);
  }
  return { root, home, env, write, shim };
}

test('win32 tìm CLI trên PATH qua where.exe, giữ custom và tự dò lại khi xóa bản đã cache', t => {
  const { root, home, env, write } = fixture(t);
  const missing = path.join(root, 'Missing Folder', 'claude.exe');
  const posixShim = write(path.join(root, 'CLI Folder', 'claude'));
  const first = write(path.join(root, 'CLI Folder', 'claude.cmd'));
  const second = write(path.join(root, 'Other Folder', 'claude.EXE'));
  const custom = write(path.join(root, 'Custom Folder', 'my agent.mjs'));
  let searches = 0;
  const discovery = createCliDiscovery({ platform: 'win32', env, home, execSync(file, args, options) {
    searches++;
    assert.equal(path.win32.basename(file), 'where.exe');
    assert.deepEqual(args, ['$PATH:claude']);
    assert.equal(options.windowsHide, true);
    return `${missing}\r\n${posixShim}\r\n${first}\r\n${second}\r\n`;
  } });

  assert.equal(discovery.resolveBin('claude', { bins: { claude: custom } }), custom);
  assert.equal(discovery.resolveBin('claude', { bins: { claude: missing } }), '');
  assert.equal(searches, 0);
  assert.equal(discovery.resolveBin('claude'), first);
  assert.equal(discovery.resolveBin('claude'), first);
  assert.equal(searches, 1);
  fs.unlinkSync(first);
  assert.equal(discovery.resolveBin('claude'), second);
  assert.equal(searches, 2);
});

test('win32 tiếp tục dò ở npm, Programs và .gemini khi thiếu where.exe, cache cả kết quả rỗng', t => {
  const { home, env, write } = fixture(t);
  const discovery = createCliDiscovery({ platform: 'win32', env, home, execSync() {
    throw Object.assign(new Error('where.exe không có'), { code: 'ENOENT' });
  } });
  const claude = write(path.join(env.APPDATA, 'npm', 'claude.cmd'));
  assert.equal(discovery.resolveBin('claude'), claude);

  const program = write(path.join(env.LOCALAPPDATA, 'Programs', 'Antigravity', 'bin', 'agy.exe'));
  const gemini = path.join(home, '.gemini', 'bin');
  assert.equal(discovery.resolveBin('agy'), program);
  fs.unlinkSync(program);
  assert.equal(discovery.resolveBin('agy'), '');
  assert.equal(discovery.resolveBin('codex'), '');
  const exe = write(path.join(gemini, 'agy.exe'));
  assert.equal(discovery.resolveBin('agy'), '');
  discovery.clearBinCache();
  assert.equal(discovery.resolveBin('agy'), exe);
  fs.unlinkSync(exe);
  const bare = write(path.join(gemini, 'agy'));
  assert.equal(discovery.resolveBin('agy'), bare);
});

test('win32 so phiên bản Codex trên PATH, npm và extension qua helper W1', t => {
  const { root, home, env, write, shim } = fixture(t);
  const broken = write(path.join(root, 'Old Install', 'codex.cmd'), '@echo off');
  const older = write(path.join(root, 'Other Install', 'codex.exe'));
  const stable = shim(path.join(env.APPDATA, 'npm', 'codex.cmd'), `
    if (process.argv[2] !== '--version') process.exit(1);
    console.log('codex-cli 0.177.1');
  `);
  const preview = write(path.join(home, '.cursor', 'extensions', 'openai.chatgpt-test', 'bin', 'windows-x86_64', 'codex.exe'));
  const probes = [];
  const discovery = createCliDiscovery({ platform: 'win32', env, home, execSync(file, args, options) {
    if (path.win32.basename(file) === 'where.exe') return `${broken}\r\n${older}\r\n`;
    probes.push({ file, args, options });
    if (file === older) return 'codex-cli 0.176.9';
    if (file === preview) return 'codex-cli 0.177.1-beta.1';
    if (file === process.execPath) return execFileSync(file, args, options);
    throw Object.assign(new Error('CLI không in được phiên bản'), { code: 'ENOENT' });
  } });

  assert.equal(discovery.resolveBin('codex'), stable);
  assert.deepEqual(probes.map(probe => probe.file), [path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'), older, process.execPath, preview]);
  assert.equal(probes[0].options.windowsVerbatimArguments, true);
  assert.deepEqual(probes[0].args, ['/d', '/v:off', '/s', '/c', `""${broken}" "--version""`]);
});

test('win32 agy models chạy qua shim npm và trả lại danh sách đã cache', { timeout: 5000 }, async t => {
  const { home, env, write, shim } = fixture(t);
  const discovery = createCliDiscovery({ platform: 'win32', env, home });
  // Helper từ chối batch tùy biến có % trong tên.
  const failed = write(path.join(env.APPDATA, 'npm', 'invalid %.cmd'), '@echo off\r\nexit /b 1\r\n');
  assert.deepEqual(discovery.antigravityModels({ bins: { agy: failed } }, assert.fail), []);
  discovery.clearBinCache();

  const agy = shim(path.join(env.APPDATA, 'npm', 'agy.cmd'), `
    if (process.argv[2] !== 'models') process.exit(1);
    console.log('gemini-fixture\\tMô hình thử nghiệm');
  `);
  const settings = { bins: { agy } };
  await new Promise(resolve => {
    assert.deepEqual(discovery.antigravityModels(settings, resolve), []);
    assert.deepEqual(discovery.antigravityModels(settings, assert.fail), []);
  });
  assert.deepEqual(discovery.antigravityModels(settings, assert.fail), [{ id: 'gemini-fixture', label: 'Mô hình thử nghiệm' }]);
});

test('macOS vẫn ưu tiên PATH của shell đăng nhập, rồi đến .gemini/bin/agy', t => {
  const { root, home, env, write } = fixture(t);
  const onPath = write(path.join(root, 'Mac CLI', 'agy'));
  const gemini = write(path.join(home, '.gemini', 'bin', 'agy'));
  const discovery = createCliDiscovery({ platform: 'darwin', env, home, execSync(file, args) {
    assert.equal(file, '/bin/zsh');
    assert.deepEqual(args, ['-lc', 'command -v agy']);
    return `${onPath}\n`;
  } });
  assert.equal(discovery.resolveBin('agy'), onPath);
  fs.unlinkSync(onPath);
  assert.equal(discovery.resolveBin('agy'), gemini);
});
