// Engine cung cấp worktree và danh sách file. Gate không cần phiên HQ hoặc shell.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { redact } from '../redact.mjs';
import { inScope, normalizeScope } from './lanes.mjs';
import { prepareCommand, prependPath } from './process.mjs';
import { spawnWindowsJob } from './windows.mjs';

const skills = ['ui', 'server', 'test', 'docs', 'ci'];
const limit = 16_384;
const eslint = 'node_modules/eslint/bin/eslint.js';
const lintable = /\.(?:[cm]?[jt]s|[jt]sx)$/i;

function checkPath(file) {
  if (typeof file !== 'string' || !file || file.length > 4096 || /[\\:\x00-\x1f\x7f]/u.test(file) ||
      file.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Cần đường dẫn tương đối hợp lệ trong worktree');
  }
  if (process.platform === 'win32' && file.split('/').some(part =>
    /[. ]$|[<>"|]|^(?:aux|nul|prn|con|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error('Đường dẫn Windows không hợp lệ');
  }
}

// Dấu nháy chỉ bao khoảng trắng trong một đối số. Trên Windows cũng không
// giao chuỗi accept cho cmd.exe. npx eslint luôn dùng bản đã cài của dự án.
function acceptance(line) {
  if (typeof line !== 'string' || line.length > 2048 || /[\x00-\x1f\x7f]/u.test(line)) {
    throw new Error('--accept cần một lệnh xác minh, mỗi lệnh dùng một --accept');
  }
  const text = line.trim(), args = [];
  const token = /(?:"([^"]*)"|'([^']*)'|([^\s'"]+))(?: +|$)/gy;
  while (token.lastIndex < text.length) {
    const match = token.exec(text);
    if (!match) throw new Error('Cú pháp --accept không hợp lệ');
    args.push(match[1] ?? match[2] ?? match[3]);
  }
  const [bin, cmd, ...rest] = args;
  if (bin === 'test' && cmd === '-s' && rest.length === 1 ||
      bin === 'grep' && cmd === '-q' && rest.length === 2) {
    const file = rest.at(-1);
    checkPath(file);
    if (bin === 'grep') {
      if (rest[0].length > 200) throw new Error('Mẫu grep tối đa 200 ký tự');
      try { new RegExp(rest[0], 'mu'); }
      catch { throw new Error('Mẫu grep không hợp lệ'); }
    }
    return args;
  }
  if (/[;&|$<>\x60\\]/u.test(line)) {
    throw new Error('--accept cần một lệnh xác minh, mỗi lệnh dùng một --accept');
  }
  if (bin === 'node' && cmd === '--test' && rest.length) {
    for (const file of rest) {
      checkPath(file);
      if (!/^(test|tests)\/.+\.test\.[cm]?[jt]sx?$/.test(file) || /[[\]{}!()]/.test(file)) {
        throw new Error('--accept node --test cần đường dẫn tệp kiểm thử');
      }
    }
    return [process.execPath, '--test', ...rest];
  }
  if (bin === 'node' && (cmd === '--version' && !rest.length ||
      cmd === 'scripts/module-map.mjs' && rest.length === 1 && rest[0] === '--check')) {
    return [process.execPath, cmd, ...rest];
  }
  if (bin === 'npx' && cmd === 'eslint' && rest.length) {
    for (const file of rest) {
      if (file === '.') continue;
      checkPath(file);
      if (file.startsWith('-')) throw new Error('Đối số ESLint không hợp lệ');
    }
    return [process.execPath, eslint, '--', ...rest];
  }
  if (bin === 'npm' && (cmd === 'test' && !rest.length ||
      cmd === 'run' && ['lint', 'test', 'hq:test', 'typecheck', 'build'].includes(rest[0]) &&
      (rest.length === 1 || rest.join(' ') === 'build -- --webpack'))) {
    return [bin, cmd, ...rest];
  }
  throw new Error('--accept hỗ trợ test -s <path>, grep -q <mẫu> <path>, node --test, node --version, module-map --check, npx eslint và npm test/run xác minh');
}

function acceptList(value) {
  const list = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(list) || !list.length || list.length > 32) throw new Error('Cần 1–32 lệnh --accept');
  return list;
}

function checkRisk(risk = 'low') {
  if (!['low', 'high'].includes(risk)) throw new Error('--risk phải là low hoặc high');
  return risk;
}

