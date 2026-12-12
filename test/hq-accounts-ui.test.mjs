import assert from 'node:assert/strict';
import { test } from 'node:test';

// Mô phỏng môi trường Node 20 kể cả khi chạy bộ test bằng Node mới hơn.
delete globalThis.navigator;
globalThis.localStorage = { getItem: () => null };
const { renderAccounts, safeEmail } = await import('../server/hq/ui/accounts.js');
const fixture = { id: 'fake-1', kind: 'codex', maskedEmail: 'a***@example.test', loggedIn: true, loginState: 'idle', enabled: true, maxConcurrent: 2, windows: [{ key: 'session', label: '<5h>', pct: 97, resetsAt: 1900000000000 }], until: 0 };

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
