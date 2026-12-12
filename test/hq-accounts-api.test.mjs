import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const email = 'fixture-private@example.test';
const secret = 'T122-synthetic-only';
const auth = JSON.stringify({ tokens: { refresh_token: secret,
  id_token: 'fake.' + Buffer.from(JSON.stringify({ email })).toString('base64url') + '.fake' } });
const reset = (Math.floor(Date.now() / 1000) + 3600) * 1000;

async function fixture(t, office = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-api-'));
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const env = { HOME: home, USERPROFILE: home, CODEX_HOME: home, CLAUDE_CONFIG_DIR: home, OFFICE_CLAUDE_DIRS: '' };
  const saved = Object.keys(env).map(k => [k, process.env[k]]);
  Object.assign(process.env, env);
  let hq;
  t.after(() => {
    hq?.store.flush();
    for (const [k, v] of saved) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const { createHq } = await import('../server/hq/api.mjs');
  hq = createHq({ dataDir: dir, port: 0, isLoopback: req => req.local, usage: () => office });
  const missing = path.join(dir, 'missing');
  const bins = { codex: missing, claude: missing, agy: missing };
  Object.assign(hq.store.db.settings, { autoRun: false, bins });
  async function call(suffix = '', data, { method = data === undefined ? 'GET' : 'POST', local = true, header = '1', type = 'application/json' } = {}) {
    const req = Object.assign(new PassThrough(), { method, local, headers: { 'x-hq': header, 'content-type': type } });
    const res = { writeHead(code, headers) { this.code = code; this.headers = headers; return this; } };
    const response = new Promise(resolve => { res.end = resolve; });
    const url = new URL('/hq/api/accounts' + suffix, 'http://localhost');
    assert.equal(hq.handle(req, res, url), true);
    req.end(typeof data === 'string' ? data : JSON.stringify(data));
    const raw = await response;
    if (!local) return { code: res.code };
    assert.equal(res.headers['Cache-Control'], 'no-store');
    for (const value of [secret, email, dir, 'office-private']) assert.ok(!raw.includes(value), 'Lộ thông tin fixture');
    return { code: res.code, body: JSON.parse(raw) };
  }
  async function settled() {
    for (let i = 0; i < 500; i++) {
      const { body } = await call();
      if (body.accounts[0].loginState !== 'pending') return body.accounts[0];
      await delay(20);
    }
    assert.fail('CLI giả chưa kết thúc');
  }
  return { dir, home, call, settled, bins };
}

test('GET và POST chỉ cho loopback có X-HQ, đúng tuyến và phương thức', async t => {
  const { call, dir } = await fixture(t);
  for (const [suffix, data] of [['', undefined], ['/login', { kind: 'codex' }], ['/update', { id: 'a', enabled: true }]]) {
    assert.equal((await call(suffix, data, { local: false })).code, 403);
    for (const header of [null, '0']) assert.equal((await call(suffix, data, { header })).code, 403);
  }
  assert.equal((await call('/login')).code, 405);
  assert.equal((await call('/update', {}, { method: 'PUT' })).code, 405);
  assert.equal((await call('', {})).code, 405);
  assert.equal((await call('/list')).code, 404);
  assert.equal((await call('?id=a')).code, 400);
  assert.equal(fs.existsSync(path.join(dir, 'hq', 'accounts')), false);
  assert.deepEqual(await call(), { code: 200, body: { ok: true, accounts: [] } });
});

test('Từ chối dữ liệu lạ, sai kiểu hoặc vượt giới hạn trước khi mở kho', async t => {
  const { call, dir } = await fixture(t);
  const invalid = { code: 400, body: { ok: false, error: 'Yêu cầu tài khoản không hợp lệ' } };
  for (const data of ['{', '', 'null', [], {}, { kind: 'other' }, { kind: ['codex'] }, { kind: 'codex', id: null },
    { kind: 'agy', id: '../escape' }, { kind: 'codex', id: 'x'.repeat(65) }, { kind: 'claude', dir },
    '{"kind":"codex","__proto__":{}}', JSON.stringify({ kind: 'codex' }) + ' '.repeat(1024)]) {
    assert.deepEqual(await call('/login', data), invalid);
  }
  assert.deepEqual(await call('/login', { kind: 'agy' }, { type: 'text/plain' }), invalid);
  assert.deepEqual(await call('/login?kind=agy', { kind: 'agy' }), invalid);
  for (const data of [{ id: 'a' }, { enabled: true }, { id: 'a', enabled: 0 }, { id: 'a', enabled: true, kind: 'agy' },
    { id: ['a'], enabled: true }, ...[0, 9, 1.5, '2', null, true].map(maxConcurrent => ({ id: 'a', maxConcurrent }))]) {
    assert.deepEqual(await call('/update', data), invalid);
  }
  assert.equal(fs.existsSync(path.join(dir, 'hq', 'accounts')), false);
});

test('Đăng nhập Codex chờ CLI giả, cập nhật khi pending, trả đúng quota và email đã che', async t => {
  const { call, dir, home, bins, settled } = await fixture(t);
  const release = path.join(dir, 'release');
  bins.codex = path.join(dir, 'codex.mjs');
  fs.writeFileSync(bins.codex, `
    import fs from 'node:fs';
    import { setTimeout as delay } from 'node:timers/promises';
    import { createInterface } from 'node:readline';
    if (fs.realpathSync(process.env.CODEX_HOME) !== fs.realpathSync('.')) process.exit(1);
    if (process.argv.includes('status')) console.log('Logged in using ChatGPT');
    else if (process.argv.includes('login')) {
      const end = Date.now() + 10000;
      while (!fs.existsSync(${JSON.stringify(release)}) && Date.now() < end) await delay(10);
      fs.writeFileSync('auth.json', ${JSON.stringify(auth)});
    } else if (process.argv.includes('app-server')) {
      for await (const line of createInterface({ input: process.stdin })) {
        const { id } = JSON.parse(line);
        const result = id === 1 ? {} : id === 2 ? { account: { type: 'chatgpt', email: '${email}' } }
          : { rateLimits: { primary: { usedPercent: 100, resetsAt: ${reset / 1000} } }, token: '${secret}' };
        if (id) console.log(JSON.stringify({ id, result }));
      }
    }
  `);
  const login = await call('/login', { kind: 'codex' });
  const { id } = login.body.accounts[0];
  const pending = { id, kind: 'codex', maskedEmail: '', loggedIn: false, loginState: 'pending',
    enabled: true, maxConcurrent: 1, windows: [], until: 0 };
  try {
    assert.match(id, /^codex-/);
    assert.deepEqual(login, { code: 200, body: { ok: true, accounts: [pending] } });
    assert.deepEqual(await call('/login', { kind: 'codex', id }), login);
    assert.deepEqual(await call('/update', { id, enabled: false, maxConcurrent: 8 }),
      { code: 200, body: { ok: true, accounts: [{ ...pending, enabled: false, maxConcurrent: 8 }] } });
  } finally { fs.writeFileSync(release, ''); }
  const ready = { ...pending, loginState: 'idle', loggedIn: true, maskedEmail: 'f***@example.test', enabled: false,
    maxConcurrent: 8, windows: [{ key: 'session', label: '5 giờ', pct: 100, resetsAt: reset }], until: reset };
  assert.deepEqual(await settled(), ready);
  assert.deepEqual((await call('/update', { id, enabled: true })).body.accounts, [{ ...ready, enabled: true }]);
  assert.deepEqual((await call('/update', { id, maxConcurrent: 1 })).body.accounts, [{ ...ready, enabled: true, maxConcurrent: 1 }]);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('Chỉ nhận quota Office khớp profile, che tên nhóm riêng tư và không lộ officeId', async t => {
  const officeId = 'abc1234567';
  const { call, dir, bins, settled } = await fixture(t, { ai: { codex: { list: [
    { id: 'other', email, windows: [{ key: 'weekly', pct: 99 }] },
    { id: officeId, email, windows: [{ key: 'weekly', pct: 42 }, { key: '/office-private', label: secret, pct: 7 }] },
  ] } } });
  const folder = path.join(dir, 'codex', officeId);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'auth.json'), auth, { mode: 0o600 });
  bins.codex = path.join(dir, 'codex.mjs');
  fs.writeFileSync(bins.codex, "if (process.argv.includes('status')) console.log('Logged in using ChatGPT');");
  const { body } = await call('/login', { kind: 'codex', id: officeId });
  const row = await settled();
  assert.notEqual(body.accounts[0].id, officeId);
  assert.equal(Object.hasOwn(row, 'officeId'), false);
  assert.deepEqual(row.windows, [
    { key: 'weekly', label: 'Tuần', pct: 42, resetsAt: 0 },
    { key: 'quota-2', label: 'Hạn mức 2', pct: 7, resetsAt: 0 },
  ]);
  assert.equal(row.until, 0);
});

test('CLI không có sẵn trả failed, lỗi kho và sai profile dùng thông báo cố định', async t => {
  const { call, dir, settled } = await fixture(t);
  const failure = { code: 400, body: { ok: false, error: 'Không thể xử lý tài khoản' } };
  const root = path.join(dir, 'hq', 'accounts');
  fs.writeFileSync(root, secret);
  assert.deepEqual(await call(), failure);
  fs.unlinkSync(root);
  assert.deepEqual(await call('/update', { id: 'unknown', enabled: true }), failure);
  assert.deepEqual(await call('/login', { kind: 'agy', id: 'unknown' }), failure);
  const { body } = await call('/login', { kind: 'agy' });
  const failed = await settled();
  assert.deepEqual(failed, { ...body.accounts[0], loggedIn: false, loginState: 'failed', maskedEmail: '', windows: [], until: 0 });
  assert.deepEqual(await call('/login', { kind: 'claude', id: failed.id }), failure);
});
