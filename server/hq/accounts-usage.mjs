import { spawn, execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { codexWindows } from '../codex-accounts.mjs';
import { resolveBin as findCli } from './adapters.mjs';
import { OUT_PCT } from './budget.mjs';
import { prepareCommand } from './process.mjs';

const LIMIT = 256 * 1024;
const TIMEOUT = 5000;
const exec = promisify(execFile);
const processLimits = { timeout: TIMEOUT, maxBuffer: LIMIT, killSignal: 'SIGKILL', windowsHide: true };
const empty = () => ({ windows: [], until: 0 });
const emailOf = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const timeOf = value => {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : 0;
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) ? Date.parse(value) || 0 : 0;
};

function pack(rows, now, blocked = 0) {
  let until = timeOf(blocked) > now ? timeOf(blocked) : 0;
  const windows = [];
  for (const w of rows) {
    if (!w || w.active === false || !Number.isFinite(w.pct) || typeof w.key !== 'string' || !w.key.trim()) continue;
    const resetsAt = timeOf(w.resetsAt);
    if (w.resetsAt && resetsAt <= now) continue;
    const pct = Math.max(0, Math.min(100, w.pct));
    const key = (typeof w.weekOf === 'string' && w.weekOf || w.key).slice(0, 100);
    const label = key === 'session' ? '5 giờ' : key === 'weekly' ? 'Tuần' : (typeof w.label === 'string' && w.label || key).slice(0, 100);
    windows.push({ key, label, pct, resetsAt });
    if (pct >= OUT_PCT) until = Math.max(until, resetsAt || now + 3600_000);
  }
  return { windows, until };
}

// Không thừa hưởng token, đường dẫn config hay tên tài khoản của tiến trình HQ.
function cliEnv(dir) {
  const env = {};
  for (const key of ['PATH', 'SystemRoot', 'ComSpec', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'SSL_CERT_FILE']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return { ...env, HOME: dir, USERPROFILE: dir, CODEX_HOME: dir,
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1', AGY_CLI_DISABLE_AUTO_UPDATE: 'true', DBUS_SESSION_BUS_ADDRESS: 'disabled:',
    APPDATA: path.join(dir, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(dir, 'AppData', 'Local'),
    XDG_CONFIG_HOME: path.join(dir, '.config'), XDG_DATA_HOME: path.join(dir, '.local', 'share'),
    XDG_STATE_HOME: path.join(dir, '.local', 'state'), XDG_CACHE_HOME: path.join(dir, '.cache') };
}

// app-server có thể tiếp tục chạy sau câu trả lời. Đóng ngay khi đủ hai kết quả RPC.
function codexUsage(bin, account, now) {
  const cwd = account.dir, env = cliEnv(cwd);
  const cmd = prepareCommand(bin, ['app-server', '-c', 'cli_auth_credentials_store="file"'], { env, cwd });
  const child = spawn(cmd.file, cmd.args, { ...cmd.options, cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  return new Promise(resolve => {
    const timer = setTimeout(() => finish(), TIMEOUT);
    let next = 1, pending = '', size = 0, finished = false, result;
    function finish(reading = empty()) {
      if (finished) return;
      finished = true;
      result = reading;
      clearTimeout(timer);
      child.kill('SIGKILL');
    }
    const send = msg => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
    child.once('error', () => finish());
    child.once('close', () => { finish(); resolve(result); });
    child.stdin.on('error', () => finish());
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      size += Buffer.byteLength(chunk);
      if (size > LIMIT) return finish();
      const lines = (pending + chunk).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg?.id !== next) continue;
        if (msg.error || !msg.result) return finish();
        if (next === 1) {
          send({ method: 'initialized' });
          send({ id: ++next, method: 'account/read', params: {} });
        } else if (next === 2) {
          const who = msg.result.account;
          if (who?.type !== 'chatgpt' || (account.email && emailOf(who.email) !== emailOf(account.email))) return finish(null);
          send({ id: ++next, method: 'account/rateLimits/read', params: { excludeResetCreditDetails: true } });
        } else {
          const rows = codexWindows(msg.result);
          const reached = msg.result.ordinaryUsageAllowed === false || msg.result.rateLimits?.rateLimitReachedType;
          const reading = pack(rows, now);
          if (reached) reading.until = Math.max(reading.until, now + 15 * 60_000, ...reading.windows.map(w => w.resetsAt));
          return finish(reading);
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'hypexus', version: '1' }, capabilities: null } });
  });
}

async function profileJson(dir, name) {
  const fh = await open(path.join(dir, name), constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  try {
    const st = await fh.stat();
    if (!st.isFile() || st.size > LIMIT) return null;
    const buffer = Buffer.alloc(st.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await fh.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) return null;
      offset += bytesRead;
    }
    return JSON.parse(buffer.toString('utf8'));
  } finally { await fh.close(); }
}

async function keychainLogin(dir) {
  // Chỉ đọc mục Keychain mang hash của CLAUDE_CONFIG_DIR, giống server/platform/darwin.mjs.
  if (process.platform === 'darwin') {
    const hash = createHash('sha256').update(dir.normalize('NFC')).digest('hex').slice(0, 8);
    try {
      const { stdout } = await exec('/usr/bin/security', ['find-generic-password', '-s', 'Claude Code-credentials-' + hash, '-w'], processLimits);
      const login = JSON.parse(stdout).claudeAiOauth;
      if (login?.accessToken) return login;
    } catch { /* Claude có thể lưu login ngay trong profile. */ }
  }
  return null;
}

