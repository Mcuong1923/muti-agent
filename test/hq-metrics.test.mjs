import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { computeMetrics } from '../server/hq/metrics.mjs';
import { createHq } from '../server/hq/api.mjs';

test('Hiệu suất lọc cây ticket, cắt khoảng và tổng hợp theo vai trò', () => {
  const tickets = [
    { id: 'T-1', projectId: 'p', createdAt: 100, reviewWaitMs: 20, rejects: 1, gates: [{ startedAt: 110, endedAt: 140, ok: true }] },
    { id: 'T-2', parentId: 'T-1', projectId: 'p', createdAt: 120, reviewWaitMs: 40, rejects: 0, gates: [{ startedAt: 190, endedAt: 220, ok: false }] },
    { id: 'T-3', parentId: 'T-2', projectId: 'p', createdAt: 130 },
    { id: 'T-4', projectId: 'q', createdAt: 130, rejects: 2 },
  ];
  const runs = [
    { ticketId: 'T-1', role: 'dev', startedAt: 90, endedAt: 160 },
    { ticketId: 'T-2', role: 'tester', startedAt: 150, endedAt: 250 },
    { ticketId: 'T-3', role: 'dev', startedAt: 180, endedAt: 0 },
    { ticketId: 'T-4', role: 'dev', startedAt: 100, endedAt: 200 },
  ];
  const m = computeMetrics({ tickets, runs, projectId: 'p', parentId: 'T-1', from: 100, to: 200 });
  assert.equal(m.agentMs, 130);
  assert.equal(m.wallMs, 100);
  assert.equal(m.averageBusySeats, 1.3);
  assert.equal(m.parallelism, 1.3);
  assert.deepEqual(m.roleMs, { dev: 80, tester: 50 });
  assert.equal(m.gateMs, 40);
  assert.equal(m.averageGateMs, 20);
  assert.equal(m.averageReviewWaitMs, 30);
  assert.equal(m.rejectRate, 1 / 3);
});

test('Khoảng trống và dữ liệu cũ an toàn; từ và đến phải hợp lệ', () => {
  const m = computeMetrics({ tickets: [{ id: 'T-1' }], from: 100, to: 200 });
  assert.equal(m.agentMs, 0);
  assert.equal(m.averageGateMs, 0);
  assert.equal(m.reviewCount, 0);
  assert.throws(() => computeMetrics({ from: 200, to: 100 }), /không hợp lệ/);
  assert.throws(() => computeMetrics({ from: 'sai', to: 100 }), /không hợp lệ/);
});

test('Cộng thời gian đang chờ review vào tổng đã tích lũy', () => {
  const m = computeMetrics({ tickets: [{ id: 'T-1', createdAt: 100, status: 'review', reviewWaitMs: 20, reviewRequestedAt: 150 }], from: 100, to: 200 });
  assert.equal(m.reviewWaitMs, 70);
  assert.equal(m.reviewCount, 1);
});

test('Khoảng đang mở không tính tương lai và chấp nhận mốc 0', (t) => {
  t.mock.method(Date, 'now', () => 200);
  const tickets = [{ id: 'T-1', createdAt: 100, status: 'review', reviewRequestedAt: 150, gates: [{ startedAt: 150 }] }];
  const m = computeMetrics({ tickets, runs: [{ ticketId: 'T-1', startedAt: 150 }], from: 100, to: 500 });
  assert.equal(m.agentMs, 50);
  assert.equal(m.gateMs, 50);
  assert.equal(m.reviewWaitMs, 50);
  assert.equal(m.wallMs, 100);
  assert.equal(m.averageBusySeats, 0.5);
  const zero = computeMetrics({ tickets: [{ id: 'T-1', status: 'review', reviewRequestedAt: 0, gates: [{ startedAt: 0, endedAt: 100 }] }], runs: [{ ticketId: 'T-1', startedAt: 0, endedAt: 100 }], to: 100 });
  assert.equal(zero.agentMs, 100);
  assert.equal(zero.wallMs, 100);
  assert.equal(zero.gateMs, 100);
  assert.equal(zero.reviewWaitMs, 100);
});

test('API metrics chỉ cho loopback; thay đổi CI cần X-HQ và giữ chế độ tự động', async () => {
  const dir = fs.mkdtempSync(path.join(process.cwd(), 'metrics-fixture-'));
  let local = false;
  const hq = createHq({ dataDir: dir, port: 0, isLoopback: () => local });
  hq.store.db.settings.autoRun = false;
  hq.store.db.tickets.push({ id: 'T-1', projectId: 'p', createdAt: 100, rejects: 1 });
  const call = (url, method = 'GET', body, headers = {}) => new Promise((resolve) => {
    const req = new PassThrough(); req.method = method; req.headers = headers;
    const res = { writeHead(code) { this.code = code; return this; }, end(data) { resolve({ code: this.code, data: data ? JSON.parse(data) : null }); } };
    hq.handle(req, res, new URL(url, 'http://localhost'));
    req.end(body === undefined ? '' : JSON.stringify(body));
  });
  try {
    // Phản hồi từ chối loopback là chuỗi thuần.
    const remote = new PassThrough(); remote.method = 'GET'; remote.headers = {};
    let status; hq.handle(remote, { writeHead(code) { status = code; return this; }, end() {} }, new URL('http://localhost/hq/api/metrics'));
    assert.equal(status, 403);
    local = true;
    assert.equal((await call('/hq/api/metrics?projectId=p&from=50&to=200')).data.rejectRate, 1);
    assert.equal((await call('/hq/api/settings', 'POST', { ciAutoPush: false })).code, 403);
    hq.store.db.settings.autoMerge = false;
    assert.equal((await call('/hq/api/settings', 'POST', { autoRun: true, autoMerge: true, ciAutoPush: 'false' }, { 'x-hq': '1' })).code, 400);
    assert.equal(hq.store.db.settings.autoRun, false);
    assert.equal(hq.store.db.settings.autoMerge, false);
    assert.equal((await call('/hq/api/settings', 'POST', { ciAutoPush: true }, { 'x-hq': '1' })).data.settings.ciAutoPush, true);
    assert.equal((await call('/hq/api/settings', 'POST', { ciAutoPush: false }, { 'x-hq': '1' })).data.settings.ciAutoPush, false);
    assert.equal((await call('/hq/api/settings', 'POST', { ciAutoPush: null }, { 'x-hq': '1' })).data.settings.ciAutoPush, undefined);
    assert.equal((await call('/hq/api/settings', 'POST', { ciAutoPush: 'false' }, { 'x-hq': '1' })).code, 400);
  } finally {
    hq.store.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
