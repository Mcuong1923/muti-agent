import { pathToFileURL } from 'node:url';
import { computeMetrics } from '../server/hq/metrics.mjs';

const MINUTE = 60_000, EPOCH = 1_000_000;
export const workload = Array.from({ length: 20 }, (_, i) => ({
  id: `T-${i + 1}`, minutes: 12 + (i % 4) * 2,
  dependsOn: i >= 10 ? [`T-${i - 9}`] : [],
  highRisk: [2, 7, 12, 17].includes(i), defect: [3, 8, 13, 18].includes(i),
}));

// Fake-agent theo đồng hồ logic, không khởi chạy CLI hoặc engine thật.
export function simulate(mode, input = workload) {
  if (!['before', 'after'].includes(mode)) throw new Error('Chính sách không hợp lệ');
  const seats = Array.from({ length: 7 }, (_, id) => ({ id, free: 0 }));
  const tickets = [], runs = [], events = [], completed = new Map();
  let machineMinutes = 0, reviewExecutionMinutes = 0, reviewWaitMinutes = 0, gateCaught = 0;
  const stamp = minute => EPOCH + minute * MINUTE;
  function agent(ticketId, role, ready, duration, eligible, phase) {
    const selected = eligible.map(id => seats[id]).sort((a, b) => Math.max(a.free, ready) - Math.max(b.free, ready) || a.id - b.id)[0];
    const start = Math.max(ready, selected.free), end = start + duration;
    selected.free = end;
    runs.push({ ticketId, role, agentId: selected.id, phase, startedAt: stamp(start), endedAt: stamp(end) });
    events.push({ ticketId, phase, agent: selected.id, ready, start, end });
    return { start, end, agent: selected.id };
  }
  for (const [index, item] of input.entries()) {
    const dependencyEnds = item.dependsOn.map(id => {
      if (!completed.has(id)) throw new Error(`Phụ thuộc chưa có: ${id}`);
      return completed.get(id);
    });
    const ready = Math.max(0, ...dependencyEnds);
    const workers = mode === 'before' ? [1 + index % 5] : [1, 2, 3, 4, 5, 6];
    const work = agent(item.id, 'dev', ready, item.minutes, workers, 'work');
    let end = work.end, reviewWait = 0, rejects = 0;
    const gates = [];
    if (mode === 'after') {
      const gate = () => { gates.push({ startedAt: stamp(end), endedAt: stamp(end + 1) }); machineMinutes++; end++; };
      gate();
      if (item.defect) {
        gateCaught++;
        end = agent(item.id, 'dev', end, 3, [work.agent], 'fix').end;
        gate();
      }
      if (item.highRisk) {
        const peer = agent(item.id, 'reviewer', end, 2, [1, 2, 3, 4, 5, 6].filter(id => id !== work.agent), 'review');
        reviewWait += peer.start - end; reviewExecutionMinutes += 2; end = peer.end;
      }
    } else {
      const review = () => {
        const r = agent(item.id, 'lead', end, 2, [0], 'review');
        reviewWait += r.start - end; reviewExecutionMinutes += 2; end = r.end;
      };
      review();
      if (item.defect) {
        rejects++;
        end = agent(item.id, 'dev', end, 3, [work.agent], 'fix').end;
        review();
      }
    }
    reviewWaitMinutes += reviewWait;
    completed.set(item.id, end);
    tickets.push({ id: item.id, createdAt: EPOCH, status: 'done', rejects, gates,
      ...(mode === 'before' || item.highRisk ? { reviewWaitMs: reviewWait * MINUTE } : {}) });
  }
  let qaStart = Math.max(...completed.values());
  if (mode === 'before') {
    for (const item of input) qaStart = agent(item.id, 'tester', qaStart, 2, [6], 'qa-manual').end;
  } else {
    machineMinutes += 20; // Bốn shard đồng thời, mỗi shard năm phút máy.
    qaStart += 5;
    qaStart = agent(input[0].id, 'tester', qaStart, 10, [6], 'qa-visual').end;
  }
  const metrics = computeMetrics({ tickets, runs, from: EPOCH, to: stamp(qaStart) });
  return { mode, workload: input, tickets, runs, events, wallMinutes: qaStart, machineMinutes,
    reviewWaitMinutes, reviewExecutionMinutes, gateCaught, metrics };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify({ before: simulate('before'), after: simulate('after') }, null, 2));
}
