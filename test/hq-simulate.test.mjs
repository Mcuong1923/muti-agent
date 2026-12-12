import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runFixture, runSimulation, simulate } from '../scripts/hq-simulate.mjs';

test('Fixture thật, tải độc lập và bất biến lịch cả hai lượt', async () => {
  const { before, after } = await runSimulation();
  assert.notStrictEqual(before.workload, after.workload);
  const expected = Array.from({ length: 20 }, (_, i) => ({ id: `T-${i + 1}`, minutes: 12 + i % 4 * 2,
    dependsOn: i < 10 ? [] : [`T-${i - 9}`], highRisk: [2, 7, 12, 17].includes(i), defect: [3, 8, 13, 18].includes(i) }));
  for (const result of [before, after]) {
    assert.deepEqual(result.workload, expected);
    assert.equal(result.fixture.length, 20);
    for (const [i, item] of expected.entries()) {
      const agent = i % 2 ? 'antigravity' : 'codex';
      assert.deepEqual(result.fixture[i], { id: item.id, agent, content: `${agent} ${item.id}`, done: `Đã tạo ${item.id}.txt`, ok: true });
      const work = result.events.find(e => e.ticketId === item.id && e.phase === 'work');
      assert.equal(work.end - work.start, item.minutes);
      for (const dependency of item.dependsOn) {
        const last = Math.max(...result.events.filter(e => e.ticketId === dependency && !e.phase.startsWith('qa')).map(e => e.end),
          ...result.tickets.find(t => t.id === dependency).gates.map(g => (g.endedAt - 1_000_000) / 60_000));
        assert.ok(work.start >= last);
      }
    }
    assert.equal(result.metrics.ticketCount, 20);
    for (let seat = 0; seat < 7; seat++) {
      const runs = result.events.filter(r => r.agent === seat).sort((a, b) => a.start - b.start);
      for (let i = 1; i < runs.length; i++) assert.ok(runs[i - 1].end <= runs[i].start);
    }
    for (const event of result.events) {
      assert.ok(event.agent >= 0 && event.agent < 7);
      if (event.phase === 'review') {
        const item = expected.find(x => x.id === event.ticketId);
        const author = result.events.find(x => x.ticketId === event.ticketId && x.phase === 'work').agent;
        assert.ok(result.mode === 'before' ? event.agent === 0 : item.highRisk && event.agent !== 0 && event.agent !== author);
      }
      // Việc đã sẵn sàng không được chờ khi có ghế phù hợp rảnh.
      if (event.start > event.ready) {
        const author = result.events.find(x => x.ticketId === event.ticketId && x.phase === 'work').agent;
        const index = expected.findIndex(x => x.id === event.ticketId);
        const eligible = event.phase === 'review' ? (result.mode === 'before' ? [0] : [1, 2, 3, 4, 5, 6].filter(x => x !== author))
          : event.phase === 'fix' ? [author] : event.phase.startsWith('qa-') ? [6]
            : result.mode === 'before' ? [1 + index % 5] : [1, 2, 3, 4, 5, 6];
        for (let time = event.ready; time < event.start; time++) {
          assert.ok(eligible.every(id => result.events.some(x => x.agent === id && x.start <= time && x.end > time)), `${event.ticketId} chờ dù có ghế rảnh lúc ${time}`);
        }
      }
    }
    const waits = result.events.filter(e => e.phase === 'review').reduce((sum, e) => sum + e.start - e.ready, 0);
    assert.equal(result.reviewWaitMinutes, waits);
    assert.equal(result.metrics.reviewWaitMs, waits * 60_000);
    assert.equal(result.metrics.agentMs, result.runs.reduce((n, r) => n + r.endedAt - r.startedAt, 0));
    assert.equal(result.metrics.wallMs, result.wallMinutes * 60_000);
    assert.deepEqual(simulate(result.mode, structuredClone(expected), structuredClone(result.fixture)), result);
  }
  assert.equal(before.metrics.rejectedTickets, 4);
  assert.equal(after.metrics.rejectedTickets, 0);
  assert.equal(after.gateCaught, 4);
  assert.equal(after.metrics.gateCount, 24);
  assert.equal(after.machineMinutes, 44);
  assert.equal(before.events.filter(e => e.phase === 'review').length, 24);
  assert.equal(after.events.filter(e => e.phase === 'review').length, 4);
  assert.throws(() => simulate('after', expected, []), /fixture/);
});

test('Fixture thất bại phải báo lỗi, không tạo kết quả giả', async () => {
  await assert.rejects(runFixture('before', [{ id: 'T-invalid', minutes: 12, dependsOn: [], highRisk: false, defect: false }]), /Fixture.*thất bại/);
});
