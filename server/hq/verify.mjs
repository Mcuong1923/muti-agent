// Chạy trong sandbox của CLI đã được engine cấp quyền, giữ cùng nhóm tiến trình của lượt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import net from 'node:net';
import { prepareCommand } from './process.mjs';

async function probePort(port) {
  const socket = net.createServer();
  await new Promise((resolve, reject) => socket.once('error', reject).listen(port, '127.0.0.1', resolve));
  const selected = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return selected;
}

// Các fixture E2E dùng cổng riêng tính từ cổng chính, kể cả tunnel (+7).
export async function freePort(probe = probePort) {
  const offsets = [0, 7, 30, 31, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47];
  const fixedAttempts = 28;
  const dynamicAttempts = 4;
  // Windows có thể cấp nhiều cổng động sát cùng dải dành riêng. Ưu tiên rải cổng trong dải 20000–32000.
  const stride = 425;
  const span = fixedAttempts * stride;
  const start = randomInt(span);
  for (let attempt = 0; attempt < fixedAttempts + dynamicAttempts; attempt++) {
    try {
      const base = attempt < fixedAttempts
        ? 20000 + (start + attempt * stride) % span
        : await probe(0);
      if (base + offsets.at(-1) > 65535) continue;
      for (const offset of offsets) await probe(base + offset);
      return base;
    } catch (err) { if (!['EADDRINUSE', 'EACCES'].includes(err.code)) throw err; }
  }
  throw new Error('Chưa tìm được nhóm cổng E2E trống');
}

// mkdir giữ khóa nguyên tử giữa các server. Khi server mất đột ngột, giữ khóa để kiểm tra.
const verifyLock = () => process.env.HQ_VERIFY_LOCK_DIR || path.join(os.tmpdir(), 'hypexus-verify.lock');
export function reserveVerify(run, cwd) {
  const lock = verifyLock();
  try { fs.mkdirSync(lock, { mode: 0o700 }); }
  catch (err) {
    if (err.code === 'EEXIST') throw new Error('Khóa verify đang bận. Thử lại sau. Nếu lượt cũ bị ngắt, kiểm tra nhóm tiến trình trước khi dọn ' + lock);
    throw err;
  }
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ serverPid: process.pid, groupPid: run.child.pid, windowsJob: run.ticket.windowsJob, ticket: run.ticket.id, cwd }));
}

export function releaseVerify() {
  const lock = verifyLock();
  fs.unlinkSync(path.join(lock, 'owner.json'));
  fs.rmdirSync(lock);
}

export async function verify(kind, { cwd, ticket, shard, spec, queued } = {}) {
  // Shard đã được server nhận: CLI không khởi chạy lại và không giữ lượt QA chờ.
  if (queued) return;
  if (!['build', 'test', 'e2e'].includes(kind) || !/^T-\d+$/.test(ticket)) throw new Error('Yêu cầu xác minh không hợp lệ');
  if (shard !== undefined || spec !== undefined) {
    if (kind !== 'e2e') throw new Error('Chỉ E2E hỗ trợ shard');
    const { queueShard } = await import('./shards.mjs');
    return queueShard({ cwd, ticket, shard, spec });
  }
  const { fingerprint, buildDist, withBuild } = await import('./shards.mjs');
  const srcHash = fingerprint(cwd);
  const env = { ...process.env, OFFICE_DIST_DIR: buildDist(ticket, srcHash), E2E_OUT: 'test-results-' + ticket.toLowerCase() };
  delete env.TURBOPACK;
  const run = (cmd, args) => new Promise((resolve, reject) => {
    const command = prepareCommand(cmd, args, { cwd, env });
    const child = spawn(command.file, command.args, { cwd, env, stdio: 'inherit', ...command.options });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error('Xác minh lỗi: ' + cmd + ' (' + code + ')')));
  });
  if (kind === 'test') {
    const files = ['test', 'tests/unit'].flatMap((dir) => fs.readdirSync(path.join(cwd, dir))
      .filter((name) => name.endsWith('.test.mjs')).map((name) => path.join(dir, name)));
    await run(process.execPath, ['--test', ...files]);
  } else {
    await withBuild({ cwd, ticket, srcHash, run: () => run('npm', ['run', 'build', '--', '--webpack']) }, async () => {
      if (kind === 'e2e') {
        env.E2E_PORT = String(await freePort());
        await run('npm', ['run', 'test:e2e']);
      }
    });
  }
}
