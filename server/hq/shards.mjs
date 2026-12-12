// Hàng đợi E2E nền: giữ worktree, build theo ticket/nguồn, tách output mỗi shard.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareCommand } from './process.mjs';
import { spawnWindowsJob, windowsJobLifecycle } from './windows.mjs';

export function parseShard(value) {
  const match = /^(\d{1,3})\/(\d{1,3})$/.exec(String(value));
  if (!match || Number(match[1]) < 1 || Number(match[1]) > Number(match[2]) || Number(match[2]) > 128) {
    throw new Error('Shard phải là i/n với 1 ≤ i ≤ n ≤ 128');
  }
  return { index: Number(match[1]), total: Number(match[2]), value: `${Number(match[1])}/${Number(match[2])}` };
}

export function parseSpec(value, cwd) {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || !/^(?:tests\/e2e\/)?[\w./-]+\.spec\.[cm]?[jt]sx?$/.test(value) || value.split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('-'))) {
    throw new Error('Spec phải là tệp .spec.ts/.spec.js trong tests/e2e');
  }
  const relative = value.startsWith('tests/e2e/') ? value : `tests/e2e/${value}`;
  const root = fs.realpathSync.native(path.join(cwd, 'tests/e2e'));
  const file = fs.realpathSync.native(path.join(cwd, relative));
  const inside = path.relative(root, file);
  if (inside.startsWith('..' + path.sep) || path.isAbsolute(inside) || !fs.statSync(file).isFile()) throw new Error('Spec nằm ngoài tests/e2e');
  return relative;
}

export function fingerprint(cwd) {
  const hash = createHash('sha256');
  const ignored = /^(?:data|node_modules|\.venv|bower_components|\.git|\.next.*|test-results.*|playwright-report.*|blob-report.*|out|coverage|\.demo-build|demo-site|\.DS_Store)$/;
  const walk = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ignored.test(item.name) || item.name === 'next-env.d.ts' || item.name.endsWith('.tsbuildinfo')) continue;
      const file = path.join(dir, item.name);
      if (item.isDirectory()) walk(file);
      else if (item.isFile() || item.isSymbolicLink()) {
        // Hash nội dung toàn cây nguồn (gồm file chưa commit và mọi đuôi file), không gọi Git.
        hash.update(path.relative(cwd, file).split(path.sep).join('/')).update('\0');
        hash.update(item.isSymbolicLink() ? 'link' : String(fs.statSync(file).mode & 0o111)).update('\0');
        hash.update(item.isSymbolicLink() ? fs.readlinkSync(file) : fs.readFileSync(file)).update('\0');
      }
    }
  };
  walk(cwd);
  return hash.digest('hex');
}

const building = new Map(), using = new Map();
export function buildDist(ticket, srcHash) {
  if (!/^T-\d+$/.test(ticket || '') || !/^[a-f0-9]{64}$/.test(srcHash || '')) throw new Error('Ticket/hash build không hợp lệ');
  return `.next-verify-${ticket.toLowerCase()}-${srcHash}`;
}

function buildMarker(cwd, distDir, srcHash) {
  try {
    const dir = path.join(cwd, distDir);
    const marker = JSON.parse(fs.readFileSync(path.join(dir, '.hq-build.json'), 'utf8'));
    const buildId = fs.readFileSync(path.join(dir, 'BUILD_ID'), 'utf8');
    return marker.srcHash === srcHash && marker.buildId === buildId && buildId ? marker : null;
  } catch { return null; }
}

function pruneBuilds(cwd, ticket) {
  const pattern = new RegExp(`^\\.next-verify-${ticket.toLowerCase()}-[a-f0-9]{64}$`);
  const entries = fs.readdirSync(cwd, { withFileTypes: true }).filter((e) => e.isDirectory() && pattern.test(e.name))
    .map((e) => ({ dir: path.join(cwd, e.name), used: fs.statSync(path.join(cwd, e.name, '.hq-build.json'), { throwIfNoEntry: false })?.mtimeMs || 0 }))
    .sort((a, b) => b.used - a.used || a.dir.localeCompare(b.dir));
  for (const entry of entries.slice(2)) {
    if (using.has(entry.dir)) continue; // Không gỡ dist mà shard/build khác còn đang dùng.
    fs.rmSync(entry.dir, { recursive: true, force: true });
    // Next có thể sinh bản sao tsconfig bên cạnh dist.
    fs.rmSync(entry.dir + '.tsconfig.json', { force: true });
    fs.rmSync(entry.dir + '.tsconfig.json.tsbuildinfo', { force: true });
  }
}

