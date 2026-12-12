import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createAccounts } from '../server/hq/accounts.mjs';

const secret = 'fake-token-T118-do-not-export';
const codexAuth = JSON.stringify({ tokens: {
  account_id: 'fake-codex-id', refresh_token: secret,
  id_token: `header.${Buffer.from(JSON.stringify({ email: 'codex@example.test' })).toString('base64url')}.signature`,
} });
const agyToken = path.join('.gemini', 'antigravity-cli', 'antigravity-oauth-token');

// Chạy đúng argv và I/O như CLI độc lập. Mọi trạng thái và credential trong fixture đều giả.
const fakeCLI = String.raw`
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
const script = fileURLToPath(import.meta.url);
const root = path.dirname(script);
const kind = path.basename(script, '.mjs');
const env = process.env;
const argv = process.argv.slice(2);
const dir = { codex: env.CODEX_HOME, claude: env.CLAUDE_CONFIG_DIR, agy: env.HOME }[kind];
const token = path.join(dir, { codex: 'auth.json', claude: '.credentials.json', agy: ${JSON.stringify(agyToken)} }[kind]);
const modeFile = path.join(root, kind + '.mode');
const mode = fs.existsSync(modeFile) ? fs.readFileSync(modeFile, 'utf8') : '';
assert.equal(fs.realpathSync(dir), fs.realpathSync(process.cwd()));
for (const name of ['OPENAI_API_KEY', 'CODEX_ACCESS_TOKEN', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN',
  'GEMINI_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'AGY_ADC_AUTH', 'AGY_HOME', 'BROWSER', 'UNRELATED_TOKEN']) {
  assert.equal(env[name], undefined, name);
}
if (kind === 'agy') {
  assert.equal(env.USERPROFILE, dir);
  assert.equal(env.XDG_CONFIG_HOME, path.join(dir, '.config'));
  assert.equal(env.XDG_DATA_HOME, path.join(dir, '.local', 'share'));
  assert.equal(env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE, '1');
  assert.equal(env.DBUS_SESSION_BUS_ADDRESS, 'disabled:');
}
fs.appendFileSync(path.join(root, 'calls.ndjson'), JSON.stringify({ kind, argv, dir }) + '\n');
if (kind === 'agy' && argv[0] === '--version') {
  console.log(mode === 'old' ? 'agy 1.5.27' : 'agy 1.5.28');
  process.exit(0);
}
const args = { codex: ['-c', 'cli_auth_credentials_store="file"', 'login'], claude: ['auth', 'login', '--claudeai'], agy: ['login'] }[kind];
const statusArgs = { codex: [...args, 'status'], claude: ['auth', 'status'], agy: ['login', '--status'] }[kind];
if (JSON.stringify(argv) === JSON.stringify(statusArgs)) {
  const present = fs.existsSync(token);
  if (kind === 'claude') console.log(JSON.stringify({
    loggedIn: present, authMethod: present ? 'claude.ai' : 'none',
    configDirectory: mode === 'wrong-scope' ? path.join(root, 'ide') : dir,
    email: 'claude@example.test', credential: ${JSON.stringify(secret)},
  }));
  if (kind === 'codex' && present) console.error(mode === 'api-key' ? 'API key configured' : 'Logged in using ChatGPT');
  process.exit(present || mode === 'global-status' || fs.existsSync(path.join(dir, 'global-only')) ? 0 : 1);
}
assert.deepEqual(argv, args);
console.log('OAuth URL with ' + ${JSON.stringify(secret)});
console.error('stderr ' + ${JSON.stringify(secret)});
await delay(35);
if (mode === 'global-only') {
  fs.writeFileSync(path.join(dir, 'global-only'), 'fixture');
  process.exit(0);
}
fs.mkdirSync(path.dirname(token), { recursive: true });
fs.writeFileSync(token, kind === 'codex' ? ${JSON.stringify(codexAuth)} : ${JSON.stringify(secret)});
`;

