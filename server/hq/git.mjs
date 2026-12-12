// Git cho bộ điều phối (ý tưởng của Cezar: mỗi việc một git worktree riêng để các agent không sửa đè lên nhau).
//
// Mỗi dự án có một nhánh tích hợp "hq/integration" tách ra từ nhánh gốc của bạn (main…). Mỗi ticket:
//   worktree riêng (data/hq/worktrees/<dự án>/<ticket>) trên nhánh hq/<ticket>, tách từ hq/integration.
// Ticket xong + được duyệt thì tự gộp vào hq/integration (merge-tree, không checkout, không đụng thư mục bạn đang mở).
// Bạn bấm "Gộp vào nhánh gốc" khi hài lòng. Chỉ server commit (agent không cần tự commit).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CommitGuardError, commitGit, commitStatusRecords, guardCommitMessage, guardCommitStatus, guardStagedCommit, safeTemporaryFile } from './accounts-guard.mjs';

export const INTEGRATION = 'hq/integration';
const sharedDependencies = ['node_modules', 'vendor', '.venv', 'bower_components'];

export function dependencyLinkType(platform = process.platform) {
  return platform === 'win32' ? 'junction' : 'dir';
}

function stripGitEol(value) {
  return String(value ?? '').replace(/(?:\r?\n)+$/, '').replace(/\r$/, '');
}

// Khớp ánh xạ 1-to-1 ($UpCase) của NTFS: giữ nguyên danh tính Unicode (không NFKC, không mở rộng ß -> SS).
function winCaseFold(value) {
  let out = '';
  for (const ch of value) {
    const up = ch.toUpperCase();
    out += up.length === 1 ? up : ch;
  }
  return out;
}

export function normalizeGitPath(value, platform = process.platform) {
  const raw = String(value ?? '');
  if (!raw) return '';
  if (platform === 'win32') {
    const cleaned = raw
      .replace(/^\\\\\?\\UNC\\/i, '\\\\')
      .replace(/^\\\\\?\\(?=[A-Za-z]:[\\/])/, '');
    if (/^(?:[A-Za-z]:[\\/]|\\\\|\/\/)/.test(cleaned)) return path.win32.resolve(cleaned);
    return path.win32.normalize(cleaned);
  }
  return path.posix.isAbsolute(raw) ? path.posix.resolve(raw) : path.posix.normalize(raw);
}

// realpathSync trên Windows có thể giữ tên 8.3, kể cả khi đi qua junction.
export function existingRealPath(value, platform = process.platform, fsImpl = fs) {
  return platform === 'win32' ? fsImpl.realpathSync.native(value) : fsImpl.realpathSync(value);
}

export function sameGitPath(a, b, platform = process.platform) {
  const x = normalizeGitPath(a, platform);
  const y = normalizeGitPath(b, platform);
  if (!x || !y) return false;
  return platform === 'win32' ? winCaseFold(x) === winCaseFold(y) : x === y;
}

function pathKey(repo, platform = process.platform) {
  const normalized = normalizeGitPath(repo, platform) || String(repo);
  return platform === 'win32' ? winCaseFold(normalized) : normalized;
}

// Mỗi repo một hàng đợi: các thao tác đổi ref / worktree chạy lần lượt (hai ticket xong cùng lúc không gộp chen nhau)
const queues = new Map();
function locked(repo, fn, platform = process.platform) {
  const key = pathKey(repo, platform);
  const run = (queues.get(key) || Promise.resolve()).then(fn, fn);
  queues.set(key, run.catch(() => {}));
  return run;
}
const GIT_ID = ['-c', 'user.name=Hypexus', '-c', 'user.email=hypexus@localhost'];

export function git(cwd, args, { allowFail = false, input, encoding = 'utf8', env } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, encoding, env, maxBuffer: 32 * 1024 * 1024, timeout: 120_000, windowsHide: true }, (err, stdout, stderr) => {
      if (err && !allowFail) { err.message = `git ${args.join(' ')}: ${String(stderr || err.message).trim()}`; reject(err); return; }
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: encoding === 'buffer' ? stdout : stripGitEol(stdout), err: stripGitEol(stderr) });
    });
    if (input != null) child.stdin.end(input);
  });
}

