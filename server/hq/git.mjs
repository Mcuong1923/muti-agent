// Git cho bộ điều phối (ý tưởng của Cezar: mỗi việc một git worktree riêng để các agent không sửa đè lên nhau).
//
// Mỗi dự án có một nhánh tích hợp "hq/integration" tách ra từ nhánh gốc của bạn (main…). Mỗi ticket:
//   worktree riêng (data/hq/worktrees/<dự án>/<ticket>) trên nhánh hq/<ticket>, tách từ hq/integration.
// Ticket xong + được duyệt thì tự gộp vào hq/integration (merge-tree, không checkout, không đụng thư mục bạn đang mở).
// Bạn bấm "Gộp vào nhánh gốc" khi hài lòng. Chỉ server commit (agent không cần tự commit).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const INTEGRATION = 'hq/integration';

// Mỗi repo một hàng đợi: các thao tác đổi ref / worktree chạy lần lượt (hai ticket xong cùng lúc không gộp chen nhau)
const queues = new Map();
function locked(repo, fn) {
  const key = String(repo);
  const run = (queues.get(key) || Promise.resolve()).then(fn, fn);
  queues.set(key, run.catch(() => {}));
  return run;
}
const GIT_ID = ['-c', 'user.name=Hypexus', '-c', 'user.email=hypexus@localhost'];

export function git(cwd, args, { allowFail = false, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, maxBuffer: 32 * 1024 * 1024, timeout: 120_000 }, (err, stdout, stderr) => {
      if (err && !allowFail) { err.message = `git ${args.join(' ')}: ${(stderr || err.message).trim()}`; reject(err); return; }
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: String(stdout).trim(), err: String(stderr).trim() });
    });
    if (input != null) child.stdin.end(input);
  });
}

export async function isRepo(dir) {
  if (!dir || !fs.existsSync(dir)) return false;
  const r = await git(dir, ['rev-parse', '--show-toplevel'], { allowFail: true });
  return r.code === 0;
}
export async function topLevel(dir) { return (await git(dir, ['rev-parse', '--show-toplevel'])).out; }
export async function currentBranch(dir) { return (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true })).out; }
const refExists = async (repo, ref) => (await git(repo, ['rev-parse', '--verify', '--quiet', ref], { allowFail: true })).code === 0;

/** Biến một thư mục thường thành repo git (có commit đầu tiên) — chỉ chạy khi bạn bấm nút */
export async function initRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  await git(dir, ['init', '-b', 'main']);
  await git(dir, ['add', '-A']);
  await git(dir, [...GIT_ID, 'commit', '--allow-empty', '-m', 'Khởi tạo (Hypexus)']);
}

/** Tạo nhánh tích hợp nếu chưa có */
export const ensureIntegration = (repo, base) => locked(repo, async () => {
  if (!(await refExists(repo, `refs/heads/${INTEGRATION}`))) await git(repo, ['branch', INTEGRATION, base]);
});

