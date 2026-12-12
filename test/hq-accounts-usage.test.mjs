import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readAccountUsage } from '../server/hq/accounts-usage.mjs';

// Bằng chứng T-119 dùng CLI, phản hồi HTTP và tài khoản giả. OAuth trực tiếp,
// Keychain đã đăng nhập và định dạng của các phiên bản CLI khác cần thử ở bước tích hợp.
// Phiên bản accounts-usage.mjs kiểm tra trên Node 24.22.2 (SHA-256)
// 6d90763bfb1f6fbc40eeb65e86f2264935c0c2cff0def69e661d0621e0ab8df5
const now = Date.UTC(2026, 11, 12);
const later = now + 3600_000;
const week = now + 7 * 86400_000;
const iso = ms => new Date(ms).toISOString();
const blank = { windows: [], until: 0 };
const profile = { id: 'account-hq', loggedIn: true, kind: 'codex' };
const readKeychain = () => null;
const window = (key, pct, resetsAt = later, label = key === 'session' ? '5 giờ' : key === 'weekly' ? 'Tuần' : key) =>
  ({ key, label, pct, resetsAt });

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 't119-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

test('Codex RPC đọc đồng thời hai CODEX_HOME, lấy số giây hoặc ms, bỏ cửa sổ đã reset', async t => {
  const root = await fixture(t);
  const bin = path.join(root, 'codex.mjs');
  await writeFile(bin, `
    import fs from 'node:fs';
    import path from 'node:path';
    import { createInterface } from 'node:readline';
    const home = process.env.CODEX_HOME;
    if (fs.realpathSync(home) !== fs.realpathSync(process.cwd()) || !process.argv.includes('cli_auth_credentials_store="file"')) process.exit(2);
    const fixture = JSON.parse(fs.readFileSync(path.join(home, 'quota.json')));
    const steps = ['initialize', 'initialized', 'account/read', 'account/rateLimits/read'];
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method } = JSON.parse(line);
      if (method !== steps.shift()) process.exit(2);
      if (id) console.log(JSON.stringify({ id, result: id === 1 ? {} : id === 2 ? { account: { type: 'chatgpt', email: fixture.email } } : fixture }));
    }`);
  const accounts = [];
  for (const [name, pct, reset] of [['a', 97, week], ['b', 0, now]]) {
    const dir = path.join(root, name), email = name + '@example.test';
    await mkdir(dir);
    await writeFile(path.join(dir, 'quota.json'), JSON.stringify({ email, token: 'fixture-private', rateLimits: {
      primary: { usedPercent: pct, windowDurationMins: 300, resetsAt: later / 1000 },
      secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: reset },
    } }));
    accounts.push({ ...profile, dir, email });
  }
  const options = { now, resolveBin: () => bin, office: { ai: { codex: {
    list: [{ id: 'seat', email: accounts[1].email, windows: [window('session', 64)] }], now: 'seat',
  } } } };
  const [a, b] = await Promise.all(accounts.map(account => readAccountUsage(account, options)));
  assert.deepEqual(a, { windows: [window('session', 97), window('weekly', 100, week)], until: week });
  assert.deepEqual(b, { windows: [window('session', 0)], until: 0 });
  assert.deepEqual(await readAccountUsage({ ...accounts[0], email: accounts[1].email, officeId: 'seat' }, options), blank);
});

test('Claude dùng login của config riêng và API usage, lọc trường bí mật, model và cửa sổ hết hạn', async t => {
  const dir = await fixture(t);
  const account = { ...profile, kind: 'claude', dir };
  const token = 'fake-token-t119';
  await writeFile(path.join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: token, expiresAt: later } }));
  let request;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, scoped: options.headers.authorization === 'Bearer ' + token, redirect: options.redirect };
    return Response.json({
      limits: [{ kind: 'weekly', scope: { model: { display_name: 'Opus' } }, percent: 100, resets_at: iso(week) },
        { kind: 'session', percent: 96.5, resets_at: iso(later) }],
      five_hour: { utilization: 1 }, seven_day: { utilization: 0, resets_at: iso(week) },
      seven_day_sonnet: { utilization: 100, resets_at: iso(now) }, token,
    });
  });
  const result = await readAccountUsage(account, { now, readKeychain });
  assert.deepEqual(request, { url: 'https://api.anthropic.com/api/oauth/usage', scoped: true, redirect: 'error' });
  assert.deepEqual(result, { windows: [window('Opus', 100, week), window('session', 96.5), window('weekly', 0, week)], until: week });
});

