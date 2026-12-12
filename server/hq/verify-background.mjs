// Worker do server quản lý. Chỉ nhận tên tác vụ cố định, không nhận mã lệnh từ agent.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { spawnWindowsJob, windowsJobLifecycle } from './windows.mjs';
import { verify } from './verify.mjs';

export function backgroundVerify({ cwd, ticket, kind, runId, drainGroup, write }) {
  if (!['test', 'build'].includes(kind)) throw new Error('Chọn test hoặc build');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|HOME|TEMP|TMP|TMPDIR|SystemRoot|APPDATA|LOCALAPPDATA|USERPROFILE|ComSpec|PATHEXT|LANG|CI)$/i.test(key)));
  const args = [fileURLToPath(import.meta.url), '--worker', kind, ticket];
  const job = process.platform === 'win32' && 'Local\\Hypexus-verify-' + process.pid + '-' + runId;
  // Worker Windows không đọc prompt. Supervisor và các tiến trình con dùng NUL cho stdin.
  const options = { cwd, env, stdio: [job ? 'ignore' : 'pipe', 'pipe', 'pipe'] };
  const child = job ? spawnWindowsJob(job, { file: process.execPath, args, options: {} }, options)
    : spawn(process.execPath, args, { ...options, detached: true });
  const started = Date.now();
  const trace = message => write(`\n[verify ${runId} pid=${child.pid ?? '?'} +${Date.now() - started}ms] ${message}\n`);
  const tree = job && windowsJobLifecycle(child, job, err => trace('drain: ' + err.message));
  let draining;
  let spawnError, stopReason;
  const stop = reason => {
    if (stopReason || child.exitCode !== null || child.signalCode !== null) return;
    stopReason = reason;
    trace('Dừng worker: ' + reason);
    if (tree) tree.stop();
    else draining ||= drainGroup(child.pid);
  };
  child.stdin?.on('error', () => {});
  child.stdin?.end();
  child.stdout.on('data', write);
  child.stderr.on('data', write);
  child.once('spawn', () => trace(job ? 'Mở supervisor ' + job : 'Mở worker'));
  child.on('error', err => { spawnError = err; trace(err.message); });
  child.once('exit', (code, signal) => {
    trace(`exit code=${code} signal=${signal}, đang drain`);
    if (tree) tree.drain();
    else draining ||= drainGroup(child.pid);
  });
  const done = new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal }))).then(async ({ code, signal }) => {
    if (tree) await tree.drain();
    else await draining;
    trace('Đã drain');
    const detail = spawnError?.message ?? signal ?? code ?? 'thiếu mã thoát';
    return { ok: code === 0 && !spawnError, detail: stopReason ? `${detail}, ${stopReason}` : detail };
  });
  return { stop, done, pid: child.pid };
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === '--worker') {
  console.log('[verify] Bắt đầu ' + process.argv[3]);
  await verify(process.argv[3], { cwd: process.cwd(), ticket: process.argv[4] });
  console.log('[verify] Đã chạy xong ' + process.argv[3]);
}