/** Worktree của ticket (dùng lại nếu đã có: ticket bị trả lại sau review vẫn làm tiếp trên bản cũ) */
export const ensureWorktree = (repo, dir, branch) => locked(repo, async () => {
  const reused = fs.existsSync(path.join(dir, '.git'));
  if (!reused) {
    await git(repo, ['worktree', 'prune'], { allowFail: true });
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    if (await refExists(repo, `refs/heads/${branch}`)) await git(repo, ['worktree', 'add', dir, branch]);
    else await git(repo, ['worktree', 'add', '-b', branch, dir, INTEGRATION]);
  }
  // Chỉ chia sẻ phụ thuộc cài sẵn. Cache build và dữ liệu chạy thuộc từng lượt.
  for (const name of ['node_modules', 'vendor', '.venv', 'bower_components']) {
    const source = path.join(repo, name), target = path.join(dir, name);
    if (!fs.statSync(source, { throwIfNoEntry: false })?.isDirectory()) continue;
    if (name !== 'node_modules' && (await git(repo, ['check-ignore', '-q', name + '/'], { allowFail: true })).code !== 0) continue;
    if ((await git(dir, ['ls-files', '--', name])).out) continue;
    const existing = fs.lstatSync(target, { throwIfNoEntry: false });
    if (existing && !existing.isSymbolicLink()) continue;
    if (existing && fs.realpathSync(target) !== fs.realpathSync(source)) throw new Error('Worktree liên kết sai thư mục phụ thuộc');
    if (!existing) fs.symlinkSync(source, target, 'dir');
    // Mẫu node_modules/ chỉ bỏ qua thư mục thật. Liên kết cũng cần được loại khỏi git add -A.
    if ((await git(dir, ['check-ignore', '-q', name], { allowFail: true })).code !== 0) {
      const exclude = (await git(dir, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'])).out;
      fs.mkdirSync(path.dirname(exclude), { recursive: true });
      fs.appendFileSync(exclude, '\n/' + name + '\n');
      if ((await git(dir, ['check-ignore', '-q', name], { allowFail: true })).code !== 0) {
        throw new Error('Git chưa bỏ qua liên kết phụ thuộc trong worktree');
      }
    }
  }
  return { dir, branch, reused };
});

export const removeWorktree = (repo, dir) => (dir ? locked(repo, async () => {
  await git(repo, ['worktree', 'remove', '--force', dir], { allowFail: true });
  await git(repo, ['worktree', 'prune'], { allowFail: true });
}) : Promise.resolve());

/** Thư mục git riêng của một worktree (nơi để file hq-run.json mà không lọt vào commit) */
export async function gitDirOf(dir) {
  const r = await git(dir, ['rev-parse', '--absolute-git-dir'], { allowFail: true });
  return r.code === 0 ? r.out : '';
}

/** Commit mọi thay đổi trong worktree (nếu có). Trả về true nếu có commit mới */
export async function commitAll(dir, message) {
  const st = await git(dir, ['status', '--porcelain'], { allowFail: true });
  if (!st.out) return false;
  await git(dir, ['add', '-A']);
  await git(dir, [...GIT_ID, 'commit', '--no-verify', '-m', message]);
  return true;
}

/** Nhánh ticket có commit nào chưa nằm trong nhánh đích không */
export async function aheadCount(repo, branch, into = INTEGRATION) {
  const r = await git(repo, ['rev-list', '--count', `${into}..${branch}`], { allowFail: true });
  return r.code === 0 ? Number(r.out) || 0 : 0;
}

export async function changedFiles(repo, branch, into = INTEGRATION) {
  const r = await git(repo, ['diff', '--name-only', `${into}...${branch}`], { allowFail: true });
  return r.code === 0 && r.out ? r.out.split('\n') : [];
}
export async function diffStat(repo, branch, into = INTEGRATION) {
  return (await git(repo, ['diff', '--stat', `${into}...${branch}`], { allowFail: true })).out;
}
export async function diffText(repo, branch, into = INTEGRATION, max = 200_000) {
  const r = await git(repo, ['diff', `${into}...${branch}`], { allowFail: true });
  return r.out.length > max ? `${r.out.slice(0, max)}\n… (cắt bớt)` : r.out;
}

/** Đang checkout nhánh này ở worktree nào không (để biết có được cập nhật ref trực tiếp không) */
async function checkedOutAt(repo, branch) {
  const r = await git(repo, ['worktree', 'list', '--porcelain'], { allowFail: true });
  let cur = null;
  for (const line of r.out.split('\n')) {
    if (line.startsWith('worktree ')) cur = line.slice(9);
    if (line === `branch refs/heads/${branch}` && cur) return cur;
  }
  return '';
}

/**
 * Gộp `branch` vào `into` không cần checkout (git merge-tree --write-tree, cần git ≥ 2.38).
 * Nếu `into` đang được checkout ở thư mục của bạn: chỉ gộp khi thư mục đó sạch (git merge thường), không thì báo lỗi.
 * Trả về { ok, conflicts: [file…], message }
 */
export const mergeInto = (repo, branch, into, message) => locked(repo, () => mergeNow(repo, branch, into, message));
async function mergeNow(repo, branch, into, message, retry = 0) {
  if ((await aheadCount(repo, branch, into)) === 0) return { ok: true, nothing: true };
  const at = await checkedOutAt(repo, into);
  if (at) {
    const dirty = (await git(at, ['status', '--porcelain', '--untracked-files=no'], { allowFail: true })).out;
    if (dirty) return { ok: false, conflicts: [], message: `Nhánh ${into} đang mở ở ${at} và có thay đổi chưa commit — commit hoặc stash trước rồi gộp lại.` };
    const r = await git(at, [...GIT_ID, 'merge', '--no-ff', '--no-edit', '-m', message, branch], { allowFail: true });
    if (r.code !== 0) {
      await git(at, ['merge', '--abort'], { allowFail: true });
      return { ok: false, conflicts: parseConflicts(r.out + '\n' + r.err), message: 'Xung đột khi gộp' };
    }
    return { ok: true };
  }
  const base = (await git(repo, ['rev-parse', into])).out;
  const head = (await git(repo, ['rev-parse', branch])).out;
  const mt = await git(repo, ['merge-tree', '--write-tree', '--name-only', base, head], { allowFail: true });
  if (mt.code !== 0) {
    const lines = mt.out.split('\n');
    const files = [];
    for (const l of lines.slice(1)) { if (!l.trim()) break; files.push(l.trim()); }
    return { ok: false, conflicts: files, message: 'Xung đột khi gộp' };
  }
  const tree = mt.out.split('\n')[0].trim();
  const commit = (await git(repo, [...GIT_ID, 'commit-tree', tree, '-p', base, '-p', head, '-m', message])).out;
  const up = await git(repo, ['update-ref', `refs/heads/${into}`, commit, base], { allowFail: true });
  if (up.code !== 0) {   // nhánh đích vừa đổi (người khác gộp trước): gộp lại trên bản mới
    if (retry < 3) return mergeNow(repo, branch, into, message, retry + 1);
    return { ok: false, conflicts: [], message: up.err };
  }
  return { ok: true, commit };
}

function parseConflicts(text) {
  const out = [];
  for (const m of text.matchAll(/CONFLICT \([^)]*\): .*? in (.+)$/gm)) out.push(m[1].trim());
  return out;
}
