import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { normalizeUsage } from '../../server/hq/budget.mjs';
import { budgetRows } from '../../server/hq/ui/budget.js';

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
// Node 20.9 chưa có navigator; module UI cần platform ngay khi import.
const hasNavigator = 'navigator' in globalThis;
if (!hasNavigator) globalThis.navigator = { platform: '' };
after(() => {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
  else delete globalThis.localStorage;
  if (!hasNavigator) delete globalThis.navigator;
});
const { budgetCard } = await import('../../server/hq/ui/organization.js');

const now = Date.UTC(2026, 11, 12, 8);
const later = now + 60 * 60_000;
const window = (label, pct, resetsAt = later) => ({ label, pct, resetsAt });

test('Quota lấy cửa sổ của tài khoản đang dùng và giữ các model theo thứ tự API', () => {
  const codex = { now: 'codex-on', list: [
    { id: 'codex-off', label: 'Codex dự phòng', windows: [window('5 giờ', 92), window('Tuần', 40)] },
    { id: 'codex-on', email: 'codex@example.test', windows: [window('Tuần', 21), window('5 giờ', 0)] },
  ] };
  const ag = { now: 'ag-on', list: [
    { id: 'ag-off', label: 'Antigravity dự phòng', rows: [window('Model dự phòng', 90)] },
    { id: 'ag-on', label: 'Antigravity chính', rows: [window('Gemini Flash', 14), window('Gemini Pro', 62)] },
  ] };
  const claude = { windows: [window('5 giờ', 13), window('Tuần', 42), window('Opus (tuần)', 50)] };
  const usage = normalizeUsage({ claude, ai: { codex, ag } }, now);
  const order = ['agy', 'claude', 'codex'];
  const rows = budgetRows({ order, usage, outMarks: { agy: later, claude: now } }, now);

  assert.deepEqual(rows, [
    { kind: 'agy', account: 'Antigravity chính', out: true, windows: ag.list[1].rows },
    { kind: 'claude', account: '', out: false, windows: claude.windows },
    { kind: 'codex', account: 'codex@example.test', out: false, windows: [window('5 giờ', 0), window('Tuần', 21)] },
  ]);

  codex.now = null;
  ag.now = 'ag-off';
  const switched = budgetRows({ usage: normalizeUsage({ ai: { codex, ag } }, now) }, now);
  assert.equal(switched[0].account, '');
  assert.deepEqual(switched[0].windows, [window('5 giờ', null, null), window('Tuần', null, null)]);
  assert.equal(switched[1].account, 'Antigravity dự phòng');
  assert.deepEqual(switched[1].windows, ag.list[0].rows);
});

test('Giá trị thiếu hoặc đã đến giờ đặt lại không thành 0%', () => {
  const rows = budgetRows({ usage: {
    codex: { windows: [window('Tuần', 0)] },
    agy: { windows: [null, window('Gemini Flash', null), window('Gemini Pro', 10, now), window('Gemini Lite', 0, null)] },
    claude: { windows: null, until: later },
  } }, now);

  assert.deepEqual(rows, [
    { kind: 'codex', account: '', out: false, windows: [window('5 giờ', null, null), window('Tuần', 0)] },
    { kind: 'agy', account: '', out: false, windows: [window('Gemini Flash', null, null), window('Gemini Pro', null, null), window('Gemini Lite', 0, null)] },
    { kind: 'claude', account: '', out: true, windows: [] },
  ]);
});

test('Thẻ Ngân sách token hiển thị giờ đặt lại trong nội dung và giữ nút ưu tiên, Nhóm dự phòng', () => {
  const reset = Date.now() + 60 * 60_000;
  const html = budgetCard({ order: ['agy', 'codex', 'claude'], usage: {
    agy: { account: '<Tài khoản chính>', windows: [] },
    codex: { windows: [window('5 giờ', null, reset), window('Tuần', 0, reset)] },
    claude: { windows: [window('5 giờ', 13, null)] },
  } }, { claude: { label: 'Claude Code' }, codex: { label: 'Codex' }, agy: { label: 'Antigravity' } }, true);

  assert.match(html, /<b>Antigravity<\/b>[\s\S]*<b>Codex<\/b>[\s\S]*<b>Claude Code<\/b>/);
  assert.match(html, /&lt;Tài khoản chính&gt;<\/small><div class="faint">Chưa có dữ liệu/);
  assert.match(html, /5 giờ<\/span><small class="budget-value faint">Chưa có dữ liệu/);
  assert.match(html, /Tuần<\/span><em class="budget-value">0%<\/em>/);
  assert.equal((html.match(/class="budget-value">0%/g) || []).length, 1);
  assert.ok(html.includes(`Đặt lại lúc <time datetime="${new Date(reset).toISOString()}">`));
  assert.match(html, /Giờ đặt lại · Chưa có dữ liệu/);
  assert.match(html, /data-order="agy" data-dir="-1" disabled/);
  assert.match(html, /data-order="claude" data-dir="1" disabled/);
  assert.match(html, /data-standby[^>]*>.*Bổ sung Nhóm dự phòng/);
});
