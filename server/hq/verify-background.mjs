// Worker do server quản lý. Chỉ nhận tên tác vụ cố định, không nhận mã lệnh từ agent.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { spawnWindowsJob, windowsJobLifecycle } from './windows.mjs';
import { verify } from './verify.mjs';

export function backgroundVerify({ cwd, ticket, kind, runId, drainGroup, write }) {
  if (!['test', 'build'].includes(kind)) throw new Error('Chọn test hoặc build');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|HOME|TEMP|TMP|TMPDIR|SystemRoot|APPDATA|LOCALAPPDATA|USERPROFILE|ComSpec|PATHEXT|LANG|CI)$/i.test(key)));
  const options = { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] };
  const args = [fileURLToPath(import.meta.url), '--worker', kind, ticket];
  const job = process.platform === 'win32' && 'Local\\Hypexus-verify-' + process.pid + '-' + runId;
  const child = job ? spawnWindowsJob(job, { file: process.execPath, args, options: {} }, options)
    : spawn(process.execPath, args, { ...options, detached: true });
  const tree = job && windowsJobLifecycle(child, job, err => write(err.message));
  let draining;
  const stop = () => {
    if (tree) tree.stop();
    else draining ||= drainGroup(child.pid);
  };
  child.stdin.on('error', () => {});
  child.stdin.end();
  child.stdout.on('data', write);
  child.stderr.on('data', write);
  child.on('error', err => write(err.message));
  child.once('exit', () => {
    if (tree) tree.drain();
    else draining ||= drainGroup(child.pid);
  });
  const done = new Promise(resolve => child.once('close', resolve)).then(async code => {
    if (tree) await tree.drain();
    else await draining;
    return code;
  });
  return { stop, done, pid: child.pid };
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === '--worker') {
  await verify(process.argv[3], { cwd: process.cwd(), ticket: process.argv[4] });
}