test('agy usage --json lấy phần trăm đã dùng theo bucket, dùng HOME và thư mục XDG riêng', async t => {
  const dir = await fixture(t);
  const bin = path.join(dir, 'agy.cjs');
  await writeFile(bin, `
    const path = require('node:path');
    const e = process.env;
    if (process.argv.slice(2).join(' ') !== 'usage --json' ||
        e.HOME !== e.USERPROFILE || e.XDG_CONFIG_HOME !== path.join(e.HOME, '.config') ||
        e.XDG_DATA_HOME !== path.join(e.HOME, '.local', 'share') || e.GOOGLE_APPLICATION_CREDENTIALS ||
        e.AGY_CLI_FORCE_FILE_TOKEN_STORAGE !== '1' || e.DBUS_SESSION_BUS_ADDRESS !== 'disabled:' ||
        e.AGY_CLI_DISABLE_AUTO_UPDATE !== 'true' || e.AGY_HOME) process.exit(2);
    console.log(JSON.stringify({ groups: [{ buckets: [
      { id: 'flash', name: 'Gemini Flash', remaining_fraction: 1, reset_time: ${JSON.stringify(iso(later))} },
      { id: 'pro', name: 'Gemini Pro', remaining_fraction: 0.03, reset_time: ${JSON.stringify(iso(week))} },
      { id: 'old', remaining_fraction: 0, reset_time: ${JSON.stringify(iso(now))} },
      { id: 'disabled', disabled: true, remaining_fraction: 0 }, { name: 'credits', remaining_amount: 300 }
    ] }], description: 'fixture-private' }));`);
  const account = { ...profile, kind: 'agy', dir };
  const result = await readAccountUsage(account, { now, resolveBin: () => bin });
  assert.deepEqual(result, { windows: [window('flash', 0, later, 'Gemini Flash'), window('pro', 97, week, 'Gemini Pro')], until: week });
});

test('Office liên kết bằng officeId hoặc email duy nhất, loại email xung đột và không suy từ seat hay id HQ', async () => {
  const target = { id: 'office-b', email: 'other@example.test', windows: [window('session', 12)], rows: [window('Gemini', 33)] };
  const current = { id: profile.id, email: 'seat@example.test', windows: [window('session', 99)] };
  const tool = { now: current.id, list: [current, target] };
  const office = { ai: { codex: tool, ag: tool } };
  const read = extra => readAccountUsage({ ...profile, ...extra }, { now, office });
  assert.deepEqual(await read({ officeId: target.id }), { windows: target.windows, until: 0 });
  assert.deepEqual(await read({ kind: 'agy', email: ' OTHER@example.test ' }), { windows: target.rows, until: 0 });
  for (const extra of [{}, { officeId: 'missing', email: target.email }, { officeId: target.id, email: current.email },
    { officeId: target.id, loggedIn: false }, { kind: 'unknown', officeId: target.id }]) {
    assert.deepEqual(await read(extra), blank);
  }
  tool.list.push({ ...target, id: 'another-workspace' });
  assert.deepEqual(await read({ email: target.email }), blank);
});

