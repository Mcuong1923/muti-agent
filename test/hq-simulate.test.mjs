import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runFixture, runSimulation, simulate } from '../scripts/hq-simulate.mjs';

test('Fixture thật, tải độc lập và bất biến lịch cả hai lượt', async () => {
  const { before, afterFifo, after } = await runSimulation();
  assert.notStrictEqual(before.workload, after.workload);
  const expected = Array.from({ length: 20 }, (_, i) => ({ id: `T-${i + 1}`, minutes: 12 + i % 4 * 2,
    dependsOn: i < 10 ? [] : [`T-${i - 9}`], highRisk: [2, 7, 12, 17].includes(i), defect: [3, 8, 13, 18].includes(i) }));
  for (const result of [before, afterFifo, after]) {
    assert.deepEqual(result.workload, expected);
    assert.equal(result.fixture.length, 20);
    for (const [i, item] of expected.entries()) {
      const agent = i % 2 ? 'antigravity' : 'codex';
      assert.deepEqual(result.fixture[i], { id: item.id, agent, content: `${agent} ${item.id}`, done: `Đã tạo ${item.id}.txt`, ok: true });
      const ticket = result.tickets[i];
      const work = result.events.find(e => e.ticketId === item.id && e.phase === 'work');
      assert.equal(work.end - work.start, item.minutes);
      assert.equal(ticket.rejects, Number(item.defect));
      assert.deepEqual(ticket.gates.map(g => g.ok), result.mode === 'before' ? [] : item.defect ? [false, true] : [true]);
      for (const gate of ticket.gates) assert.equal(gate.endedAt - gate.startedAt, 60_000);
      const fixes = result.events.filter(e => e.ticketId === item.id && e.phase === 'fix');
      assert.equal(fixes.length, Number(item.defect));
      for (const fix of fixes) {
        assert.equal(fix.agent, work.agent);
        assert.equal(fix.end - fix.start, 3);
        const returnedAt = result.mode === 'before' ? result.events.find(e => e.ticketId === item.id && e.phase === 'review').end
          : (ticket.gates[0].endedAt - 1_000_000) / 60_000;
        assert.equal(fix.ready, returnedAt);
      }
      for (const dependency of item.dependsOn) {
        const last = Math.max(...result.events.filter(e => e.ticketId === dependency && !e.phase.startsWith('qa')).map(e => e.end),
          ...result.tickets.find(t => t.id === dependency).gates.map(g => (g.endedAt - 1_000_000) / 60_000));
        assert.ok(work.start >= last);
      }
    }
    assert.equal(result.metrics.ticketCount, 20);
    assert.equal(result.metrics.rejectedTickets, 4);
    assert.equal(result.metrics.rejectRate, 0.2);
    for (let seat = 0; seat < 7; seat++) {
      const runs = result.events.filter(r => r.agent === seat).sort((a, b) => a.start - b.start);
      for (let i = 1; i < runs.length; i++) assert.ok(runs[i - 1].end <= runs[i].start);
    }
    for (const event of result.events) {
      assert.ok(event.agent >= 0 && event.agent < 7);
      if (event.phase === 'review') {
        assert.equal(event.end - event.start, 2);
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
  assert.deepEqual(before.rejectedBy, { gate: 0, reviewer: 4, uniqueTickets: 4 });
  assert.equal(before.events.filter(e => e.phase === 'review').length, 24);
  assert.equal(before.events.filter(e => e.phase === 'qa-manual' && e.end - e.start === 2).length, 20);
  for (const result of [afterFifo, after]) {
    assert.deepEqual(result.rejectedBy, { gate: 4, reviewer: 0, uniqueTickets: 4 });
    assert.equal(result.gateCaught, 4);
    assert.equal(result.metrics.gateCount, 24);
    assert.equal(result.machineMinutes, 44);
    assert.equal(result.events.filter(e => e.phase === 'review').length, 4);
    const finalTicketEnd = Math.max(...result.events.filter(e => !e.phase.startsWith('qa')).map(e => e.end),
      ...result.machine.filter(e => e.phase === 'gate').map(e => e.end));
    const shards = result.machine.filter(e => e.phase === 'shard');
    assert.deepEqual(shards.map(({ shard, start, end }) => [shard, start, end]),
      [0, 1, 2, 3].map(shard => [shard, finalTicketEnd, finalTicketEnd + 5]));
    assert.deepEqual(result.events.filter(e => e.phase.startsWith('qa')).map(({ start, end }) => [start, end]),
      [[finalTicketEnd + 5, finalTicketEnd + 15]]);
  }
  assert.deepEqual([before, afterFifo, after].map(r => [r.wallMinutes, r.metrics.agentMs / 60_000, r.reviewWaitMinutes]),
    [[115, 400, 31], [84, 330, 18], [84, 330, 8]]);
  assert.throws(() => simulate('after', expected, []), /fixture/);
});

test('Peer cùng priority lấy ghế trước vé mới, vé priority cao hơn vẫn được giao trước', () => {
  const input = [1, 1, 2, 10, 10, 10, 10, 10, 4, 6].map((minutes, index) => ({
    id: `T-${index + 1}`, minutes, highRisk: index === 0, dependsOn: index === 8 ? ['T-2'] : index === 9 ? ['T-1'] : [],
  }));
  const fixture = input.map(({ id }) => ({ id, ok: true }));
  const [peerFirst, workFirst] = [0, 1].map(priority => simulate('after',
    input.map(item => item.id === 'T-9' ? { ...item, priority } : item), fixture));
  const competingStarts = result => ['review', 'work'].map(phase => {
    const ticketId = phase === 'review' ? 'T-1' : 'T-9';
    const { ready, start } = result.events.find(event => event.ticketId === ticketId && event.phase === phase);
    assert.equal(ready, 2);
    return start;
  });
  assert.deepEqual(competingStarts(peerFirst), [2, 4]);
  assert.deepEqual(competingStarts(workFirst), [6, 2]);
});

test('Giao vé mở nhánh dài theo ETA đã biết, kể cả phụ thuộc gián tiếp', () => {
  const input = [
    ['T-1', 100, []], ['T-2', 10, []], ['T-3', 1, []],
    ['T-4', 3, ['T-3']], ['T-5', 20, ['T-4']], ['T-6', 1, ['T-2']],
  ].map(([id, minutes, dependsOn]) => ({ id, minutes, dependsOn }));
  const fixture = input.map(({ id }) => ({ id, ok: true }));
  for (const defect of [false, true]) {
    const result = simulate('after', input.map(item => ({ ...item, defect })), fixture);
    assert.deepEqual(result.events.filter(e => e.phase === 'work' && e.start === 0).map(e => e.ticketId), ['T-3', 'T-2', 'T-1']);
  }
});

test('Fixture thất bại phải báo lỗi, không tạo kết quả giả', async () => {
  await assert.rejects(runFixture('before', [{ id: 'T-invalid', minutes: 12, dependsOn: [], highRisk: false, defect: false }]), /Fixture.*thất bại/);
});
