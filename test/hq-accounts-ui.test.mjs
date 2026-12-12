import assert from 'node:assert/strict';
import { test } from 'node:test';

// Mô phỏng môi trường Node 20 kể cả khi chạy bộ test bằng Node mới hơn.
delete globalThis.navigator;
globalThis.localStorage = { getItem: () => null };
const { mountAccounts, renderAccounts, safeEmail } = await import('../server/hq/ui/accounts.js');
const fixture = { id: 'fake-1', kind: 'codex', maskedEmail: 'a***@example.test', loggedIn: true, loginState: 'idle', enabled: true, maxConcurrent: 2, windows: [{ key: 'model', label: '<5h>', pct: 97, resetsAt: 1900000000000 }], until: 0 };

test('Nhãn hạn mức API được dịch theo ngôn ngữ, kể cả nhãn thanh tiến trình', () => {
  const windows = [
    { key: 'session', label: '5 giờ', pct: 40, resetsAt: 0 },
    { key: 'weekly', label: 'Tuần', pct: 50, resetsAt: 0 },
    { key: 'quota-2', label: 'Hạn mức 2', pct: 60, resetsAt: 0 },
    { key: 'Opus', label: 'Opus <model>', pct: 70, resetsAt: 0 },
  ];
  for (const [lang, labels] of Object.entries({ vi: ['5 giờ', 'Tuần', 'Hạn mức 2'], en: ['5 h', 'Week', 'Quota 2'], th: ['5 ชม.', 'สัปดาห์', 'โควตา 2'] })) {
    const html = renderAccounts([{ ...fixture, windows }], lang);
    for (const label of labels) {
      assert.ok(html.includes(`<span>${label}</span>`));
      assert.ok(html.includes(`aria-label="${label}"`));
    }
    assert.match(html, /Opus &lt;model&gt;/);
    if (lang !== 'vi') assert.doesNotMatch(html, /5 giờ|Tuần|Hạn mức 2/);
  }
});

test('Tài khoản hiển thị hạn mức đã dùng, escape và không lộ email chưa che', () => {
  const html = renderAccounts([fixture]);
  assert.match(html, /a\*\*\*@example\.test/);
  assert.match(html, /97% đã dùng/);
  assert.match(html, /&lt;5h&gt;/);
  assert.match(html, /max="8"/);
  assert.equal(safeEmail('real@example.test'), '');
  assert.doesNotMatch(renderAccounts([{ ...fixture, maskedEmail: 'real@example.test' }]), /real@example/);
});

test('Trạng thái chờ, thất bại, thiếu dữ liệu và bản dịch en/th', () => {
  assert.match(renderAccounts([{ ...fixture, loginState: 'pending', windows: [] }], 'en'), /Waiting for sign-in/);
  assert.match(renderAccounts([{ ...fixture, loginState: 'pending' }], 'en'), /disabled/);
  assert.match(renderAccounts([{ ...fixture, loginState: 'failed', windows: [{ label: 'x', pct: 101 }] }], 'th'), /ลงชื่อเข้าใช้ไม่สำเร็จ/);
  assert.doesNotMatch(renderAccounts([{ ...fixture, windows: [{ label: 'x', pct: 101 }] }]), /101%/);
});

test('GET tài khoản gửi X-HQ khi tải đầu và khi thăm dò, giữ xử lý lỗi', async (t) => {
  const original = { fetch: globalThis.fetch, document: globalThis.document, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  t.after(() => Object.assign(globalThis, original));
  const requests = [];
  let poll;
  globalThis.document = { documentElement: { lang: 'vi' }, activeElement: null };
  globalThis.setTimeout = (fn) => { poll = fn; return 1; };
  globalThis.clearTimeout = () => {};
  globalThis.fetch = async (path, options) => {
    requests.push({ path, options });
    if (requests.length === 2) return { ok: false, status: 403, json: async () => ({ ok: false }) };
    return { ok: true, json: async () => ({ ok: true, accounts: [{ ...fixture, loginState: 'pending' }] }) };
  };
  const root = { innerHTML: '', querySelectorAll: () => [], addEventListener: () => {}, contains: () => false };
  const unmount = mountAccounts(root);
  t.after(unmount);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof poll, 'function');
  await poll();
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.path, '/hq/api/accounts');
    assert.equal(request.options.cache, 'no-store');
    assert.equal(request.options.headers['X-HQ'], '1');
  }
  assert.match(root.innerHTML, /Không thể tải hoặc cập nhật tài khoản/);
});
