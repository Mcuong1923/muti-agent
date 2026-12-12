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
  const originalCwd = process.cwd();
  let dir;
  before(() => {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('HQ_')) delete process.env[key];
    }
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hq-suite-')));
    process.env.TMPDIR = dir;
    process.env.FAKE_HQ_ROOT = dir;
    process.chdir(dir);
  });
  after(() => {
    process.chdir(originalCwd);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });
}

const argv = process.argv.slice(2);
const fixtureFile = fs.realpathSync(fileURLToPath(import.meta.url));
const kind = argv[0] === 'exec' ? 'codex' : argv.includes('--input-format') ? 'agy' : 'claude';
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const hq = (...a) => execFileSync('hq', a, { encoding: 'utf8', env: process.env }).trim();

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try { return fs.realpathSync(process.argv[1]) === fixtureFile; }
  catch { return false; }
}

let input = '';
// Node có thể tự phát hiện tệp này khi chạy node --test không truyền danh sách.
if (argv.includes('--fixture-agent') && argv[0] !== 'models' && isEntryPoint()) {
  const cwd = fs.realpathSync('.');
  const root = process.env.FAKE_HQ_ROOT;
  const relative = root && path.relative(fs.realpathSync(root), cwd);
  if (cwd === path.dirname(path.dirname(fixtureFile)) ||
      !relative || relative.split(path.sep)[0] === '..' || path.isAbsolute(relative) ||
      !/^T-\d+$/.test(process.env.HQ_TICKET || '')) {
    throw new Error('Fake-agent cần cwd trong fixture và mã ticket giả hợp lệ');
  }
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
    if (prompt.includes('Việc của bạn: REVIEW')) {
      tool('Bash', { command: 'git diff' }); nap();
      hq('review', 'approve', 'Ổn');
    } else if (/Tiêu đề: LỆNH TỔNG/.test(prompt) && !prompt.includes('Các ticket con bạn đã chia ra')) {
      tool('Bash', { command: 'hq team' });
      hq('plan', 'save', 'Mục tiêu: tạo và kiểm tra hai tệp.\nGiao Codex a.txt và Antigravity b.txt.\nDuyệt từng thay đổi rồi kiểm tra nhánh tích hợp.');
      const a = hq('task', 'create', '--to', 'codex', '--title', 'Tạo a.txt', '--body', 'ghi a');
      const b = hq('task', 'create', '--to', 'antigravity', '--title', 'Tạo b.txt', '--body', 'ghi b');
      hq('msg', 'send', '--to', 'commander', '--body', `Đã chia: ${a} / ${b}`);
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
