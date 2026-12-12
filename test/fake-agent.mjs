// Agent giả để kiểm thử Hypexus mà không tốn token: giả lập output của claude / codex / agy
// và gọi lệnh `hq` như agent thật.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { before, after } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Mỗi tệp test chạy trong một process Node riêng. Engine lấy env và cwd từ process này.
export function isolateHqTests() {
  let fixture;
  before(() => { fixture = createHqFixture(); });
  after(() => fixture?.cleanup());
}

// Smoke cũng dùng cùng ranh giới: chỉ tiến trình con của fixture được nhận phiên HQ giả.
export function createHqFixture() {
  const originalCwd = process.cwd();
  const keys = [...Object.keys(process.env).filter(key => key.startsWith('HQ_')),
    'TMPDIR', 'TEMP', 'TMP', 'FAKE_HQ_ROOT', 'FAKE_HQ_CHECK_SHIM', 'GIT_CEILING_DIRECTORIES'];
  const originalEnv = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const tempPath = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-suite-'));
  const dir = fs.realpathSync.native(tempPath);
  for (const key of keys) delete process.env[key];
  for (const key of ['TMPDIR', 'TEMP', 'TMP', 'FAKE_HQ_ROOT', 'GIT_CEILING_DIRECTORIES']) process.env[key] = dir;
  process.chdir(dir);
  return { dir, tempPath, async cleanup() {
    process.chdir(originalCwd);
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}

// Entry Node native: W1 chạy .cjs/.mjs qua process.execPath, không cần shell/POSIX.
export function writeFakeAgent(dir, { delay = 0, extension = 'mjs' } = {}) {
  if (!['cjs', 'mjs'].includes(extension)) throw new Error('Entry fixture cần .cjs hoặc .mjs');
  const entry = path.join(dir, `fake-agent.${extension}`);
  fs.writeFileSync(entry, `#!${process.execPath}
process.env.FAKE_DELAY = ${JSON.stringify(String(delay))};
process.argv[1] = ${JSON.stringify(fixtureFile)};
process.argv.push('--fixture-agent');
import(${JSON.stringify(import.meta.url)});
`, { mode: 0o755 });
  return entry;
}

const childTasks = [
  { to: 'codex', file: 'a.txt', check: 'test/a.test.mjs' },
  { to: 'antigravity', file: 'b.txt', check: 'test/b.test.mjs' },
];

// Ghi vào repo thử trước khi tạo worktree để mỗi dev có thể nghiệm thu độc lập.
export function writeFakeTaskChecks(repo) {
  fs.mkdirSync(path.join(repo, 'test'), { recursive: true });
  for (const { to, file, check } of childTasks) {
    fs.writeFileSync(path.join(repo, check), `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('${to} ghi ${file} kèm mã ticket', () => {
  const output = readFileSync(new URL('../${file}', import.meta.url), 'utf8');
  assert.match(output, /^${to} T-\\d+\\n$/);
});
`);
  }
}

const argv = process.argv.slice(2);
const fixtureFile = fs.realpathSync.native(fileURLToPath(import.meta.url));
const kind = argv[0] === 'exec' ? 'codex' : argv.includes('--input-format') ? 'agy' : 'claude';
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const hqScript = fileURLToPath(new URL('../bin/hq.mjs', import.meta.url));
const hq = (...a) => execFileSync(process.execPath, [hqScript, ...a], {
  encoding: 'utf8', env: process.env, timeout: 15_000,
}).trim();

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try { return path.relative(fixtureFile, fs.realpathSync.native(process.argv[1])) === ''; }
  catch { return false; }
}

let input = '';
// Node có thể tự phát hiện tệp này khi chạy node --test không truyền danh sách.
if (argv.includes('--fixture-agent') && argv[0] !== 'models' && isEntryPoint()) {
  const cwd = fs.realpathSync.native('.');
  const root = process.env.FAKE_HQ_ROOT;
  const relative = root && path.relative(fs.realpathSync.native(root), cwd);
  if (path.relative(path.dirname(path.dirname(fixtureFile)), cwd) === '' ||
      !relative || relative.split(path.sep)[0] === '..' || path.isAbsolute(relative) ||
      !/^T-\d+$/.test(process.env.HQ_TICKET || '')) {
    throw new Error('Fake-agent cần cwd trong fixture và mã ticket giả hợp lệ');
  }
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => {
    input += c;
    if (kind === 'agy' && input.includes('\n')) run(JSON.parse(input.split('\n')[0]).message.content);
  });
  process.stdin.on('end', () => { if (kind !== 'agy') run(input); });
}