async function claudeUsage(dir, now, readKeychain) {
  const login = await readKeychain(dir) || (await profileJson(dir, '.credentials.json'))?.claudeAiOauth;
  if (!login?.accessToken || (login.expiresAt && login.expiresAt <= now)) return empty();
  const response = await fetch('https://api.anthropic.com/api/oauth/usage', {
    headers: { authorization: 'Bearer ' + login.accessToken, 'anthropic-beta': 'oauth-2025-04-20' },
    redirect: 'error', signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!response.ok || Number(response.headers.get('content-length')) > LIMIT) {
    await response.body?.cancel();
    return empty();
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > LIMIT) return empty();
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const rows = [];
  for (const l of Array.isArray(data?.limits) ? data.limits : []) {
    const model = l?.scope?.model?.display_name;
    const key = /five|5h|session/i.test(l?.kind) ? 'session' : model || (/week|seven|7d/i.test(l?.kind) || l?.group === 'weekly' ? 'weekly' : '');
    if (key && Number.isFinite(l?.percent) && l.is_active !== false) rows.push({ key, pct: l.percent, resetsAt: l.resets_at });
  }
  for (const [field, key] of [['five_hour', 'session'], ['seven_day', 'weekly'], ['seven_day_opus', 'Opus'], ['seven_day_sonnet', 'Sonnet']]) {
    const w = data?.[field];
    if (w && !rows.some(row => row.key === key)) rows.push({ key, pct: w.utilization, resetsAt: w.resets_at });
  }
  return pack(rows, now);
}

async function agyUsage(bin, dir, now) {
  const env = cliEnv(dir);
  const cmd = prepareCommand(bin, ['usage', '--json'], { cwd: dir, env });
  const running = exec(cmd.file, cmd.args, { ...processLimits, ...cmd.options, cwd: dir, env });
  running.child.stdin.end();
  const { stdout } = await running;
  const data = JSON.parse(stdout);
  const groups = (data?.data ?? data?.quota ?? data)?.groups;
  const rows = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    for (const b of Array.isArray(group?.buckets) ? group.buckets : []) {
      if (b?.disabled || !Number.isFinite(b?.remaining_fraction)) continue;
      rows.push({ key: b.id || b.name, label: b.name, pct: Math.round((1 - b.remaining_fraction) * 10000) / 100, resetsAt: b.reset_time });
    }
  }
  return pack(rows, now);
}

async function officeUsage(account, office, now) {
  const claude = account.kind === 'claude';
  const tool = office?.ai?.[account.kind === 'agy' ? 'ag' : 'codex'];
  const c = office?.claude;
  const list = claude ? [c, ...(Array.isArray(c?.others) ? c.others : [])] : tool?.list;
  if (!Array.isArray(list)) return empty();
  let oauthId = '';
  if (claude && c && typeof account.dir === 'string' && path.isAbsolute(account.dir)) {
    const config = await profileJson(account.dir, '.claude.json').catch(() => null);
    const who = config?.oauthAccount;
    if (who?.accountUuid) oauthId = who.accountUuid + ':' + (who.organizationUuid || '');
  }
  const email = emailOf(account.email);
  const matches = list.filter(entry => {
    if (!entry || (claude && entry.source === 'statusline')) return false;
    const id = claude ? entry.account?.id : entry.id;
    const mail = emailOf(claude ? entry.account?.email : entry.email);
    if (mail && email && mail !== email) return false;
    // Office rút gọn others.name còn 16 ký tự. UUID trong config tách được các slug trùng nhau.
    if (oauthId) return id === oauthId;
    if (account.officeId) {
      if (claude && entry !== c && account.officeId.length < 16 && account.officeId === entry.name) return true;
      return id === account.officeId && id !== ':';
    }
    return email && mail === email;
  });
  if (matches.length !== 1) return empty();
  const [entry] = matches;
  let rows = account.kind === 'agy' ? entry.rows : entry.windows;
  if (claude && !rows?.length) rows = [{ ...entry.five, key: 'session' }, { ...entry.seven, key: 'weekly' }];
  return pack(Array.isArray(rows) ? rows : [], now, entry.until);
}

/** Hạn mức của profile CLI đang đăng nhập. Khi nguồn riêng chưa có số liệu, tìm cùng danh tính trong Office. */
export async function readAccountUsage(account, { now = Date.now(), office, resolveBin = findCli, readKeychain = keychainLogin } = {}) {
  if (account?.loggedIn !== true || !['codex', 'claude', 'agy'].includes(account.kind)) return empty();
  if (typeof account.dir === 'string' && path.isAbsolute(account.dir)) {
    try {
      let reading;
      if (account.kind === 'claude') reading = await claudeUsage(account.dir, now, readKeychain);
      else {
        const bin = await resolveBin(account.kind);
        if (bin) reading = account.kind === 'codex' ? await codexUsage(bin, account, now) : await agyUsage(bin, account.dir, now);
      }
      // RPC đã xác nhận profile đăng xuất hoặc chứa người khác, kể cả khi Office còn giữ bản cũ.
      if (reading === null) return empty();
      if (reading?.windows.length || reading?.until) return reading;
    } catch { /* Không đưa lỗi CLI, đường dẫn, credential hay phản hồi thô vào kết quả. */ }
  }
  return officeUsage(account, office, now);
}
