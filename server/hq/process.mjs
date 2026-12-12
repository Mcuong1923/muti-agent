// Cùng một mô tả lệnh cho spawn, execFile và execFileSync.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const hqScript = fileURLToPath(new URL('../../bin/hq.mjs', import.meta.url));
// cmd.exe đọc batch theo code page của máy. Giữ batch là ASCII, để Node đọc URL UTF-8.
const hqBatch = '@echo off\r\nsetlocal DisableDelayedExpansion\r\nif not defined HQ_NODE_EXE set "HQ_NODE_EXE=node"\r\n"%HQ_NODE_EXE%" "%~dp0hq.cjs" %*\r\n';

export function writeHqShim(dir, { platform = process.platform, node = process.execPath, script = hqScript } = {}) {
  const windows = platform === 'win32';
  const file = path.join(dir, windows ? 'hq.cmd' : 'hq');
  const sh = value => "'" + value.replaceAll("'", "'\\''") + "'";
  fs.mkdirSync(dir, { recursive: true });
  if (windows) {
    const url = JSON.stringify(pathToFileURL(script).href);
    fs.writeFileSync(path.join(dir, 'hq.cjs'), 'process.argv[1] = require("node:url").fileURLToPath(' + url + ');\nimport(' + url + ');\n');
  }
  const body = windows ? hqBatch : '#!/bin/sh\nexec ' + sh(node) + ' ' + sh(script) + ' "$@"\n';
  fs.writeFileSync(file, body, { mode: 0o755 });
  return file;
}

function pathKey(env, platform) {
  return platform === 'win32' ? Object.keys(env).sort().find(k => k.toUpperCase() === 'PATH') || 'Path' : 'PATH';
}

export function prependPath(env, dir, platform = process.platform) {
  const key = pathKey(env, platform);
  const result = { ...env };
  if (platform === 'win32') {
    for (const k of Object.keys(result)) if (k !== key && k.toUpperCase() === 'PATH') delete result[k];
  }
  result[key] = env[key] ? dir + (platform === 'win32' ? ';' : ':') + env[key] : dir;
  return result;
}

function windowsFile(name, env, cwd) {
  if (/[\\/:]/.test(name)) return path.win32.isAbsolute(name) ? name : path.resolve(cwd, name);
  const suffixes = path.win32.extname(name) ? [''] : ['.exe', '.cmd', '.bat'];
  for (const dir of (env[pathKey(env, 'win32')] || '').split(';').filter(Boolean)) {
    for (const ext of suffixes) {
      const candidate = path.resolve(cwd, dir.replace(/^"(.*)"$/, '$1'), name + ext);
      if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) return candidate;
    }
  }
  return name;
}

// Shim npm chuyển argv sang entry Node nằm tương đối với tệp batch.
function npmShimEntry(file) {
  if (!fs.existsSync(file)) return null;
  const body = fs.readFileSync(file, 'utf8');
  if (body === hqBatch) return path.join(path.dirname(file), 'hq.cjs');
  const match = /^(?:@echo off\s+)?@?node(?:\.exe)?\s+"%~dp0[\\/]?([^"%\r\n]+\.[cm]?js)"\s+%\*\s*$/i.exec(body)
    || /(?:^|\n)endLocal & goto #_undefined_# 2>NUL \|\| title %COMSPEC% & "%_prog%"\s+"%dp0%[\\/]([^"%\r\n]+\.[cm]?js)"\s+%\*\s*$/i.exec(body);
  if (!match) return null;
  const entry = path.resolve(path.dirname(file), match[1].replaceAll('\\', path.sep));
  return fs.statSync(entry, { throwIfNoEntry: false })?.isFile() ? entry : null;
}

// Quy tắc argv của Windows CRT, kể cả dấu \ trước nháy và ở cuối tham số.
export function windowsArg(arg) {
  return '"' + arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
}

export function prepareCommand(file, args, { platform = process.platform, env = process.env, cwd = process.cwd() } = {}) {
  if (platform === 'win32') file = windowsFile(file, env, cwd);
  if (/\.[cm]js$/i.test(file) || (platform === 'win32' && /\.js$/i.test(file))) {
    return { file: process.execPath, args: [file, ...args], options: {} };
  }
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(file)) return { file, args, options: {} };
  const entry = npmShimEntry(file);
  if (entry) return { file: process.execPath, args: [entry, ...args], options: {} };
  // Batch tùy biến có thể mở rộng %* lần nữa. Chỉ chuyển các literal an toàn.
  if (/[%"!\x00-\x1f]/.test(file) || args.some(a => /[%"!&|<>^()\x00-\x1f]/.test(a))) {
    throw new Error('Shim .cmd không hỗ trợ ký tự đặc biệt này. Chọn entry Node hoặc .exe của CLI.');
  }
  const cmd = path.win32.join(env.SystemRoot || process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
  const line = [file, ...args].map(windowsArg).join(' ');
  return { file: cmd, args: ['/d', '/v:off', '/s', '/c', '"' + line + '"'], options: { windowsVerbatimArguments: true } };
}