// Dùng chung cho queue và verify; cache promise chỉ gom lượt build đang chạy, không thay kiểm tra đĩa.
export async function withBuild({ cwd, ticket, srcHash = fingerprint(cwd), sourceHash = fingerprint, run }, consume = async () => {}) {
  cwd = fs.realpathSync.native(cwd);
  const distDir = buildDist(ticket, srcHash), dir = path.join(cwd, distDir);
  using.set(dir, (using.get(dir) || 0) + 1);
  try {
    let promise = building.get(dir);
    if (!promise) {
      promise = (async () => {
        if (!buildMarker(cwd, distDir, srcHash)) {
          // Marker lệch/thiếu: loại artifact cũ trong chính namespace này trước khi build.
          fs.rmSync(dir, { recursive: true, force: true });
          await run(distDir);
          if (sourceHash(cwd) !== srcHash) throw new Error('Nguồn đổi trong lúc build; hãy chạy lại shard');
          const buildId = fs.readFileSync(path.join(dir, 'BUILD_ID'), 'utf8');
          if (!buildId) throw new Error('Build thiếu BUILD_ID, không chạy E2E');
          fs.writeFileSync(path.join(dir, '.hq-build.json'), JSON.stringify({ srcHash, buildId }));
        }
      })();
      building.set(dir, promise);
    }
    try { await promise; }
    finally { if (building.get(dir) === promise) building.delete(dir); }
    const marker = buildMarker(cwd, distDir, srcHash);
    if (!marker || sourceHash(cwd) !== srcHash) throw new Error('Nguồn hoặc build đã đổi; hãy chạy lại shard');
    const now = new Date();
    fs.utimesSync(path.join(dir, '.hq-build.json'), now, now);
    const result = await consume(distDir);
    if (!buildMarker(cwd, distDir, srcHash) || fs.readFileSync(path.join(dir, 'BUILD_ID'), 'utf8') !== marker.buildId) {
      throw new Error('Build bị thay trong lúc xác minh; hãy chạy lại shard');
    }
    return result;
  } finally {
    const count = using.get(dir) - 1;
    if (count) using.set(dir, count); else using.delete(dir);
    pruneBuilds(cwd, ticket);
  }
}

function runCommand(file, args, { cwd, env, log, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const command = prepareCommand(file, args, { cwd, env });
    const windows = process.platform === 'win32';
    const jobName = `Local\\Hypexus-shard-${randomUUID()}`;
    const options = { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: !windows, ...command.options };
    const child = windows ? spawnWindowsJob(jobName, command, options) : spawn(command.file, command.args, options);
    const tree = windows ? windowsJobLifecycle(child, jobName, (err) => fs.appendFileSync(log, `\nĐang chờ dọn cây tiến trình: ${err.message}\n`)) : null;
    const groupExists = () => {
      if (!child.pid) return false;
      try { process.kill(-child.pid, 0); return true; } catch (err) { return err.code !== 'ESRCH'; }
    };
    const kill = () => {
      if (tree) tree.stop();
      else if (groupExists()) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* nhóm vừa thoát */ } }
    };
    let draining;
    const drain = () => draining ||= (async () => {
      if (tree) await tree.drain();
      else { kill(); while (groupExists()) await delay(25); }
    })();
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    const write = (chunk) => fs.appendFileSync(log, chunk);
    child.stdout.on('data', write); child.stderr.on('data', write);
    child.stdin.on('error', () => {}); child.stdin.end();
    child.once('error', (err) => { clearTimeout(timeout); reject(err); });
    child.once('exit', drain);
    child.once('close', async (code, signal) => {
      clearTimeout(timeout);
      await drain();
      if (code === 0 && !timedOut) resolve();
      else reject(new Error(timedOut ? 'Quá hạn chạy shard' : `Lệnh ${file} lỗi (${code ?? signal})`));
    });
  });
}