test('Claude Office bỏ qua nhãn tùy đặt, hỗ trợ others, five/seven cũ và until độc lập', async () => {
  const claude = { account: { id: 'user:org' }, label: 'fake@example.test', five: { pct: 42, resetsAt: later },
    seven: { pct: null }, others: [{ name: 'label', account: { id: 'other:org' }, windows: [], until: week }] };
  const read = extra => readAccountUsage({ ...profile, kind: 'claude', ...extra }, { now, office: { claude } });
  assert.deepEqual(await read({ officeId: 'user:org' }), { windows: [window('session', 42)], until: 0 });
  assert.deepEqual(await read({ officeId: 'other:org' }), { windows: [], until: week });
  assert.deepEqual(await read({ officeId: 'label' }), { windows: [], until: week });
  assert.deepEqual(await read({ email: claude.label }), blank);
  claude.account.id = ':';
  assert.deepEqual(await read({ officeId: ':' }), blank);
});

test('Hai slug Claude cùng tiền tố 16 ký tự chỉ lấy quota có UUID khớp trong config', async t => {
  const dir = await fixture(t);
  const prefix = 'abcdefghijklmnop';
  const account = { ...profile, dir, kind: 'claude', officeId: prefix + '-b' };
  const others = ['a', 'b'].map((user, i) => ({ name: prefix, account: { id: user + ':org' },
    windows: [window('session', i ? 23 : 99)] }));
  const options = { now, readKeychain, office: { claude: { account: { id: 'main:org' }, others } } };
  assert.deepEqual(await readAccountUsage(account, options), blank);
  await writeFile(path.join(dir, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: 'b', organizationUuid: 'org' } }));
  assert.deepEqual(await readAccountUsage(account, options), { windows: others[1].windows, until: 0 });
});

test('Codex dừng app-server im lặng trong thời hạn, cho phép dùng quota Office đã liên kết', { timeout: 15000 }, async t => {
  const dir = await fixture(t), bin = path.join(dir, 'idle.cjs');
  await writeFile(bin, 'setInterval(() => {}, 1000);');
  const entry = { id: 'linked', windows: [window('weekly', 97, week)] };
  const account = { ...profile, dir, officeId: entry.id };
  const result = await readAccountUsage(account, { now, office: { ai: { codex: { list: [entry] } } }, resolveBin: () => bin });
  assert.deepEqual(result, { windows: entry.windows, until: week });
});

test('CLI lỗi, JSON hỏng hoặc vượt giới hạn stdout chỉ dùng fallback đúng danh tính', async t => {
  const dir = await fixture(t);
  const bin = path.join(dir, 'agy.mjs');
  const entry = { id: 'mapped', rows: [window('Pro', 75)], until: now };
  const options = { now, resolveBin: () => bin, office: { ai: { ag: { list: [entry], now: entry.id } } } };
  const account = { ...profile, dir, kind: 'agy', officeId: entry.id };
  for (const source of ["console.error('fixture-private');process.exit(1)", "console.log('bad JSON')",
    "console.log(JSON.stringify({ groups: [], secret: 'x'.repeat(300000) }))"]) {
    await writeFile(bin, source);
    assert.deepEqual(await readAccountUsage(account, options), { windows: entry.rows, until: 0 });
  }
  assert.deepEqual(await readAccountUsage({ ...account, officeId: undefined }, options), blank);
});

test('Claude bỏ qua lỗi 429 của endpoint, response quá lớn và credential quá lớn', async t => {
  const dir = await fixture(t);
  const account = { ...profile, kind: 'claude', dir };
  const file = path.join(dir, '.credentials.json');
  await writeFile(file, JSON.stringify({ claudeAiOauth: { accessToken: 'fixture-only' } }));
  let response = new Response('fixture error', { status: 429 });
  const mock = t.mock.method(globalThis, 'fetch', async () => response);
  assert.deepEqual(await readAccountUsage(account, { now, readKeychain }), blank);
  response = Response.json({ five_hour: { utilization: 88 }, padding: 'x'.repeat(300000) });
  assert.deepEqual(await readAccountUsage(account, { now, readKeychain }), blank);
  await writeFile(file, 'x'.repeat(300000));
  assert.deepEqual(await readAccountUsage(account, { now, readKeychain }), blank);
  assert.equal(mock.mock.callCount(), 2);
});