function checkedScope(scope, root = '') {
  const patterns = normalizeScope(root, scope);
  if (!patterns.length) throw new Error('Cần --scope cho ticket');
  return patterns;
}

export function validateTask(a) {
  checkedScope(a?.scope);
  const accept = Array.from(acceptList(a.accept), line => {
    acceptance(line);
    return line.trim();
  });
  const skill = a.skill ?? '';
  if ((!a.to || skill !== '') && !skills.includes(skill)) throw new Error('Cần --skill ui|server|test|docs|ci');
  return { accept, skill, risk: checkRisk(a.risk) };
}

export function pickPeer(candidates, author) {
  if (!author?.id) return null;
  const peers = candidates.filter(a => a?.id && a.id !== author.id && !['lead', 'cto'].includes(a.role));
  return peers.find(a => a.kind && author.kind && a.kind !== author.kind) || peers[0] || null;
}

function sensitive(file) {
  const name = file.normalize('NFKC').toLowerCase();
  return /^server\/(?:index|(?:codex|antigravity)-accounts|hq\/(?:engine|git|api|organization|gate))\.mjs$|^\.github\//.test(name) ||
    /auth|secret|credential|password|passwd|vault|private[-_.]?key|api[-_.]?key|token|redact|(?:^|\/)\.env(?:[./]|$)|\.(pem|key|p12|pfx)$/.test(name);
}

function regularFile(cwd, file, allowDirectory = false) {
  checkPath(file);
  let current = cwd, entry;
  for (const part of file.split('/')) {
    current = path.join(current, part);
    entry = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!entry) return false; // File đã xóa vẫn phải kiểm scope và risk.
    if (entry.isSymbolicLink() || entry.isFile() && entry.nlink > 1) throw new Error('Tệp chứa liên kết: ' + file);
  }
  if (!entry.isFile() && !(allowDirectory && entry.isDirectory())) throw new Error('Cần tệp thường: ' + file);
  return true;
}

// Node 20 chưa có fs.globSync. Next đã đóng gói glob hỗ trợ cả mẫu ESLint.
const require = createRequire(import.meta.url);
function globFiles(pattern, cwd) {
  if (fs.globSync) return fs.globSync(pattern, { cwd });
  return require('next/dist/compiled/glob').sync(pattern, {
    cwd, nonegate: true, nocomment: true,
    nocase: process.platform === 'darwin' || process.platform === 'win32',
  });
}

function verifiedOperands(cwd, inputs, allowDirectory) {
  return inputs.flatMap(input => {
    if (input === '.' && allowDirectory) return [input];
    const matches = /[*?]/.test(input) ? globFiles(input, cwd) : [input];
    if (!matches.length) throw new Error('Không tìm thấy tệp: ' + input);
    return matches.map(match => {
      const file = match.split(path.sep).join('/');
      if (!regularFile(cwd, file, allowDirectory)) throw new Error('Không tìm thấy tệp: ' + file);
      return file;
    });
  });
}

function worktreeCommand(line, cwd) {
  const argv = acceptance(line);
  if (argv[1] === '--test') return [...argv.slice(0, 2), ...verifiedOperands(cwd, argv.slice(2), false)];
  if (argv[1] === eslint) return [...argv.slice(0, 3), ...verifiedOperands(cwd, argv.slice(3), true)];
  return argv;
}

function fileAcceptance(argv, cwd) {
  const file = argv.at(-1);
  if (!regularFile(cwd, file)) throw new Error('Không tìm thấy tệp: ' + file);
  const target = path.join(cwd, file);
  const size = fs.statSync(target).size;
  if (size > 2 * 1024 * 1024) throw new Error('Tệp vượt quá 2MB: ' + file);
  const ok = argv[0] === 'test' ? size > 0 : new RegExp(argv[2], 'mu').test(fs.readFileSync(target, 'utf8'));
  return { code: ok ? 0 : 1 };
}

