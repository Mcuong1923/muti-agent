import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runFixture, runSimulation, simulate, simulatePreflight, workload } from '../scripts/hq-simulate.mjs';

// Mẫu độc lập với script tạo log T-169.
const preflightLog = () => Array.from({ length: 20 }, (_, i) => ({
  id: `T-${i + 1}`, checks: [3, 8, 13, 18].includes(i) ? [1, 0] : [0],
  gatePassed: true, peer: [2, 7, 12, 17].includes(i),
}));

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

test('E+C tính tự kiểm, sửa trên ghế tác giả, cổng, peer và phụ thuộc', () => {
  for (const result of Object.values(simulatePreflight(preflightLog()))) {
    assert.equal(result.preflightChecks, 24);
    assert.equal(result.preflightFixes, 4);
    assert.deepEqual(result.rejectedBy, { gate: 0, reviewer: 0, uniqueTickets: 0 });
    assert.equal(result.metrics.rejectRate, 0);
    assert.equal(result.metrics.ticketCount, 20);
    assert.equal(result.metrics.gateCount, 20);
    assert.equal(result.metrics.gateMs, 20 * 60_000);
    assert.equal(result.metrics.agentMs, 354 * 60_000);
    assert.equal(result.metrics.wallMs, result.wallMinutes * 60_000);
    assert.equal(result.metrics.averageBusySeats, 354 / result.wallMinutes);
    assert.equal(result.metrics.reviewCount, 4);
    assert.equal(result.metrics.reviewWaitMs, result.reviewWaitMinutes * 60_000);
    const doneAt = new Map();
    for (const item of result.workload) {
      const authorEvents = result.events.filter(event => event.ticketId === item.id && ['work', 'preflight-check', 'fix'].includes(event.phase));
      assert.deepEqual(authorEvents.map(event => [event.phase, event.end - event.start]), item.defect
        ? [['work', item.minutes], ['preflight-check', 1], ['fix', 3], ['preflight-check', 1]]
        : [['work', item.minutes], ['preflight-check', 1]]);
      const [work] = authorEvents;
      for (const [i, event] of authorEvents.entries()) {
        assert.equal(event.agent, work.agent);
        if (i) assert.equal(event.start, authorEvents[i - 1].end);
      }
      const gates = result.machine.filter(event => event.ticketId === item.id);
      const handoff = authorEvents.at(-1).end;
      assert.deepEqual(gates.map(({ phase, start, end }) => [phase, start, end]), [['gate', handoff, handoff + 1]]);
      const reviews = result.events.filter(event => event.ticketId === item.id && event.phase === 'review');
      assert.equal(reviews.length, Number(item.highRisk));
      for (const review of reviews) {
        assert.notEqual(review.agent, work.agent);
        assert.equal(review.ready, handoff + 1);
        assert.equal(review.end - review.start, 2);
      }
      doneAt.set(item.id, reviews[0]?.end ?? gates[0].end);
    }
    for (const item of result.workload) {
      const work = result.events.find(event => event.ticketId === item.id && event.phase === 'work');
      for (const dependency of item.dependsOn) assert.ok(work.start >= doneAt.get(dependency));
    }
    for (const event of result.events) assert.ok(event.agent >= 1 && event.agent <= 6);
    for (let seat = 1; seat <= 6; seat++) {
      const events = result.events.filter(event => event.agent === seat);
      for (let i = 1; i < events.length; i++) assert.ok(events[i].start >= events[i - 1].end);
    }
  }
});

test('QA xét phạm vi đã khóa, lấy ghế 6 khi rảnh và luôn chạy shard bản cuối', () => {
  const { lockedUi, unlockedUi } = simulatePreflight(preflightLog());
  const uiIds = new Set(lockedUi.workload.slice(0, 10).map(item => item.id));
  const doneAt = (result, inScope) => Math.max(
    ...result.events.filter(event => event.phase !== 'qa-visual' && inScope(event)).map(event => event.end),
    ...result.machine.filter(event => event.phase === 'gate' && inScope(event)).map(event => event.end),
  );
  const assertShards = (result, stage, start) => {
    const shards = result.machine.filter(event => event.phase === 'shard' && event.stage === stage);
    assert.deepEqual(shards.map(shard => [shard.shard, shard.start, shard.end]), [0, 1, 2, 3].map(id => [id, start, start + 5]));
  };
  const uiDone = doneAt(lockedUi, event => uiIds.has(event.ticketId));
  assertShards(lockedUi, 'ui', uiDone);
  assert.equal(unlockedUi.machine.filter(event => event.stage === 'ui').length, 0);
  for (const result of [lockedUi, unlockedUi]) {
    const allDone = doneAt(result, () => true);
    assertShards(result, 'final', allDone);
    const visuals = result.events.filter(event => event.phase === 'qa-visual');
    assert.equal(visuals.length, 1);
    const [visual] = visuals;
    assert.equal(visual.agent, 6);
    assert.equal(visual.end - visual.start, 10);
    assert.equal(result.wallMinutes, Math.max(allDone + 5, visual.end));
    assert.equal(visual.ready, (result === lockedUi ? uiDone : allDone) + 5);
    for (let minute = visual.ready; minute < visual.start; minute++) {
      assert.ok(result.events.some(event => event.agent === 6 && event.start <= minute && event.end > minute));
    }
  }
  const visual = lockedUi.events.find(event => event.phase === 'qa-visual');
  assert.equal(visual.start, 47);
  assert.ok(unlockedUi.events.some(event => event.phase === 'work' && event.agent === 6 && event.start === visual.start));
  assert.deepEqual([lockedUi, unlockedUi].map(result => [result.wallMinutes, result.machineMinutes, result.reviewWaitMinutes]), [[68, 60, 4], [78, 40, 4]]);

  const input = workload.map(item => item.id === 'T-1' ? { ...item, dependsOn: ['T-20'] } : item);
  const delayed = simulatePreflight(preflightLog(), input).lockedUi;
  const dependencyGate = delayed.machine.find(event => event.phase === 'gate' && event.ticketId === 'T-20');
  assert.ok(delayed.events.find(event => event.phase === 'work' && event.ticketId === 'T-1').start >= dependencyGate.end);
  assertShards(delayed, 'ui', doneAt(delayed, event => uiIds.has(event.ticketId)));
});