export async function isRepo(dir) {
  if (!dir || !fs.existsSync(dir)) return false;
  const r = await git(dir, ['rev-parse', '--show-toplevel'], { allowFail: true });
  return r.code === 0;
}
export async function topLevel(dir, { platform = process.platform, runGit = git } = {}) {
  return normalizeGitPath(stripGitEol((await runGit(dir, ['rev-parse', '--show-toplevel'])).out), platform);
}
export async function currentBranch(dir) { return (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true })).out; }
const refExists = async (repo, ref, runGit = git) => (await runGit(repo, ['rev-parse', '--verify', '--quiet', ref], { allowFail: true })).code === 0;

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
export const ensureWorktree = (repo, dir, branch, { platform = process.platform, runGit = git, fs: fsImpl = fs } = {}) => {
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  return locked(repo, async () => {
    const reused = fsImpl.existsSync(pathMod.join(dir, '.git'));
    if (!reused) {
      await runGit(repo, ['worktree', 'prune'], { allowFail: true });
      fsImpl.mkdirSync(pathMod.dirname(dir), { recursive: true });
      if (await refExists(repo, `refs/heads/${branch}`, runGit)) await runGit(repo, ['worktree', 'add', dir, branch]);
      else await runGit(repo, ['worktree', 'add', '-b', branch, dir, INTEGRATION]);
    }
    const worktreeRoot = await topLevel(dir, { platform, runGit });
    const sameDirectory = (a, b) => sameGitPath(
      existingRealPath(a, platform, fsImpl), existingRealPath(b, platform, fsImpl), platform,
    );
    if (!sameDirectory(worktreeRoot, dir)) {
      throw new Error(`Thư mục worktree không khớp gốc git: ${worktreeRoot}`);
    }
    // Chỉ chia sẻ phụ thuộc cài sẵn. Cache build và dữ liệu chạy thuộc từng lượt.
    const linkType = dependencyLinkType(platform);
    for (const name of sharedDependencies) {
      const source = pathMod.join(repo, name), target = pathMod.join(dir, name);
      if (!fsImpl.statSync(source, { throwIfNoEntry: false })?.isDirectory()) continue;
      if (name !== 'node_modules' && (await runGit(repo, ['check-ignore', '-q', name + '/'], { allowFail: true })).code !== 0) continue;
      if ((await runGit(dir, ['ls-files', '--', name])).out) continue;
      const existing = fsImpl.lstatSync(target, { throwIfNoEntry: false });
      if (existing && !existing.isSymbolicLink()) continue;
      if (existing && !sameDirectory(target, source)) {
        throw new Error('Worktree liên kết sai thư mục phụ thuộc');
      }
      if (!existing) {
        const linkTarget = platform === 'win32'
          ? (pathMod.isAbsolute(source) ? normalizeGitPath(source, platform) : (platform === process.platform ? path.resolve(source) : normalizeGitPath(source, platform)))
          : source;
        fsImpl.symlinkSync(linkTarget, target, linkType);
      }
      // Mẫu node_modules/ chỉ bỏ qua thư mục thật. Liên kết cũng cần được loại khỏi git add -A.
      if ((await runGit(dir, ['check-ignore', '-q', name], { allowFail: true })).code !== 0) {
        const exclude = normalizeGitPath(
          stripGitEol((await runGit(dir, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'])).out),
          platform,
        );
        fsImpl.mkdirSync(pathMod.dirname(exclude), { recursive: true });
        fsImpl.appendFileSync(exclude, '\n/' + name + '\n');
        if ((await runGit(dir, ['check-ignore', '-q', name], { allowFail: true })).code !== 0) {
          throw new Error('Git chưa bỏ qua liên kết phụ thuộc trong worktree');
        }
      }
    }
    return { dir, branch, reused };
  }, platform);
};

async function linkedWorktrees(repo, runGit) {
  const list = await runGit(repo, ['worktree', 'list', '--porcelain', '-z']);
  // Bản ghi đầu tiên là kho chính.
  return list.out.split('\0\0').slice(1).filter(Boolean).map(record => record.split('\0'));
}

async function removeWindowsWorktree(repo, target, runGit) {
  if (!fs.lstatSync(target, { throwIfNoEntry: false })) return;
  // Git có thể đăng ký tên dài trong khi thư mục tạm của runner dùng tên 8.3.
  const real = existingRealPath(target, 'win32');
  const entry = (await linkedWorktrees(repo, runGit)).find(([field]) =>
    field.startsWith('worktree ') && [target, real].some(p => sameGitPath(field.slice(9), p, 'win32')));
  if (!entry || entry.some(field => /^(locked|prunable)( |$)/.test(field))) {
    throw new Error(`Worktree chưa đăng ký hợp lệ hoặc đang bị khóa: ${target}`);
  }
  const registered = entry[0].slice(9);
  const before = fs.lstatSync(registered, { bigint: true });
  if (!before.isDirectory() || !fs.lstatSync(path.join(registered, '.git'), { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Worktree thiếu tệp .git: ${registered}`);
  }
  // Gỡ chính junction trước khi Git duyệt cây thư mục trên Windows.
  for (const name of sharedDependencies) {
    const link = path.join(registered, name);
    if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) await fs.promises.unlink(link);
  }
  const removed = await runGit(repo, ['worktree', 'remove', '--force', '--', registered], { allowFail: true });
  // Git có thể đã gỡ đăng ký trong khi Windows còn giữ tệp. Giữ lỗi nếu Git vẫn quản lý cây này.
  if (removed.code && (await linkedWorktrees(repo, runGit)).some(([field]) => field === entry[0])) {
    throw new Error(`Không gỡ được worktree ${registered}: ${removed.err}`);
  }
  const rest = fs.lstatSync(registered, { bigint: true, throwIfNoEntry: false });
  if (rest) {
    if (rest.dev !== before.dev || rest.ino !== before.ino) throw new Error(`Thư mục worktree đã bị thay thế: ${registered}`);
    await fs.promises.rm(registered, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

export const removeWorktree = (repo, dir, { platform = process.platform, runGit = git } = {}) => (dir ? locked(repo, async () => {
  if (platform === 'win32') {
    await removeWindowsWorktree(repo, path.resolve(repo, dir), runGit);
    await runGit(repo, ['worktree', 'prune']);
  } else {
    await runGit(repo, ['worktree', 'remove', '--force', dir], { allowFail: true });
    await runGit(repo, ['worktree', 'prune'], { allowFail: true });
  }
}, platform) : Promise.resolve());

/** Thư mục git riêng của một worktree (nơi để file hq-run.json mà không lọt vào commit) */
export async function gitDirOf(dir, { platform = process.platform, runGit = git } = {}) {
  const r = await runGit(dir, ['rev-parse', '--absolute-git-dir'], { allowFail: true });
  return r.code === 0 ? normalizeGitPath(stripGitEol(r.out), platform) : '';
}

const temporaryRoot = /^(?:TemporaryDirectory\.[A-Za-z0-9]+|office-[A-Za-z]+-[^/]{6}|pins-[^/]{6}|accounts-engine-[^/]+|\.tmp-.+)$/u;

async function safeTemporaryTree(root, relative) {
  const full = path.join(root, relative);
  const stat = await fs.promises.lstat(full);
  if (stat.isSymbolicLink()) return false;
  if (stat.isDirectory()) {
    if (!safeTemporaryFile(relative, Buffer.alloc(0))) return false;
    for (const name of await fs.promises.readdir(full)) {
      if (!await safeTemporaryTree(root, relative + '/' + name)) return false;
    }
    return true;
  }
  return stat.isFile() && safeTemporaryFile(relative, await fs.promises.readFile(full));
}

async function cleanTemporaryRoots(dir, status, run) {
  commitStatusRecords(status); // Không xóa gì nếu status không thể giải mã an toàn.
  const names = await fs.promises.readdir(dir).catch(error => {
    // Các bộ giả lập Git có thể dùng đường dẫn fixture không tồn tại.
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const candidates = names.filter(name => temporaryRoot.test(name));
  const removed = [];
  for (const name of candidates) {
    // Một tệp đã stage hoặc nằm trong HEAD cũng làm toàn bộ thư mục được giữ lại.
    const indexed = await run(['ls-files', '-z', '--', name], { encoding: 'buffer' });
    const committed = await run(['ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', name], { encoding: 'buffer' });
    if (!Buffer.isBuffer(indexed) || !Buffer.isBuffer(committed)) throw new CommitGuardError('Không thể xác minh an toàn các thay đổi trước commit tự động.');
    if (indexed.length || committed.length) continue;
    if (!await safeTemporaryTree(dir, name)) continue;
    await fs.promises.rm(path.join(dir, name), { recursive: true, force: true });
    removed.push(name);
  }
  if (removed.length) console.info('Đã dọn tệp tạm trước commit:', removed.join(', '));
  return removed.length > 0;
}

/** Commit mọi thay đổi hợp lệ trong worktree. Trả về true nếu có commit mới. */
export function commitAll(dir, message, { scope, runGit = git } = {}) {
  return locked(dir, async () => {
    const run = (args, options) => commitGit(runGit, dir, args, options);
    const statusArgs = [
      'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=none',
    ];
    let status = await run(statusArgs, { encoding: 'buffer' });
    guardCommitMessage(message);
    try {
      if (await cleanTemporaryRoots(dir, status, run)) status = await run(statusArgs, { encoding: 'buffer' });
    } catch (error) {
      if (error instanceof CommitGuardError) throw error;
      throw new CommitGuardError('Không thể xác minh an toàn các thay đổi trước commit tự động.');
    }
    if (!guardCommitStatus(status, scope)) return false;

    let tmp;
    try {
      await run(['add', '-A']);
      const tree = await run(['write-tree']);
      if (typeof tree !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tree)) {
        throw new CommitGuardError('Không thể xác minh snapshot của commit tự động.');
      }
      // Dùng cùng một snapshot để quét và commit, kể cả nếu index gốc đổi sau khi quét.
      tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hq-commit-'));
      const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, 'index') };
      const snapshotGit = (cwd, args, options) => runGit(cwd, args, { ...options, env });
      await run(['read-tree', tree], { env });
      if (!await guardStagedCommit(dir, { scope, runGit: snapshotGit })) return false;
      await run([...GIT_ID, 'commit', '--no-verify', '-m', message], { env });
      return true;
    } catch (error) {
      if (error instanceof CommitGuardError) throw error;
      throw new CommitGuardError('Không thể xác minh snapshot của commit tự động.');
    } finally {
      // Index tạm không ảnh hưởng kết quả của commit nếu dọn dẹp thất bại.
      if (tmp) await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  });
}

/** Nhánh ticket có commit nào chưa nằm trong nhánh đích không */
export async function aheadCount(repo, branch, into = INTEGRATION) {
  const r = await git(repo, ['rev-list', '--count', `${into}..${branch}`], { allowFail: true });
  return r.code === 0 ? Number(r.out) || 0 : 0;
}

export async function changedFiles(repo, branch, into = INTEGRATION) {
  const r = await git(repo, ['diff', '--name-only', `${into}...${branch}`], { allowFail: true });
  return r.code === 0 && r.out ? r.out.split(/\r?\n/) : [];
}
export async function diffStat(repo, branch, into = INTEGRATION) {
  return (await git(repo, ['diff', '--stat', `${into}...${branch}`], { allowFail: true })).out;
}
export async function diffText(repo, branch, into = INTEGRATION, max = 200_000) {
  const r = await git(repo, ['diff', `${into}...${branch}`], { allowFail: true });
  return r.out.length > max ? `${r.out.slice(0, max)}\n… (cắt bớt)` : r.out;
}

/** Đang checkout nhánh này ở worktree nào không (để biết có được cập nhật ref trực tiếp không) */
export async function checkedOutAt(repo, branch, { platform = process.platform, runGit = git } = {}) {
  const r = await runGit(repo, ['worktree', 'list', '--porcelain'], { allowFail: true });
  let cur = null;
  for (const line of stripGitEol(r.out).split(/\r?\n/)) {
    if (line.startsWith('worktree ')) cur = line.slice(9);
    if (line === `branch refs/heads/${branch}` && cur) return normalizeGitPath(cur, platform);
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
    const lines = mt.out.split(/\r?\n/);
    const files = [];
    for (const l of lines.slice(1)) { if (!l.trim()) break; files.push(l.trim()); }
    return { ok: false, conflicts: files, message: 'Xung đột khi gộp' };
  }
  const tree = mt.out.split(/\r?\n/)[0].trim();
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