function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-accounts-test-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const home = path.join(folder, 'ide');
  fs.mkdirSync(home);
  const fakeEnv = {
    HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'), CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    OPENAI_API_KEY: secret, CODEX_ACCESS_TOKEN: secret, ANTHROPIC_API_KEY: secret, CLAUDE_CODE_OAUTH_TOKEN: secret,
    GEMINI_API_KEY: secret, GOOGLE_APPLICATION_CREDENTIALS: secret, AGY_ADC_AUTH: 'true', AGY_HOME: home,
    BROWSER: secret, UNRELATED_TOKEN: secret, OFFICE_CLAUDE_DIRS: '', XDG_CONFIG_HOME: home,
  };
  const previous = new Map(Object.keys(fakeEnv).map(key => [key, process.env[key]]));
  Object.assign(process.env, fakeEnv);
  t.after(() => { for (const [key, value] of previous) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  for (const kind of ['codex', 'claude', 'agy']) fs.writeFileSync(path.join(folder, `${kind}.mjs`), fakeCLI);
  const dir = path.join(folder, 'hq');
  let time = 10_000;
  const options = { dir, resolveBin: kind => path.join(folder, `${kind}.mjs`), now: () => time };
  const accounts = createAccounts(options);
  const metadata = path.join(dir, 'accounts', 'accounts.json');
  const calls = () => {
    const file = path.join(folder, 'calls.ndjson');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  };
  const mode = (kind, value) => fs.writeFileSync(path.join(folder, `${kind}.mode`), value);
  async function settled(id) {
    for (let i = 0; i < 500; i++) {
      const row = (await accounts.list()).find(account => account.id === id);
      if (row && row.loginState !== 'pending') return row;
      await delay(10);
    }
    assert.fail('CLI giả chưa kết thúc login');
  }
  return { folder, home, metadata, options, accounts, calls, mode, settled, advance: () => { time += 6_000; } };
}

test('T-118: ba CLI dùng profile riêng, lưu quyền tối thiểu và không xuất credential', async t => {
  const f = fixture(t);
  const rows = ['codex', 'claude', 'agy'].map(kind => f.accounts.login(kind));
  assert.ok(rows.every(row => row.loginState === 'pending' && !row.loggedIn && row.enabled && row.maxConcurrent === 1));
  assert.deepEqual(f.accounts.login('claude', rows[1].id), rows[1]);
  assert.throws(() => f.accounts.login('codex'), /phiên đăng nhập Codex/);
  await f.accounts.update(rows[1].id, { enabled: false, maxConcurrent: 8 });
  const completed = await Promise.all(rows.map(row => f.settled(row.id)));
  assert.deepEqual(completed.map(row => [row.loggedIn, row.loginState, row.email]), [
    [true, 'idle', 'codex@example.test'], [true, 'idle', 'claude@example.test'], [true, 'idle', ''],
  ]);
  const [codex, claude, agy] = completed;
  assert.equal(claude.enabled, false);
  assert.equal(claude.maxConcurrent, 8);
  assert.deepEqual(f.calls().filter(call => call.kind === 'claude' && call.argv[1] === 'login').map(call => call.dir), [claude.dir]);
  const envs = completed.map(row => f.accounts.env(row.id));
  assert.equal(envs[0].CODEX_HOME, codex.dir);
  assert.equal(envs[1].CLAUDE_CONFIG_DIR, claude.dir);
  assert.equal(envs[2].HOME, agy.dir);
  assert.equal(fs.readFileSync(path.join(codex.dir, 'config.toml'), 'utf8'), 'cli_auth_credentials_store = "file"\n');
  for (const value of [await f.accounts.list(), envs, fs.readFileSync(f.metadata, 'utf8')]) assert.ok(!JSON.stringify(value).includes(secret));
  assert.equal(new Set(completed.map(row => row.dir)).size, 3);
  assert.deepEqual(fs.readdirSync(f.home), []);
  if (process.platform !== 'win32') {
    for (const dir of [path.dirname(f.metadata), ...completed.map(row => row.dir)]) assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    for (const file of [f.metadata, path.join(codex.dir, 'auth.json'), path.join(claude.dir, '.credentials.json'), path.join(agy.dir, agyToken)]) {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }
  }
  const another = await f.settled(f.accounts.login('codex').id);
  assert.equal(another.loggedIn, true);
  assert.notEqual(another.dir, codex.dir);
  assert.throws(() => f.accounts.login('codex', claude.id), /CLI khác/);
  await assert.rejects(f.accounts.update(codex.id, { maxConcurrent: 9 }), /từ 1 đến 8/);
  await assert.rejects(f.accounts.update(codex.id, { maxConcurrent: 1.5 }), /từ 1 đến 8/);
  const reopened = createAccounts(f.options);
  assert.deepEqual(await reopened.list(), await f.accounts.list());
  fs.unlinkSync(path.join(agy.dir, agyToken));
  f.advance();
  assert.equal((await f.accounts.list()).find(row => row.id === agy.id).loggedIn, false);
});

test('T-118: từ chối trạng thái IDE/keyring, CLI cũ và exit 0 thiếu bằng chứng cục bộ', async t => {
  const f = fixture(t);
  f.mode('agy', 'global-status');
  f.mode('claude', 'wrong-scope');
  f.mode('codex', 'api-key');
  const [agy, claude, codex] = await Promise.all(['agy', 'claude', 'codex'].map(kind => f.settled(f.accounts.login(kind).id)));
  assert.ok([agy, claude, codex].every(row => row.loginState === 'failed' && !row.loggedIn));
  assert.deepEqual(f.calls().filter(call => call.kind === 'agy').map(call => call.argv), [['--version'], ['login', '--status']]);
  assert.deepEqual(f.calls().filter(call => call.kind === 'claude').map(call => call.argv), [['auth', 'status']]);
  f.mode('agy', 'old');
  assert.equal((await f.settled(f.accounts.login('agy', agy.id).id)).loginState, 'failed');
  f.mode('agy', 'global-only');
  const result = await f.settled(f.accounts.login('agy', agy.id).id);
  assert.equal(result.loggedIn, false);
  assert.equal(result.loginState, 'failed');
  f.mode('agy', '');
  assert.equal((await f.settled(f.accounts.login('agy', agy.id).id)).loginState, 'failed');
  fs.unlinkSync(path.join(agy.dir, 'global-only'));
  assert.equal((await f.settled(f.accounts.login('agy', agy.id).id)).loginState, 'idle');
  assert.ok(!fs.readFileSync(f.metadata, 'utf8').includes(secret));
});

test('T-118: tái dùng profile Office theo ID riêng và chỉ kiểm tra CLI chính chủ', async t => {
  const f = fixture(t);
  const codexDir = path.join(f.folder, 'codex', '123456789a');
  const claudeDir = path.join(f.folder, '.claude-sample');
  for (const dir of [codexDir, claudeDir]) fs.mkdirSync(dir, { mode: 0o700, recursive: true });
  fs.writeFileSync(path.join(codexDir, 'auth.json'), codexAuth, { mode: 0o600 });
  fs.writeFileSync(path.join(claudeDir, '.credentials.json'), secret, { mode: 0o600 });
  process.env.OFFICE_CLAUDE_DIRS = claudeDir;
  const codex = await f.settled(f.accounts.login('codex', '123456789a').id);
  const claude = await f.settled(f.accounts.login('claude', 'sample').id);
  assert.ok(codex.loggedIn && claude.loggedIn);
  assert.deepEqual([codex.officeId, claude.officeId], ['123456789a', 'sample']);
  assert.notEqual(codex.id, codex.officeId);
  assert.notEqual(claude.id, claude.officeId);
  assert.equal(f.accounts.env(codex.id).CODEX_HOME, codexDir);
  assert.equal(f.accounts.env(claude.id).CLAUDE_CONFIG_DIR, claudeDir);
  assert.equal(f.accounts.login('claude', 'sample').id, claude.id);
  await f.settled(claude.id);
  assert.ok(f.calls().every(call => call.argv.at(-1) === 'status'));
  assert.deepEqual(fs.readdirSync(codexDir), ['auth.json']);
  assert.deepEqual(fs.readdirSync(claudeDir), ['.credentials.json']);
  assert.throws(() => f.accounts.login('agy', 'sample'), /Không tìm thấy/);
  process.env.CODEX_HOME = codexDir;
  assert.throws(() => f.accounts.env(codex.id), /không khả dụng/);
});

test('T-118: metadata bị gián đoạn phục hồi, validate ID và giữ lỗi spawn trong profile', async t => {
  const f = fixture(t);
  assert.throws(() => f.accounts.login('codex', '../outside'), /Mã profile/);
  assert.throws(() => f.accounts.login('toString'), /Loại CLI/);
  const broken = createAccounts({ ...f.options, resolveBin: () => path.join(f.folder, 'missing-executable') });
  const pending = broken.login('codex');
  assert.equal(pending.loginState, 'pending');
  const restored = createAccounts(f.options);
  assert.equal((await restored.list())[0].loginState, 'failed');
  for (let i = 0; i < 100 && (await broken.list())[0].loginState === 'pending'; i++) await delay(10);
  const [failed] = await broken.list();
  assert.deepEqual([failed.loginState, failed.loggedIn, failed.email], ['failed', false, '']);
  assert.throws(() => restored.env('absent'), /Không tìm thấy/);
});

test('T-118: ghi login không đi theo liên kết ra profile khác', async t => {
  const f = fixture(t);
  f.mode('agy', 'old');
  const agy = await f.settled(f.accounts.login('agy').id);
  const outside = path.join(f.home, '.gemini');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(agy.dir, '.gemini'), process.platform === 'win32' ? 'junction' : 'dir');
  const before = f.calls();
  f.mode('agy', '');
  assert.equal((await f.settled(f.accounts.login('agy', agy.id).id)).loginState, 'failed');
  assert.deepEqual(f.calls(), before);
  assert.deepEqual(fs.readdirSync(outside), []);
});
