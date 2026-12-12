import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate, workload } from '../scripts/hq-simulate.mjs';

const before = simulate('before'), after = simulate('after');
test('Cùng tải 20 vé, bảy ghế và kết quả tái lập', () => {
  assert.equal(workload.length, 20);
  assert.deepEqual(before.workload, after.workload);
  assert.deepEqual(simulate('after'), after);
  assert.equal(new Set(after.workload.map(t => t.id)).size, 20);
  for (const result of [before, after]) {
    assert.equal(result.metrics.ticketCount, 20);
    for (const run of result.runs) assert.ok(run.agentId >= 0 && run.agentId < 7);
    for (let seat = 0; seat < 7; seat++) {
      const runs = result.runs.filter(r => r.agentId === seat).sort((a, b) => a.startedAt - b.startedAt);
      for (let i = 1; i < runs.length; i++) assert.ok(runs[i - 1].endedAt <= runs[i].startedAt);
    }
    for (const item of result.workload) for (const dependency of item.dependsOn) {
      const last = Math.max(...result.events.filter(e => e.ticketId === dependency && !e.phase.startsWith('qa')).map(e => e.end),
        ...result.tickets.find(t => t.id === dependency).gates.map(g => (g.endedAt - 1_000_000) / 60_000));
      assert.ok(result.events.find(e => e.ticketId === item.id && e.phase === 'work').start >= last);
    }
    const sum = result.runs.reduce((n, r) => n + r.endedAt - r.startedAt, 0);
    assert.equal(result.metrics.agentMs, sum);
    assert.equal(result.metrics.wallMs, result.wallMinutes * 60_000);
  }
});

test('Cổng bắt lỗi, review đúng người và phân biệt thời gian máy', () => {
  assert.equal(before.metrics.rejectedTickets, 4);
  assert.equal(after.metrics.rejectedTickets, 0);
  assert.equal(after.gateCaught, 4);
  assert.equal(after.metrics.gateCount, 24);
  assert.equal(after.machineMinutes, 44);
  assert.equal(before.events.filter(e => e.phase === 'review').length, 24);
  assert.equal(after.events.filter(e => e.phase === 'review').length, 4);
  for (const review of after.events.filter(e => e.phase === 'review')) {
    assert.notEqual(review.agent, 0);
    assert.notEqual(review.agent, after.events.find(e => e.ticketId === review.ticketId && e.phase === 'work').agent);
  }
});
