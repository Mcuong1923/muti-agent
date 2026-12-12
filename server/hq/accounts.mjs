// Kho profile HQ. Một tiến trình server ghi metadata như các kho khác trong HQ.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ACCOUNT_KINDS, checkLogin, codexProfileConfig, profileEnv, startProfileLogin } from './accounts-login.mjs';

const idPattern = /^[a-z0-9][a-z0-9-]{0,63}$/;
const codexOfficeId = /^[a-f0-9]{10}x*$/;
const statusTTL = 5_000;
const signedOut = { loggedIn: false, email: '' };
const concurrencyOK = n => Number.isInteger(n) && n >= 1 && n <= 8;

function privateDir(dir) {
  fs.mkdirSync(dir, { mode: 0o700, recursive: true });
  const info = fs.lstatSync(dir);
  if (!info.isDirectory()) throw new Error('Thư mục profile không hợp lệ');
  if (process.platform !== 'win32' && (info.mode & 0o777) !== 0o700) fs.chmodSync(dir, 0o700);
}

function directoryExists(dir) {
  return fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === true;
}

const realDir = dir => { try { return fs.realpathSync(dir); } catch { return dir; } };

/**
 * dir trỏ đến data/hq. login(kind) tạo profile; login(kind, id) thử lại hoặc gắn ID Office.
 * login trả ngay record pending. list xác nhận phiên qua CLI. env là toàn bộ env của
 * tiến trình con, dùng trực tiếp để tránh đưa lại các biến xác thực của tiến trình cha.
 */
