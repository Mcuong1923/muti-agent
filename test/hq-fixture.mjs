import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { after, before } from 'node:test';
import { isolateHqTests } from './fake-agent.mjs';

export const hqScript = fileURLToPath(new URL('../bin/hq.mjs', import.meta.url));
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

export function isolateHqFixtures() {
  const originalLock = process.env.HQ_VERIFY_LOCK_DIR;
  isolateHqTests();
  before(() => { process.env.HQ_VERIFY_LOCK_DIR = path.join(process.env.FAKE_HQ_ROOT, 'verify.lock'); });
  after(() => {
    if (originalLock === undefined) delete process.env.HQ_VERIFY_LOCK_DIR;
    else process.env.HQ_VERIFY_LOCK_DIR = originalLock;
  });
}

export async function waitForFixture(check, message = 'Hết thời gian chờ fixture', onTimeout) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await delay(20);
  }
  const diagnostics = onTimeout ? await onTimeout() : '';
  throw new Error(diagnostics ? message + '\n' + diagnostics : message);
}

const fixtureGuard = `
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const cwd = fs.realpathSync.native('.');
const root = process.env.FAKE_HQ_ROOT;
const relative = root && path.relative(fs.realpathSync.native(root), cwd);
if (!relative || relative.split(path.sep)[0] === '..' || path.isAbsolute(relative) ||
    path.relative(fs.realpathSync.native(${JSON.stringify(repoRoot)}), cwd) === '') {
  throw new Error('Fixture cần cwd bên trong thư mục thử nghiệm');
}
async function waitForFile(name) {
  const deadline = Date.now() + 30_000;
  while (!fs.existsSync(name)) {
    if (Date.now() >= deadline) throw new Error('Quá hạn chờ ' + name);
    await delay(25);
  }
}
`;

function writeScript(file, source) {
  fs.writeFileSync(file, `#!/usr/bin/env node\n${source}`, { mode: 0o700 });
  return file;
}

// W1 mở .cjs bằng Node trên Windows, còn POSIX chạy bằng shebang.
export function writeAgent(dir, name, source) {
  return writeScript(path.resolve(dir, `${name}.cjs`), `
if (process.argv[2] === 'models') process.exit(0);
${fixtureGuard}
const { execFileSync, spawn } = require('node:child_process');
const ticket = process.env.HQ_TICKET;
if (!/^T-\\d+$/.test(ticket || '')) throw new Error('Fixture cần mã ticket giả');
const emit = (event) => console.log(JSON.stringify(event));
const hq = (...args) => {
  if (!/^http:\\/\\/127\\.0\\.0\\.1:\\d+$/.test(process.env.HQ_URL || '') || !process.env.HQ_RUN_PASS) {
    throw new Error('Fixture cần phiên HQ trên cổng loopback');
  }
  return execFileSync(process.execPath, [${JSON.stringify(hqScript)}, ...args], { encoding: 'utf8' }).trim();
};
async function readPrompt() {
  const agy = process.argv.includes('--input-format');
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    input += chunk;
    if (agy && input.includes('\\n')) return JSON.parse(input.split('\\n', 1)[0]).message.content;
  }
  if (agy) throw new Error('Thiếu frame lời dặn của Antigravity');
  return input;
}
(async () => {
${source}
})().catch((err) => { console.error(err); process.exitCode = 1; });
`);
}

export function linkDirectory(target, link) {
  fs.symlinkSync(path.resolve(target), link, process.platform === 'win32' ? 'junction' : 'dir');
}

// Trên Windows, W1 đọc entry Node trong shim npm.cmd rồi chạy bằng process.execPath.
export function fakeNpmEnv(dir, source, env = process.env) {
  const bin = fs.mkdtempSync(path.join(dir, 'fake-npm-'));
  const body = `${fixtureGuard}
(async () => {
${source}
})().catch((err) => { console.error(err); process.exitCode = 1; });
`;
  if (process.platform === 'win32') {
    writeScript(path.join(bin, 'npm.cjs'), body);
    fs.writeFileSync(path.join(bin, 'npm.cmd'), '@echo off\r\n@node "%~dp0npm.cjs" %*\r\n');
  } else {
    fs.writeFileSync(path.join(bin, 'package.json'), '{"type":"commonjs"}\n');
    writeScript(path.join(bin, 'npm'), body);
  }
  // Windows dùng entry JS tuyệt đối. POSIX cần thêm đường dẫn Node cho shebang.
  const fixturePath = process.platform === 'win32' ? bin : [bin, path.dirname(process.execPath)].join(path.delimiter);
  const fixtureEnv = { ...env };
  for (const key of Object.keys(fixtureEnv)) {
    if (/^(path|npm_execpath)$/i.test(key)) delete fixtureEnv[key];
  }
  return { ...fixtureEnv, PATH: fixturePath };
}