function relatedTests(files, cwd) {
  const available = ['test/*.test.mjs', 'tests/unit/*.test.mjs'].flatMap(pattern => globFiles(pattern, cwd))
    .map(file => file.split(path.sep).join('/')).sort();
  const fallback = available.filter(file => /^test\/hq.*\.test\.mjs$/.test(file));
  const selected = new Set();
  function addFallback() {
    if (!fallback.length) throw new Error('Không tìm thấy test/hq*.test.mjs');
    fallback.forEach(file => selected.add(file));
  }
  for (const file of files) {
    const stem = path.posix.parse(file).name;
    const prefix = file.startsWith('server/hq/') ? 'hq-' : '';
    const matches = available.filter(name => name === file || path.posix.basename(name, '.test.mjs') === prefix + stem);
    if (matches.length) matches.forEach(name => selected.add(name));
    else addFallback();
  }
  if (!files.length) addFallback();
  return [...selected];
}

function commandEnv() {
  const env = {};
  for (const key of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return prependPath({ ...env, CI: '1', OFFICE_DIST_DIR: '.next-verify' }, path.dirname(process.execPath));
}

function execute([file, ...args], { cwd, env, timeoutMs }) {
  const command = prepareCommand(file, args, { cwd, env });
  const windows = process.platform === 'win32';
  const options = { cwd, env, stdio: 'pipe', ...command.options };
  const child = windows
    ? spawnWindowsJob('hq-gate-' + randomUUID(), command, options)
    : spawn(command.file, command.args, { ...options, detached: true });
  child.stdin.end();
  return new Promise((resolve, reject) => {
    let output = '', timedOut = false;
    const stop = () => {
      if (!child.pid) return;
      if (windows) { child.kill(); return; }
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (error) { if (error.code !== 'ESRCH') reject(error); }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeoutMs);
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', chunk => { output = (output + chunk).slice(-limit); });
    }
    child.once('error', error => { clearTimeout(timer); reject(error); });
    // Job Windows tự dừng tiến trình con. Trên POSIX, đóng cả các pipe
    // còn bị con giữ sau khi lệnh chính đã thoát.
    if (!windows) child.once('exit', () => { if (!timedOut) stop(); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code: timedOut ? null : code, output, reason: timedOut ? 'quá thời gian' : signal });
    });
  });
}

export async function runGate({ ticket, files, cwd, runner = execute, timeoutMs = 300_000 }) {
  let log = '', highRisk = ticket?.risk === 'high';
  const record = message => { log = (log + message + '\n').slice(-limit); };
  try {
    if (!path.isAbsolute(cwd) || !fs.statSync(cwd).isDirectory()) throw new Error('Cần gốc worktree tuyệt đối');
    if (!Array.isArray(files)) throw new Error('Thiếu danh sách tệp thay đổi');
    const changed = [...new Set(files)];
    changed.forEach(checkPath);
    highRisk ||= changed.some(sensitive);
    checkRisk(ticket.risk);
    const patterns = checkedScope(ticket.scope, cwd);
    const lint = [];
    for (const file of changed) {
      if (!inScope(file.split('/'), patterns)) throw new Error('Ngoài scope: ' + file);
      if (regularFile(cwd, file) && lintable.test(file)) lint.push(file);
    }

    const commands = Array.from(acceptList(ticket.accept), line => worktreeCommand(line, cwd));
    const tests = relatedTests(changed, cwd);
    commands.push([process.execPath, '--test', ...verifiedOperands(cwd, tests, false)]);
    if (lint.length) commands.push([process.execPath, eslint, '--', ...lint]);
    if (!regularFile(cwd, 'scripts/module-map.mjs')) throw new Error('Thiếu scripts/module-map.mjs');
    commands.push([process.execPath, 'scripts/module-map.mjs', '--check']);

    const deadline = Date.now() + timeoutMs;
    const env = commandEnv();
    const seen = new Set();
    for (const argv of commands) {
      const key = JSON.stringify(argv);
      if (seen.has(key)) continue;
      seen.add(key);
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('Cổng nghiệm thu quá thời gian');
      const label = [argv[0] === process.execPath ? 'node' : argv[0], ...argv.slice(1)].join(' ');
      const { code, output, reason } = argv[0] === 'test' || argv[0] === 'grep'
        ? fileAcceptance(argv, cwd) : await runner(argv, { cwd, env, timeoutMs: remaining });
      if (output) record(redact(output.slice(-limit)));
      record(redact(label.slice(0, 1024)) + ' → ' + (reason || 'exit ' + code));
      if (code !== 0 || reason) return { ok: false, log, highRisk };
    }
    return { ok: true, log, highRisk };
  } catch (error) {
    record(redact(error.message));
    return { ok: false, log, highRisk };
  }
}