export function createShardQueue({ run = runCommand, sourceHash = fingerprint, port, concurrency = Math.max(1, Math.min(4, os.availableParallelism?.() || os.cpus().length)), timeoutMs = 25 * 60_000, env: baseEnv = process.env,
  outputRoot = path.join(os.tmpdir(), 'hypexus-shards') } = {}) {
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('Số shard đồng thời phải lớn hơn 0');
  const waiting = [], jobs = new Map(), ports = new Set();
  let active = 0;
  const keyOf = (cwd, ticket) => path.resolve(cwd) + '\0' + ticket;
  const publicJob = (job) => ({ queued: true, id: job.id, ticket: job.ticket, shard: job.shard, spec: job.spec, srcHash: job.hash, sourceHash: job.hash, state: job.state, outputDir: job.outputDir, distDir: job.distDir, report: job.report });
  function invalidate(job, currentHash) {
    if (job.hash === currentHash || job.state === 'stale') return false;
    job.state = 'stale';
    job.error = 'Nguồn đã đổi; cần chạy lại shard trên bản nguồn hiện hành';
    return true;
  }
  function report(job) {
    // Các waiter có thể cùng phát hiện stale: giữ cả lượt cập nhật báo cáo trong vòng đời job.
    job.reporting = (job.reporting || Promise.resolve()).then(() => writeReport(job));
    return job.reporting;
  }
  async function writeReport(job) {
    try {
      fs.writeFileSync(job.report, JSON.stringify({ ...publicJob(job), error: job.error || '', log: job.log, finishedAt: job.finishedAt }, null, 2));
    } catch (err) { job.state = 'failed'; job.error = `Không ghi được báo cáo shard: ${err.code || 'lỗi I/O'}`; }
    const label = job.state === 'passed' ? 'ĐẠT' : job.state === 'stale' ? 'CẦN CHẠY LẠI' : 'LỖI';
    const text = `${job.ticket} E2E ${job.spec ? job.spec + ' ' : ''}shard ${job.shard}: ${label}${job.error ? ` — ${job.error}` : ''}. Báo cáo: ${job.report}; log: ${job.log}`;
    try { await job.onReport?.(text); } catch { /* lỗi nơi nhận không làm mất hoàn tất/khóa worktree */ }
  }
  async function runJob(job) {
    let chosenPort;
    try {
      job.state = 'running';
      if (invalidate(job, sourceHash(job.cwd))) return;
      const env = { ...baseEnv, OFFICE_DIST_DIR: job.distDir, E2E_OUT: path.join(job.outputDir, 'results'),
        PLAYWRIGHT_HTML_OUTPUT_DIR: path.join(job.outputDir, 'html'), PLAYWRIGHT_BLOB_OUTPUT_DIR: path.join(job.outputDir, 'blob'),
        PLAYWRIGHT_HTML_OPEN: 'never', PLAYWRIGHT_JSON_OUTPUT_NAME: path.join(job.outputDir, 'report.json') };
      delete env.TURBOPACK;
      await withBuild({ cwd: job.cwd, ticket: job.ticket, srcHash: job.hash, sourceHash,
        run: () => run('npm', ['run', 'build', '--', '--webpack'], { cwd: job.cwd, env, log: job.log, timeoutMs }) }, async () => {
        if (invalidate(job, sourceHash(job.cwd))) return;
        const getPort = port || (await import('./verify.mjs')).freePort;
        for (let attempt = 0; attempt < 64; attempt++) {
          const candidate = await getPort();
          // Các fixture dùng cả dải cổng base..base+47.
          if (![...ports].some((p) => Math.abs(p - candidate) <= 47)) { chosenPort = candidate; ports.add(candidate); break; }
        }
        if (!chosenPort) throw new Error('Không còn nhóm cổng shard trống');
        env.E2E_PORT = String(chosenPort);
        await run('npm', ['run', 'test:e2e', '--', ...(job.spec ? [job.spec] : []), `--shard=${job.shard}`, '--reporter=list,blob,html'],
          { cwd: job.cwd, env, log: job.log, timeoutMs });
      });
      job.state = 'passed';
      invalidate(job, sourceHash(job.cwd));
    } catch (err) {
      job.state = 'failed';
      job.error = String(err.message).slice(0, 500);
    } finally {
      if (chosenPort) ports.delete(chosenPort);
      job.finishedAt = new Date().toISOString();
      await report(job);
      job.resolve({ ...publicJob(job), error: job.error || '' });
    }
  }
  function pump() {
    while (active < concurrency && waiting.length) {
      const job = waiting.shift();
      active++;
      runJob(job).finally(() => { active--; pump(); });
    }
  }
  return {
    queueShard({ cwd, ticket, shard = '1/1', spec, onReport, outputRoot: reportRoot = outputRoot }) {
      const parsed = parseShard(shard);
      if (!/^T-\d+$/.test(ticket || '') || !cwd || !fs.statSync(cwd).isDirectory()) throw new Error('Worktree/ticket shard không hợp lệ');
      cwd = fs.realpathSync.native(cwd);
      spec = parseSpec(spec, cwd);
      const hash = sourceHash(cwd), key = keyOf(cwd, ticket);
      if ([...jobs.values()].some((j) => keyOf(j.cwd, j.ticket) === key && ['queued', 'running'].includes(j.state) && j.hash !== hash)) {
        throw new Error('Worktree đang chạy shard trên bản nguồn khác; chờ xong rồi thử lại');
      }
      const duplicate = [...jobs.values()].find((j) => keyOf(j.cwd, j.ticket) === key && j.shard === parsed.value && j.spec === spec && ['queued', 'running'].includes(j.state));
      if (duplicate) return publicJob(duplicate);
      const id = randomUUID();
      // Ngoài worktree theo mặc định: gỡ worktree sau merge vẫn giữ được log/báo cáo QA.
      const rootKey = createHash('sha256').update(cwd).digest('hex').slice(0, 16);
      const outputDir = path.resolve(reportRoot, ticket.toLowerCase(), rootKey, `shard-${parsed.index}-of-${parsed.total}-${id}`);
      fs.mkdirSync(outputDir, { recursive: true });
      const job = { id, cwd, ticket, shard: parsed.value, spec, onReport, hash, state: 'queued', outputDir,
        distDir: buildDist(ticket, hash), log: path.join(outputDir, 'run.log'), report: path.join(outputDir, 'summary.json') };
      job.done = new Promise((resolve) => { job.resolve = resolve; });
      jobs.set(id, job); waiting.push(job);
      // Trả trước khi bắt đầu build; server giữ promise thay vì phụ thuộc lượt CLI còn sống.
      queueMicrotask(pump);
      return publicJob(job);
    },
    async waitForShards({ cwd, ticket }) {
      const root = cwd && fs.realpathSync.native(cwd);
      const relevant = () => [...jobs.values()].filter((j) => (!root || j.cwd === root) && (!ticket || j.ticket === ticket));
      for (;;) {
        const batch = relevant();
        // Chờ mọi lượt, kể cả callback của job đã bị retry thay thế.
        await Promise.all(batch.map((j) => j.done));
        // Map chỉ thêm job: đọc lại sau mỗi lần chờ để không bỏ shard đến trong callback.
        if (batch.length !== relevant().length) continue;
        const latest = new Map(batch.map((j) => [keyOf(j.cwd, j.ticket) + '\0' + j.shard + '\0' + j.spec, j]));
        const hashes = new Map();
        for (const job of latest.values()) {
          if (!hashes.has(job.cwd)) hashes.set(job.cwd, sourceHash(job.cwd));
          if (invalidate(job, hashes.get(job.cwd))) report(job);
        }
        await Promise.all(batch.map((j) => j.reporting));
        if (batch.length !== relevant().length || [...hashes].some(([dir, hash]) => sourceHash(dir) !== hash)) continue;
        // Chỉ chọn kết quả retry mới nhất khi toàn bộ job và báo cáo đã ổn định.
        return [...latest.values()].map((j) => ({ ...publicJob(j), error: j.error || '' }));
      }
    },
  };
}

const queue = createShardQueue();
export const queueShard = queue.queueShard;
export const waitForShards = queue.waitForShards;
