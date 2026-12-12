// Giao diện HQ dùng ES module thuần. Kiểm tra dữ liệu và HTML mà không chạy CLI hay mở cổng mạng.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: () => null, setItem: () => {} },
});
const hasNavigator = 'navigator' in globalThis;
if (!hasNavigator) globalThis.navigator = { platform: '' };
after(() => {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
  else delete globalThis.localStorage;
  if (!hasNavigator) delete globalThis.navigator;
});

const ui = await import('../server/hq/ui/ui.js');

test('Bảng ticket có nhãn cho từng cột trạng thái', () => {
  for (const status of [...ui.COLS, 'cancelled']) {
    assert.ok(ui.STATUS[status]);
    assert.ok(ui.statusBadge(status).includes(ui.STATUS[status]));
  }
});

test('Lệnh tổng chỉ liệt kê việc con trực tiếp và hiển thị an toàn nội dung agent gửi', async (t) => {
  const state = {
    agents: [{ id: 'dev', name: 'A & B' }], projects: [],
    tickets: [
      { id: 'T-2', parentId: 'T-1', assignee: 'dev', title: '<img src=x>', status: 'done' },
      { id: 'T-3', parentId: 'T-1', assignee: 'dev', title: 'Giao diện', status: 'cancelled' },
      { id: 'T-4', parentId: 'T-2', assignee: 'dev', title: 'Khác', status: 'todo' },
    ],
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json(state));
  await ui.refresh();
  const html = ui.childTickets('T-1');
  assert.match(html, /1\/2 đã xong · 1 đã hủy/);
  assert.match(html, /data-open="T-2"/);
  assert.match(html, /data-open="T-3"/);
  assert.match(html, /A &amp; B/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(html, /T-4|<img/);
  assert.equal(ui.childTickets('T-4'), '');
});

test('Phản hồi cũ đến muộn không ghi đè dữ liệu mới', async (t) => {
  let complete;
  const slow = new Promise((resolve) => { complete = resolve; });
  const fake = t.mock.method(globalThis, 'fetch', async () => Response.json({ projects: [{ id: 'new' }] }));
  fake.mock.mockImplementationOnce(() => slow);
  const first = ui.refresh();
  await ui.refresh();
  complete(Response.json({ projects: [{ id: 'old' }] }));
  await first;
  assert.equal(ui.S.projects[0].id, 'new');
});

test('Kế hoạch hiển thị trong ticket, có bản xem nhanh và được thoát HTML', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ agents: [{ id: 'cto', name: 'CTO' }], projects: [] }));
  await ui.refresh();
  const ticket = { id: 'T-1', plan: { by: 'cto', text: 'A <b>\n' + 'B'.repeat(230) } };
  assert.match(ui.ticketPlan(ticket), /A &lt;b&gt;\nB/);
  assert.match(ui.ticketPlan(ticket, true), /Xem kế hoạch/);
  assert.match(ui.ticketPlan(ticket, true), /…/);
  assert.equal(ui.ticketPlan({ id: 'T-2' }), '');
});

test('Cập nhật bảng tin không làm mất nội dung đang trả lời', () => {
  let typing = true;
  const el = { innerHTML: 'nháp', querySelector: () => typing };
  ui.put(el, 'mới');
  assert.equal(el.innerHTML, 'nháp');
  typing = false;
  ui.put(el, 'mới');
  assert.equal(el.innerHTML, 'mới');
});


test('Usage phân biệt 0 và thiếu, tổng theo ticket không cộng lặp cache', () => {
  const runs = [
    { ticketId: 'T-1', usage: { I: 100, C: 40, W: 0, U: 60, O: 0 } },
    { ticketId: 'T-1', usage: { I: 20, C: null, W: 0, U: null, O: 3 } },
    { ticketId: 'T-2' },
  ];
  const [group, missing] = ui.usageGroups(runs, 'ticketId');
  assert.equal(group.values.I, 120);
  assert.equal(group.values.C, 40);
  assert.equal(group.values.W, 0);
  assert.equal(group.missing.C, 1);
  assert.equal(missing.values.I, undefined);
  assert.match(ui.usageText(runs[0].usage), /W: 0/);
  assert.match(ui.usageText(runs[2].usage), /I: chưa có/);
});