test('E+C dùng priority, peer và ETA kể cả vé lá, chỉ đọc lỗi khi tự kiểm kết thúc', () => {
  const input = [1, 15, 3, 15, 10, 12, 4].map((minutes, index) => ({
    id: `T-${index + 1}`, minutes, dependsOn: index === 5 ? ['T-3'] : [],
  }));
  const logFor = items => items.map(item => ({ id: item.id, checks: item.defect ? [1, 0] : [0], gatePassed: true, peer: Boolean(item.highRisk) }));
  const schedule = items => simulatePreflight(logFor(items), items).unlockedUi;
  const withDefect = input.map(item => item.id === 'T-2' ? { ...item, defect: true } : item);
  const initial = items => schedule(items).events.filter(event => event.start === 0).map(event => event.ticketId);
  assert.deepEqual(initial(input), ['T-2', 'T-3', 'T-4', 'T-5', 'T-7', 'T-1']);
  assert.deepEqual(initial(withDefect), initial(input));
  const observedBeforeFailure = items => schedule(items).events.filter(event => event.start < 16);
  assert.deepEqual(observedBeforeFailure(withDefect), observedBeforeFailure(input));

  const competing = [1, 1, 2, 10, 10, 10, 16, 10].map((minutes, index) => ({
    id: `T-${index + 1}`, minutes, highRisk: index === 0,
    dependsOn: index === 6 ? ['T-2'] : index === 7 ? ['T-1'] : [],
  }));
  const readyAtThree = items => schedule(items).events.filter(event => event.start === 3 && ['review', 'work'].includes(event.phase)).map(event => event.ticketId);
  assert.deepEqual(readyAtThree(competing), ['T-1', 'T-7']);
  assert.deepEqual(readyAtThree(competing.map(item => item.id === 'T-7' ? { ...item, priority: 1 } : item)), ['T-7', 'T-1']);
});

test('Log tự kiểm phải đủ vé, đúng danh tính, kết quả lệnh, cổng và peer', () => {
  const log = preflightLog();
  assert.throws(() => simulatePreflight({ log }), /đúng 20 vé/);
  assert.throws(() => simulatePreflight(log.slice(1)), /đúng 20 vé/);
  assert.throws(() => simulatePreflight([...log, log[0]]), /đúng 20 vé/);
  assert.throws(() => simulatePreflight([log[1], log[0], ...log.slice(2)]), /dòng 1 phải là T-1/);
  assert.throws(() => simulatePreflight([log[0], log[0], ...log.slice(2)]), /dòng 2 phải là T-2/);
  const withRow = (index, fields) => log.map((row, i) => i === index ? { ...row, ...fields } : row);
  for (const checks of [undefined, [], [0], [1], ['1', 0], [1, 0, 0]]) {
    assert.throws(() => simulatePreflight(withRow(3, { checks })), /T-4 có checks sai/);
  }
  assert.throws(() => simulatePreflight(withRow(0, { checks: [1, 0] })), /T-1 có checks sai/);
  for (const gatePassed of [undefined, false, 'true']) {
    assert.throws(() => simulatePreflight(withRow(0, { gatePassed })), /T-1 phải xác nhận gatePassed=true/);
  }
  for (const peer of [undefined, false, 1]) {
    assert.throws(() => simulatePreflight(withRow(2, { peer })), /T-3 có peer sai/);
  }
});

test('CLI --preflight xuất hai lịch và trả lỗi khi thiếu đối số hoặc JSON sai', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'hq-simulate-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'kết quả tự kiểm.json');
  const script = fileURLToPath(new URL('../scripts/hq-simulate.mjs', import.meta.url));
  const cli = (...args) => spawnSync(process.execPath, [script, '--preflight', ...args], { encoding: 'utf8' });
  writeFileSync(file, JSON.stringify(preflightLog()));
  const success = cli(file);
  assert.equal(success.status, 0, success.stderr);
  assert.deepEqual(JSON.parse(success.stdout), simulatePreflight(preflightLog()));
  assert.equal(cli().status, 1);
  assert.equal(cli(file, 'extra').status, 1);
  writeFileSync(file, '[]');
  const invalidLog = cli(file);
  assert.equal(invalidLog.status, 1);
  assert.equal(invalidLog.stdout, '');
  assert.match(invalidLog.stderr, /đúng 20 vé/);
  writeFileSync(file, '{');
  const invalidJson = cli(file);
  assert.equal(invalidJson.status, 1);
  assert.equal(invalidJson.stdout, '');
});