export function createAccounts({ dir, resolveBin, now = Date.now }) {
  if (typeof resolveBin !== 'function') throw new TypeError('Thiếu bộ tìm CLI');
  const hqDir = path.resolve(dir);
  const root = path.join(hqDir, 'accounts');
  const file = path.join(root, 'accounts.json');
  const profiles = new Map();
  const statusCache = new Map();
  const probes = new Map();
  privateDir(root);

  const stored = fs.lstatSync(file, { throwIfNoEntry: false });
  let interrupted = false;
  if (stored) {
    if (!stored.isFile() || stored.nlink !== 1) throw new Error('Tệp profile HQ không hợp lệ');
    if (process.platform !== 'win32' && (stored.mode & 0o777) !== 0o600) fs.chmodSync(file, 0o600);
    let data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error('Không đọc được kho profile HQ'); }
    if (data?.version !== 1 || !Array.isArray(data.profiles)) throw new Error('Kho profile HQ không hợp lệ');
    for (const row of data.profiles) {
      const { id, kind, enabled, maxConcurrent, loginState, officeId } = row ?? {};
      if (typeof id !== 'string' || !idPattern.test(id) || profiles.has(id) || !ACCOUNT_KINDS.includes(kind)
        || typeof enabled !== 'boolean' || !concurrencyOK(maxConcurrent) || !['idle', 'pending', 'failed'].includes(loginState)
        || (officeId !== undefined && (typeof officeId !== 'string' || !idPattern.test(officeId) || kind === 'agy'))) {
        throw new Error('Bản ghi profile HQ không hợp lệ');
      }
      interrupted ||= loginState === 'pending';
      profiles.set(id, { id, kind, enabled, maxConcurrent, loginState: loginState === 'pending' ? 'failed' : loginState,
        ...(officeId && { officeId }) });
    }
  }

  function save(rows) {
    if (!directoryExists(root)) throw new Error('Thư mục profile không hợp lệ');
    const tmp = `${file}.${randomUUID()}.tmp`;
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try {
      try { fs.writeFileSync(fd, JSON.stringify({ version: 1, profiles: [...rows.values()] })); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  if (interrupted) save(profiles);

  function put(profile) {
    const next = new Map(profiles).set(profile.id, profile);
    save(next);
    profiles.set(profile.id, profile);
  }

  function officeDir(kind, officeId) {
    const home = os.homedir();
    const expand = value => path.resolve(value.replace(/^~(?=$|[\\/])/, home));
    if (kind === 'codex' && codexOfficeId.test(officeId)) {
      // Đây là thư mục theo tài khoản của Office, độc lập với CODEX_HOME của IDE.
      const parent = path.resolve(hqDir, '..', 'codex');
      const candidate = path.join(parent, officeId);
      const seat = realDir(expand(process.env.CODEX_HOME || path.join(home, '.codex')));
      if (directoryExists(parent) && directoryExists(candidate) &&
        realDir(candidate) !== seat &&
        !fs.lstatSync(path.join(candidate, 'config.toml'), { throwIfNoEntry: false })) return candidate;
    }
    if (kind === 'claude') {
      const defaults = [path.join(home, '.claude'), expand(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'))].map(realDir);
      const configured = (process.env.OFFICE_CLAUDE_DIRS || '').split(path.delimiter).filter(Boolean).map(expand);
      // Office nhận diện các cấu hình bổ sung bằng slug thư mục (không dùng mã OAuth).
      const name = folder => path.basename(folder).replace(/^\.claude-?/, '');
      const candidates = [...new Set([...configured, path.join(home, `.claude-${officeId}`)])].filter(candidate =>
        name(candidate) === officeId && directoryExists(candidate) && !defaults.includes(realDir(candidate)));
      if (candidates.length === 1) return candidates[0];
    }
    return '';
  }

  function accountDir(profile) {
    return profile.officeId ? officeDir(profile.kind, profile.officeId) : path.join(root, profile.id);
  }

  function target(profile) {
    const folder = accountDir(profile);
    if (!folder || !directoryExists(root) || !directoryExists(folder)) throw new Error('Thư mục profile không khả dụng');
    return { ...profile, dir: folder };
  }

  function view(profile, status = signedOut) {
    return { ...profile, dir: accountDir(profile), email: status.email, loggedIn: status.loggedIn };
  }

  async function currentStatus(profile) {
    if (profile.loginState === 'pending') return signedOut;
    const cached = statusCache.get(profile.id);
    const at = now();
    if (cached && at >= cached.at && at - cached.at < statusTTL) return cached.status;
    if (probes.has(profile.id)) return probes.get(profile.id);
    const probe = Promise.resolve().then(async () => {
      try { return await checkLogin(target(profile), await resolveBin(profile.kind)); } catch { return signedOut; }
    }).then(status => {
      if (profiles.get(profile.id).loginState !== 'pending') statusCache.set(profile.id, { at: now(), status });
      probes.delete(profile.id);
      return status;
    });
    probes.set(profile.id, probe);
    return probe;
  }

  async function list() {
    return Promise.all([...profiles.values()].map(async profile => {
      const status = await currentStatus(profile);
      const latest = profiles.get(profile.id);
      return view(latest, latest.loginState === 'pending' ? signedOut : statusCache.get(profile.id)?.status ?? status);
    }));
  }

  async function finishLogin(profile) {
    let status = signedOut;
    try {
      await probes.get(profile.id); // xong probe cũ trước khi CLI có thể ghi credential
      status = await startProfileLogin(target(profile), await resolveBin(profile.kind));
    } catch { /* CLI không khả dụng, chỉ lưu trạng thái chung. */ }
    const latest = profiles.get(profile.id); // giữ cập nhật enabled/maxConcurrent trong lúc chờ OAuth
    try {
      put({ ...latest, loginState: status.loggedIn ? 'idle' : 'failed' });
    } catch {
      profiles.set(profile.id, { ...latest, loginState: 'failed' });
      status = signedOut;
    }
    statusCache.set(profile.id, { at: now(), status });
  }

  function login(kind, id) {
    if (!ACCOUNT_KINDS.includes(kind)) throw new Error('Loại CLI không hợp lệ');
    if (id !== undefined && (typeof id !== 'string' || !idPattern.test(id))) throw new Error('Mã profile không hợp lệ');
    let profile = profiles.get(id);
    if (profile && profile.kind !== kind) throw new Error('Profile thuộc CLI khác');
    profile ??= [...profiles.values()].find(p => p.kind === kind && p.officeId && p.officeId === id);
    if (profile?.loginState === 'pending') return view(profile);
    if (kind === 'codex' && (id === undefined || (profile && !profile.officeId)) &&
      [...profiles.values()].some(p => p.kind === kind && !p.officeId && p.loginState === 'pending')) {
      throw new Error('Đang có một phiên đăng nhập Codex');
    }
    if (!profile) {
      if (id !== undefined && !officeDir(kind, id)) throw new Error('Không tìm thấy profile');
      profile = { id: `${kind}-${randomUUID()}`, kind, enabled: true, maxConcurrent: 1, ...(id && { officeId: id }) };
      if (!profile.officeId) {
        if (!directoryExists(root)) throw new Error('Thư mục profile không hợp lệ');
        const folder = accountDir(profile);
        privateDir(folder);
        if (kind === 'codex') fs.writeFileSync(path.join(folder, 'config.toml'), codexProfileConfig, { mode: 0o600, flag: 'wx' });
      }
    }
    profile = { ...profile, loginState: 'pending' };
    put(profile);
    statusCache.delete(profile.id);
    void finishLogin(profile);
    return view(profile);
  }

  async function update(id, changes) {
    const profile = profiles.get(id);
    if (!profile) throw new Error('Không tìm thấy profile');
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Error('Cập nhật profile không hợp lệ');
    const { enabled = profile.enabled, maxConcurrent = profile.maxConcurrent } = changes;
    if (typeof enabled !== 'boolean' || !concurrencyOK(maxConcurrent)) throw new Error('Giới hạn profile phải là số nguyên từ 1 đến 8');
    const updated = { ...profile, enabled, maxConcurrent };
    put(updated);
    const status = await currentStatus(updated);
    const latest = profiles.get(id);
    return view(latest, latest.loginState === 'pending' ? signedOut : statusCache.get(id)?.status ?? status);
  }

  function env(id) {
    const profile = profiles.get(id);
    if (!profile) throw new Error('Không tìm thấy profile');
    return profileEnv(profile.kind, target(profile).dir);
  }

  return { list, login, update, env };
}