let ran = false;
function tool(name, inputObj) {
  if (kind === 'claude') { out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name, input: inputObj }] } }); out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't' }] } }); }
  if (kind === 'codex') { out({ type: 'item.started', item: { id: `i${Math.random()}`, type: 'command_execution', command: inputObj.command || name } }); out({ type: 'item.completed', item: { id: 'x', type: 'command_execution' } }); }
  if (kind === 'agy') { out({ event: 'step_update', step_update: { step_index: 1, step_type: 'tool', tool_name: 'run_command', tool_info: { parameters: { CommandLine: inputObj.command || name } }, state: 'RUNNING' } }); out({ event: 'step_update', step_update: { step_index: 1, step_type: 'tool', state: 'DONE' } }); }
}
function say(text) {
  if (kind === 'claude') out({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  if (kind === 'codex') out({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text } });
  if (kind === 'agy') { out({ event: 'step_update', step_update: { step_index: 2, step_type: 'agent_response', text_delta: text, state: 'DONE' } }); }
}
function run(prompt) {
  if (ran) return; ran = true;
  const nap = () => { const ms = Number(process.env.FAKE_DELAY || 0); if (ms) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
  if (kind === 'claude') out({ type: 'system', subtype: 'init', session_id: 'fake' });
  if (kind === 'codex') out({ type: 'thread.started', thread_id: 'fake' });
  if (kind === 'agy') out({ event: 'init', init: { conversation_id: 'fake' } });
  const me = process.env.HQ_AGENT, ticket = process.env.HQ_TICKET;
  try {
    if (process.env.FAKE_HQ_CHECK_SHIM === '1') {
      // Chỉ lệnh cố định không có tham số phức tạp đi qua batch shim thật của engine.
      const identity = process.platform === 'win32'
        ? execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'hq.cmd whoami'], { encoding: 'utf8', timeout: 15_000 })
        : execFileSync('hq', ['whoami'], { encoding: 'utf8', timeout: 15_000 });
      if (!identity.includes(me)) throw new Error('Shim HQ không trả về agent của fixture');
      fs.writeFileSync('hq-shim.txt', identity);
    }
    if (prompt.includes('Việc của bạn: REVIEW')) {
      tool('Bash', { command: 'git diff' }); nap();
      hq('review', 'approve', 'Ổn');
    } else if (/Tiêu đề: LỆNH TỔNG/.test(prompt) && !prompt.includes('Các ticket con bạn đã chia ra')) {
      tool('Bash', { command: 'hq team' });
      hq('plan', 'save', 'Mục tiêu: tạo và kiểm tra hai tệp.\nGiao Codex a.txt và Antigravity b.txt.\nDuyệt từng thay đổi rồi kiểm tra nhánh tích hợp.');
      const created = childTasks.map(({ to, file, check }) => hq('task', 'create',
        '--to', to, '--title', `Tạo ${file}`, '--body', `Ghi tên agent và mã ticket vào ${file}`,
        '--scope', JSON.stringify([file]), '--accept', `node --test ${check}`));
      hq('msg', 'send', '--to', 'commander', '--act', 'inform', '--body', `Đã chia: ${created.join(' / ')}`);
      hq('memory', 'add', 'Dự án dùng file txt để thử');
      hq('done', 'Kế hoạch: chia 2 việc');
    } else if (prompt.includes('Các ticket con bạn đã chia ra')) {
      if (!fs.existsSync('a.txt') || !fs.existsSync('b.txt')) throw new Error('CTO chưa thấy kết quả của hai việc con');
      hq('done', 'Tổng hợp: cả 2 việc con đã xong');
    } else {
      const name = /Tạo (\w+\.txt)/.exec(prompt)?.[1] || `${ticket}.txt`;
      nap(); tool('Write', { file_path: name }); nap();
      fs.writeFileSync(path.join(process.cwd(), name), `${me} ${ticket}\n`);
      hq('done', `Đã tạo ${name}`);
    }
    say('Xong.');
    if (kind === 'claude') out({ type: 'result', subtype: 'success', is_error: false, result: 'Xong.', total_cost_usd: 0.01 });
    if (kind === 'codex') out({ type: 'turn.completed', usage: {} });
    if (kind === 'agy') out({ event: 'result', result: {} });
  } catch (e) {
    process.stderr.write(String(e.stderr || e.message));
    if (kind === 'claude') out({ type: 'result', subtype: 'error', is_error: true, result: String(e.message) });
    process.exitCode = 1;
  }
}
