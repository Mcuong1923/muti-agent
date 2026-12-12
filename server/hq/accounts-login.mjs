import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { codexIdentity } from '../codex-accounts.mjs';
import { prepareCommand } from './process.mjs';

export const ACCOUNT_KINDS = ['codex', 'claude', 'agy'];
const CODEX_FILE_STORE = 'cli_auth_credentials_store="file"';
const AGY_TOKEN = ['.gemini', 'antigravity-cli', 'antigravity-oauth-token'];
const CLAUDE_TOKEN = ['.credentials.json'];
const CODEX_TOKEN = ['auth.json'];
const STATUS_TIMEOUT = 5_000;
const LOGIN_TIMEOUT = 10 * 60_000;
const RUNTIME_ENV = new Set([
  'PATH', 'HOME', 'USERPROFILE', 'USER', 'USERNAME', 'LOGNAME', 'LANG', 'LC_ALL', 'TERM',
  'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR',
  'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS',
]);

// Môi trường hoàn chỉnh cho tiến trình con. Bên gọi chỉ thêm biến cần thiết cho lượt chạy.
export function profileEnv(kind, dir) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => RUNTIME_ENV.has(key.toUpperCase())));
  if (kind === 'codex') return { ...env, CODEX_HOME: dir };
  if (kind === 'claude') return { ...env, CLAUDE_CONFIG_DIR: dir, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  // HOME phân tách dữ liệu CLI. Cờ lưu token dạng tệp xử lý riêng kho khóa dùng chung.
  // https://github.com/google-antigravity/antigravity-cli/issues/2030
  for (const key of Object.keys(env)) {
    if (['HOME', 'USERPROFILE', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'].includes(key.toUpperCase())) delete env[key];
  }
  return {
    ...env, HOME: dir, USERPROFILE: dir,
    APPDATA: path.join(dir, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(dir, 'AppData', 'Local'),
    XDG_CONFIG_HOME: path.join(dir, '.config'), XDG_DATA_HOME: path.join(dir, '.local', 'share'),
    XDG_STATE_HOME: path.join(dir, '.local', 'state'), XDG_CACHE_HOME: path.join(dir, '.cache'),
    DBUS_SESSION_BUS_ADDRESS: 'disabled:', AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
  };
}

function command(profile, bin, args) {
  const env = profileEnv(profile.kind, profile.dir);
  const cli = prepareCommand(bin, args, { env, cwd: profile.dir });
  const options = { ...cli.options, cwd: profile.dir, env, windowsHide: true };
  // umask cho cả tệp do CLI tạo trong lúc OAuth. Chuỗi lệnh cố định, argv đi qua "$@".
  if (process.platform !== 'win32') {
    return { file: '/bin/sh', args: ['-c', 'umask 077; exec "$@"', 'hq-account', cli.file, ...cli.args], options };
  }
  return { ...cli, options };
}

function probe(profile, bin, args) {
  const { file, args: argv, options } = command(profile, bin, args);
  return new Promise(resolve => {
    execFile(file, argv, { ...options, timeout: STATUS_TIMEOUT, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 },
      (error, out, stderr) => resolve({ code: error ? error.code : 0, out, stderr }));
  });
}

function browserLogin(profile, bin, args) {
  const { file, args: argv, options } = command(profile, bin, args);
  return new Promise(resolve => {
    const child = spawn(file, argv, { ...options, stdio: 'ignore' });
    const timer = setTimeout(() => child.kill('SIGKILL'), LOGIN_TIMEOUT);
    timer.unref();
    child.once('error', () => { clearTimeout(timer); resolve(false); });
    child.once('close', code => { clearTimeout(timer); resolve(code === 0); });
  });
}

const json = text => { try { return JSON.parse(text); } catch { return null; } };
const email = value => typeof value === 'string' && value.length <= 254 && /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(value) ? value : '';
const signedOut = { loggedIn: false, email: '' };

function profileFile(profile, parts) {
  let file = profile.dir;
  for (const part of parts.slice(0, -1)) {
    file = path.join(file, part);
    const info = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!info) return {};
    if (!info.isDirectory()) return null;
  }
  file = path.join(file, parts.at(-1));
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  return !info || (info.isFile() && info.nlink === 1) ? { file, info } : null;
}

// Chỉ mở tệp thuộc profile đã chọn. Office giữ nguyên quyền tệp đang dùng.
function credential(profile, parts, read = false) {
  try {
    const { file, info } = profileFile(profile, parts) ?? {};
    if (!info?.size || info.size > 1024 * 1024) return null;
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const st = fs.fstatSync(fd);
      if (st.ino !== info.ino || st.dev !== info.dev) return null;
      if (process.platform !== 'win32' && (st.mode & 0o777) !== 0o600) {
        if (profile.officeId) return null;
        fs.fchmodSync(fd, 0o600);
      }
      return read ? json(fs.readFileSync(fd, 'utf8')) : true;
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}

function claudeStatus(profile, result) {
  const status = json(result.out);
  if (typeof status?.configDirectory !== 'string' || path.resolve(status.configDirectory) !== profile.dir) return null;
  if (result.code === 1 && status.loggedIn === false) return signedOut;
  if (result.code !== 0 || status.loggedIn !== true || status.authMethod !== 'claude.ai') return null;
  // macOS có thể dùng Keychain gắn với CLAUDE_CONFIG_DIR. Chỉ hỏi Claude Code, không gọi security.
  const hasFile = credential(profile, CLAUDE_TOKEN);
  const slot = profileFile(profile, CLAUDE_TOKEN);
  if (!hasFile && (process.platform !== 'darwin' || !slot || slot.info)) return null;
  return { loggedIn: true, email: email(status.email) };
}

const codexArgs = ['-c', CODEX_FILE_STORE, 'login'];
const claudeArgs = ['auth', 'status'];
const agyArgs = ['login', '--status'];

export async function checkLogin(profile, bin) {
  if (!bin) return signedOut;
  if (profile.kind === 'codex') {
    const identity = codexIdentity(credential(profile, CODEX_TOKEN, true));
    if (!identity) return signedOut;
    const status = await probe(profile, bin, [...codexArgs, 'status']);
    return status.code === 0 && /^Logged in using ChatGPT\b/im.test(`${status.stderr}\n${status.out}`)
      ? { loggedIn: true, email: email(identity.email) } : signedOut;
  }
  if (profile.kind === 'claude') {
    if (!profileFile(profile, CLAUDE_TOKEN) || !profileFile(profile, ['.claude.json'])) return signedOut;
    return claudeStatus(profile, await probe(profile, bin, claudeArgs)) ?? signedOut;
  }
  if (!credential(profile, AGY_TOKEN)) return signedOut;
  const status = await probe(profile, bin, agyArgs);
  return status.code === 0 ? { loggedIn: true, email: '' } : signedOut;
}

export async function startProfileLogin(profile, bin) {
  if (!bin) return signedOut;
  // Chỉ gắn profile Office đang đăng nhập. Không chạy lệnh có thể đổi tài khoản trên profile đó.
  if (profile.officeId) return checkLogin(profile, bin);
  let args = codexArgs;
  if (profile.kind === 'codex' && (!profileFile(profile, CODEX_TOKEN) || !profileFile(profile, ['config.toml']))) return signedOut;
  if (profile.kind === 'claude') {
    // Claude Code từ 2.1.268 mới cho biết configDirectory trong auth status.
    if (!profileFile(profile, CLAUDE_TOKEN) || !profileFile(profile, ['.claude.json'])) return signedOut;
    if (!claudeStatus(profile, await probe(profile, bin, claudeArgs))) return signedOut;
    args = ['auth', 'login', '--claudeai'];
  }
  if (profile.kind === 'agy') {
    if (!profileFile(profile, AGY_TOKEN)) return signedOut;
    const version = await probe(profile, bin, ['--version']);
    const match = /\b(\d+)\.(\d+)\.(\d+)\b/.exec(`${version.out}\n${version.stderr}`);
    // v1.5.28 bổ sung agy login và login --status. Chuỗi prerelease vẫn cần qua probe bên dưới.
    if (version.code !== 0 || !match || +match[1] * 1e6 + +match[2] * 1e3 + +match[3] < 1005028) return signedOut;
    const status = await probe(profile, bin, agyArgs);
    if (status.code !== 1 && !(status.code === 0 && credential(profile, AGY_TOKEN))) return signedOut;
    args = ['login'];
  }
  return await browserLogin(profile, bin, args) ? checkLogin(profile, bin) : signedOut;
}

export const codexProfileConfig = 'cli_auth_credentials_store = "file"\n';
