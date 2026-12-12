import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { workload } from './hq-simulate.mjs';
import { runGate } from '../server/hq/gate.mjs';

const execute = promisify(execFile);

// Fake-agent gọi bin/hq.mjs tương đối với chính nó. Trong thư mục tạm chỉ có lệnh
// done này: nó ghi biên nhận đúng một lần sau khi kết quả trên đĩa qua tự kiểm.
const localDone = `import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const { HQ_TICKET: id, PREFLIGHT_CHECK, PREFLIGHT_DEFECT, PREFLIGHT_RECEIPT } = process.env;
const file = id + '.txt';
assert.deepEqual(process.argv.slice(2), ['done', 'Đã tạo ' + file]);
const original = fs.readFileSync(file);
if (PREFLIGHT_DEFECT === '1') fs.appendFileSync(file, 'sai mã vé');
const checks = [];
function check() {
  const result = spawnSync(process.execPath, ['--test', PREFLIGHT_CHECK], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.signal || ![0, 1].includes(result.status)) throw new Error('Lỗi tiến trình tự kiểm: ' + result.signal + '/' + result.status);
  checks.push(result.status);
  return result;
}
let result = check();
if (result.status === 1 && PREFLIGHT_DEFECT === '1') {
  fs.writeFileSync(file, original);
  result = check();
}
if (result.status !== 0) throw new Error(result.stdout + result.stderr);
fs.writeFileSync(PREFLIGHT_RECEIPT, JSON.stringify({ id, checks }), { flag: 'wx' });
`;

// So nội dung cả tệp nền để gate thấy được tệp mới, tệp sửa và tệp bị xóa.
async function snapshot(cwd) {
  const files = new Map();
  for (const name of await fs.readdir(cwd, { recursive: true })) {
    const full = path.join(cwd, name);
    const stat = await fs.lstat(full);
    if (stat.isDirectory()) continue;
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Tệp fixture không hợp lệ: ' + name);
    files.set(name.split(path.sep).join('/'), await fs.readFile(full));
  }
  return files;
}

async function runTicket(root, item, agent) {
  const { id } = item;
  if (!/^T-\d+$/.test(id)) throw new Error('Mã vé fixture không hợp lệ');
  const cwd = path.join(root, id);
  const file = id + '.txt';
  const check = 'test/' + id + '.test.mjs';
  const receipt = path.join(root, id + '.done.json');
  await fs.mkdir(cwd);
  for (const dir of ['test', 'scripts', 'src/office', 'docs']) await fs.mkdir(path.join(cwd, dir), { recursive: true });
  await fs.copyFile(new URL('./module-map.mjs', import.meta.url), path.join(cwd, 'scripts/module-map.mjs'));
  await fs.writeFile(path.join(cwd, 'docs/ARCHITECTURE.md'), '### Module map\n| Module | Lines | What it is |\n| --- | ---: | --- |\n');
  await fs.writeFile(path.join(cwd, check), `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
assert.equal(readFileSync(${JSON.stringify(file)}, 'utf8'), ${JSON.stringify(agent + ' ' + id + '\n')});
`);
  const baseline = await snapshot(cwd);
  const env = {
    ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
    TMPDIR: root, TEMP: root, TMP: root, FAKE_HQ_ROOT: root, HQ_TICKET: id, HQ_AGENT: agent,
    PREFLIGHT_CHECK: check, PREFLIGHT_DEFECT: item.defect ? '1' : '0', PREFLIGHT_RECEIPT: receipt,
  };
  const codex = agent === 'codex';
  const args = codex ? ['exec'] : ['--input-format', 'stream-json'];
  const prompt = 'Việc của bạn: ' + id;
  const running = execute(process.execPath, [path.join(root, 'test/fake-agent.mjs'), ...args, '--fixture-agent'], { cwd, env, timeout: 30_000 });
  running.child.stdin.end(codex ? prompt : JSON.stringify({ message: { content: prompt } }) + '\n');
  const { stdout } = await running;
  const frames = stdout.trim().split('\n').map(line => JSON.parse(line));
  if (!frames.some(frame => codex ? frame.type === 'turn.completed' : frame.event === 'result')) throw new Error('Thiếu frame hoàn tất ' + id);
  const submitted = JSON.parse(await fs.readFile(receipt, 'utf8'));
  if (submitted.id !== id) throw new Error('Biên nhận sai vé ' + id);
  const after = await snapshot(cwd);
  const paths = new Set([...baseline.keys(), ...after.keys()]);
  const files = [...paths].filter(name => !baseline.has(name) || !after.has(name) || !after.get(name).equals(baseline.get(name)));
  const ticket = { scope: [file], accept: ['node --test ' + check], risk: item.highRisk ? 'high' : 'low' };
  const gate = await runGate({ cwd, ticket, files });
  return { id, checks: submitted.checks, gatePassed: gate.ok, peer: gate.ok && gate.highRisk };
}

// Tải và cờ lấy từ T-162. Mỗi vé chỉ giao một tệp .txt; test và module-map thuộc nền fixture.
// "peer" là quyết định chuyển review sau gate. Fixture không chạy người duyệt hoặc đồng hồ mô phỏng.
export async function runPreflightFixture(input = workload) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hq-preflight-'));
  try {
    await fs.mkdir(path.join(root, 'test'));
    await fs.mkdir(path.join(root, 'bin'));
    await fs.copyFile(new URL('../test/fake-agent.mjs', import.meta.url), path.join(root, 'test/fake-agent.mjs'));
    await fs.writeFile(path.join(root, 'bin/hq.mjs'), localDone);
    const rows = [];
    for (const [index, item] of input.entries()) {
      rows.push(await runTicket(root, item, index % 2 ? 'antigravity' : 'codex'));
    }
    return rows;
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await runPreflightFixture(), null, 2));
}
