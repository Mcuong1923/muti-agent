import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { computeMetrics } from '../server/hq/metrics.mjs';
import { writeFakeAgent } from '../test/fake-agent.mjs';

const MINUTE = 60_000, EPOCH = 1_000_000;
const WORK_SEATS = [1, 2, 3, 4, 5, 6];
const UI_TICKET_COUNT = 10;
export const workload = Array.from({ length: 20 }, (_, i) => ({
  id: `T-${i + 1}`, minutes: 12 + (i % 4) * 2,
  dependsOn: i >= 10 ? [`T-${i - 9}`] : [],
  highRisk: [2, 7, 12, 17].includes(i), defect: [3, 8, 13, 18].includes(i),
}));

// Fixture không dùng server đang chạy: chỉ chấp nhận hq done với token riêng mỗi vé.
export async function runFixture(mode, input = workload) {
  if (!['before', 'after'].includes(mode)) throw new Error('Chính sách không hợp lệ');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'simulation-fixture-'));
  const passes = new Map(), done = new Map();
  const server = http.createServer(async (req, res) => {
    const id = passes.get(req.headers['x-hq-pass']);
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      const value = JSON.parse(body);
      if (req.url !== '/hq/agent/done' || req.method !== 'POST' || !id || done.has(id) || value.text !== `Đã tạo ${id}.txt`) throw new Error('hq done không hợp lệ');
      done.set(id, value.text);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, out: 'OK' }));
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, error: 'Phiên fixture không hợp lệ' }));
    }
  });
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    const fake = writeFakeAgent(dir);
    const results = [];
    // Tuần tự hóa fixture thực: đồng hồ logic bên dưới mới quyết định thời gian.
    for (const [index, item] of input.entries()) {
      const cwd = path.join(dir, `${mode}-${item.id}`);
      await fs.mkdir(cwd);
      const agent = index % 2 ? 'antigravity' : 'codex';
      const pass = `${mode}-${item.id}`;
      passes.set(pass, item.id);
      const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('HQ_') && key !== 'FAKE_HQ_CHECK_SHIM'));
      Object.assign(env, { FAKE_HQ_ROOT: dir, HQ_AGENT: agent, HQ_TICKET: item.id,
        HQ_URL: `http://127.0.0.1:${server.address().port}`, HQ_RUN_PASS: pass });
      const args = agent === 'codex' ? ['exec'] : ['--input-format', 'stream-json'];
      const output = await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [fake, ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], timeout: 20_000 });
        let stdout = '', stderr = '';
        child.stdout.on('data', data => { stdout += data; });
        child.stderr.on('data', data => { stderr += data; });
        child.on('error', reject);
        child.on('close', code => code === 0 ? resolve(stdout) : reject(new Error(`Fixture ${mode}/${item.id} thất bại (${code}): ${stderr}`)));
        const prompt = `Việc của bạn: ${item.id}`;
        child.stdin.end(agent === 'codex' ? prompt : `${JSON.stringify({ message: { content: prompt } })}\n`);
      });
      const content = await fs.readFile(path.join(cwd, `${item.id}.txt`), 'utf8');
      if (content !== `${agent} ${item.id}\n` || !done.has(item.id)) throw new Error(`Fixture ${mode}/${item.id} sai tệp hoặc thiếu done`);
      const frames = output.trim().split('\n').map(line => JSON.parse(line));
      if (!frames.some(frame => frame.type === 'turn.completed' || frame.event === 'result')) throw new Error(`Fixture ${mode}/${item.id} thiếu frame hoàn tất`);
      results.push({ id: item.id, agent, content: content.trim(), done: done.get(item.id), ok: true });
    }
    return results;
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
}

// ETA của nhánh dài nhất theo đồ thị đã biết khi giao vé.
function branchEtas(input, includeLeaves) {
  const dependents = new Map(input.map(item => [item.id, []]));
  for (const item of input) for (const id of item.dependsOn) dependents.get(id).push(item);
  const eta = new Map();
  const visiting = new Set();
  function estimate(item) {
    if (eta.has(item.id)) return eta.get(item.id);
    if (visiting.has(item.id)) throw new Error('Lịch bị kẹt: phụ thuộc có vòng lặp');
    visiting.add(item.id);
    const next = dependents.get(item.id);
    const minutes = next.length ? item.minutes + Math.max(...next.map(estimate)) : item.minutes;
    visiting.delete(item.id);
    eta.set(item.id, minutes);
    return minutes;
  }
  return new Map(input.map(item => [item.id, includeLeaves || dependents.get(item.id).length ? estimate(item) : 0]));
}

function schedule(mode, input, fixture) {
  const ids = new Set(input.map(item => item.id));
  if (!input.length || ids.size !== input.length || input.some(item => item.dependsOn.some(id => !ids.has(id)))) throw new Error('Tải hoặc phụ thuộc không hợp lệ');
  const before = mode === 'before';
  const uiLocked = mode === 'preflight-locked';
  const preflight = uiLocked || mode === 'preflight-unlocked';
  const etas = mode === 'after' || preflight ? branchEtas(input, preflight) : null;
  const states = input.map((item, index) => ({ item, index, priority: Number(item.priority) || 0,
    phase: 'waiting', ready: 0, author: null, done: null, reviewWait: 0, rejects: 0, reviewerRejects: 0, gates: [] }));
  const byId = new Map(states.map(state => [state.item.id, state]));
  const uiStates = uiLocked ? states.slice(0, UI_TICKET_COUNT) : [];
  // Gắn lượt QA của cả đợt với một vé để computeMetrics tính vào phút tester.
  const visual = { item: input[0], phase: 'waiting' };
  const seats = Array.from({ length: 7 }, (_, id) => ({ id, job: null }));
  const runs = [], events = [], machine = [];
  let now = 0, reviewExecutionMinutes = 0, qaStarted = false, qaDone = false;
  let uiShardsEnd, finalShardsEnd;
  const stamp = minute => EPOCH + minute * MINUTE;
  function finish(state) { state.phase = 'done'; state.done = now; }
  function transition(state, phase) {
    state.phase = phase; state.ready = now;
  }
  function startGate(state) {
    state.phase = 'gating';
    state.gates.push({ startedAt: stamp(now), endedAt: stamp(now + 1), ok: null });
    machine.push({ ticketId: state.item.id, phase: 'gate', start: now, end: now + 1 });
  }
  function startShards(stage) {
    const end = now + 5;
    for (let shard = 0; shard < 4; shard++) {
      machine.push({ ticketId: null, phase: 'shard', shard, start: now, end, ...(stage ? { stage } : {}) });
    }
    return end;
  }
  function afterWork(state, seat) {
    if (preflight) {
      transition(state, 'preflight-check');
      start(state, seat, 'preflight-check', 1, 'dev');
    } else if (before) transition(state, 'review');
    else startGate(state);
  }
  function start(state, seat, phase, duration, role) {
    if (phase === 'work') state.author = seat.id;
    if (phase === 'review') { state.reviewWait += now - state.ready; reviewExecutionMinutes += duration; }
    seat.job = { state, phase, end: now + duration };
    events.push({ ticketId: state.item.id, phase, agent: seat.id, ready: state.ready, start: now, end: now + duration });
    runs.push({ ticketId: state.item.id, role, agentId: seat.id, phase, startedAt: stamp(now), endedAt: stamp(now + duration) });
    state.phase = 'running';
  }
  function compareReady(a, b) {
    if (etas) {
      const priority = b.priority - a.priority;
      const peer = Number(b.phase === 'review') - Number(a.phase === 'review');
      const aEta = a.phase === 'work' ? etas.get(a.item.id) : 0;
      const bEta = b.phase === 'work' ? etas.get(b.item.id) : 0;
      if (priority || peer || bEta !== aEta) return priority || peer || bEta - aEta;
    }
    return preflight ? a.index - b.index : a.ready - b.ready || a.index - b.index;
  }
  while (!qaDone) {
    for (const seat of seats) if (seat.job?.end === now) {
      const { state, phase } = seat.job; seat.job = null;
      if (phase === 'work' || phase === 'fix') afterWork(state, seat);
      else if (phase === 'preflight-check') {
        // Chỉ đọc kết quả lệnh sau khi phút tự kiểm đã chạy hết.
        const checkIndex = state.checkIndex ?? 0;
        if (fixture[state.index].checks[checkIndex] === 0) startGate(state);
        else {
          state.checkIndex = checkIndex + 1;
          transition(state, 'fix');
          start(state, seat, 'fix', 3, 'dev');
        }
      } else if (phase === 'review') {
        if (before && state.item.defect && !state.rejects) {
          state.rejects++;
          state.reviewerRejects++;
          transition(state, 'fix');
        } else finish(state);
      } else if (phase === 'qa-manual') {
        state.phase = 'qa-done';
      } else if (phase === 'qa-visual') {
        if (preflight) state.phase = 'qa-done';
        else qaDone = true;
      }
    }
    for (const state of states) if (state.phase === 'gating' && state.gates.at(-1).endedAt === stamp(now)) {
      const gate = state.gates.at(-1);
      gate.ok = preflight ? fixture[state.index].gatePassed : !state.item.defect || state.rejects > 0;
      if (!gate.ok) {
        state.rejects++;
        transition(state, 'fix');
      } else if (preflight ? fixture[state.index].peer : state.item.highRisk) transition(state, 'review');
      else finish(state);
    }
    for (const state of states) if (state.phase === 'waiting' && state.item.dependsOn.every(id => byId.get(id).done !== null)) transition(state, 'work');
    if (uiLocked && uiShardsEnd === undefined && uiStates.every(state => state.phase === 'done')) uiShardsEnd = startShards('ui');
    if (!qaStarted && states.every(s => s.phase === 'done')) {
      qaStarted = true;
      if (before) for (const state of states) transition(state, 'qa-manual');
      else {
        finalShardsEnd = startShards(preflight ? 'final' : undefined);
        if (!preflight) states[0].phase = 'qa-shards';
      }
    }
    if (preflight) {
      const visualReady = uiLocked ? uiShardsEnd : finalShardsEnd;
      if (visualReady !== undefined && visualReady <= now && visual.phase === 'waiting' && !seats[6].job) {
        visual.ready = visualReady;
        start(visual, seats[6], 'qa-visual', 10, 'tester');
      }
      qaDone = visual.phase === 'qa-done' && finalShardsEnd !== undefined && finalShardsEnd <= now;
    }
    if (!preflight && states[0].phase === 'qa-shards' && finalShardsEnd <= now) transition(states[0], 'qa-visual');
    if (qaStarted && before && states.every(s => s.phase === 'qa-done')) qaDone = true;
    if (qaDone) break;
    const ready = states.filter(s => ['work', 'fix', 'review', 'qa-manual', 'qa-visual'].includes(s.phase)).sort(compareReady);
    for (const state of ready) {
      const phase = state.phase;
      let eligible;
      if (phase === 'qa-manual' || phase === 'qa-visual') eligible = [6];
      else if (phase === 'fix') eligible = [state.author];
      else if (phase === 'review') eligible = before ? [0] : WORK_SEATS.filter(id => id !== state.author);
      else eligible = before ? [1 + state.index % 5] : WORK_SEATS;
      const seat = eligible.map(id => seats[id]).find(s => !s.job);
      if (!seat) continue;
      const duration = phase === 'work' ? state.item.minutes : phase === 'fix' ? 3 : phase === 'qa-visual' ? 10 : 2;
      const role = phase === 'review' ? (before ? 'lead' : 'reviewer') : phase.startsWith('qa-') ? 'tester' : 'dev';
      start(state, seat, phase, duration, role);
    }
    const future = [...seats.filter(s => s.job).map(s => s.job.end), ...states.filter(s => s.phase === 'gating').map(s => (s.gates.at(-1).endedAt - EPOCH) / MINUTE),
      uiShardsEnd, finalShardsEnd].filter(t => t > now);
    if (!future.length) throw new Error('Lịch bị kẹt: phụ thuộc không hợp lệ hoặc không có ghế');
    now = Math.min(...future);
  }
  const tickets = states.map(s => ({ id: s.item.id, createdAt: EPOCH, status: 'done', rejects: s.rejects, gates: s.gates,
    ...(before || s.item.highRisk ? { reviewWaitMs: s.reviewWait * MINUTE } : {}) }));
  const metrics = computeMetrics({ tickets, runs, from: EPOCH, to: stamp(now) });
  const gateCaught = tickets.filter(ticket => ticket.gates.some(gate => gate.ok === false)).length;
  const rejectedBy = {
    gate: gateCaught,
    reviewer: states.filter(state => state.reviewerRejects > 0).length,
    uniqueTickets: metrics.rejectedTickets,
  };
  return { mode, workload: structuredClone(input), fixture, tickets, runs, events, machine, wallMinutes: now,
    machineMinutes: machine.reduce((sum, m) => sum + m.end - m.start, 0),
    reviewWaitMinutes: states.reduce((sum, s) => sum + s.reviewWait, 0), reviewExecutionMinutes, gateCaught, rejectedBy, metrics,
    ...(preflight ? { preflightChecks: events.filter(event => event.phase === 'preflight-check').length,
      preflightFixes: events.filter(event => event.phase === 'fix').length } : {}) };
}

// Lịch sự kiện: chỉ giao việc đã sẵn sàng cho ghế đang rảnh tại thời điểm đó.
export function simulate(mode, input = workload, fixture = []) {
  if (!['before', 'after-fifo', 'after'].includes(mode)) throw new Error('Chính sách không hợp lệ');
  if (fixture.length !== input.length || input.some((x, i) => fixture[i]?.id !== x.id || fixture[i]?.ok !== true)) throw new Error('Thiếu kết quả fixture cho từng vé');
  return schedule(mode, input, fixture);
}

export function simulatePreflight(log, input = workload) {
  if (!Array.isArray(log) || log.length !== input.length) throw new Error(`Log tự kiểm phải có đúng ${input.length} vé`);
  for (const [index, item] of input.entries()) {
    const row = log[index];
    if (row?.id !== item.id) throw new Error(`Log tự kiểm dòng ${index + 1} phải là ${item.id}`);
    const expected = item.defect ? [1, 0] : [0];
    if (!Array.isArray(row.checks) || row.checks.length !== expected.length || expected.some((code, i) => row.checks[i] !== code)) {
      throw new Error(`Log tự kiểm ${item.id} có checks sai với tải gốc`);
    }
    if (row.gatePassed !== true) throw new Error(`Log tự kiểm ${item.id} phải xác nhận gatePassed=true sau bàn giao`);
    if (row.peer !== Boolean(item.highRisk)) throw new Error(`Log tự kiểm ${item.id} có peer sai với rủi ro của vé`);
  }
  return { lockedUi: schedule('preflight-locked', input, log), unlockedUi: schedule('preflight-unlocked', input, log) };
}

export async function runSimulation(input = workload) {
  const before = simulate('before', input, await runFixture('before', input));
  const fixture = await runFixture('after', input);
  const afterFifo = simulate('after-fifo', input, fixture);
  const after = simulate('after', input, fixture);
  return { before, afterFifo, after };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    let result;
    if (!args.length) result = await runSimulation();
    else {
      if (args.length !== 2 || args[0] !== '--preflight') throw new Error('Cách dùng: node scripts/hq-simulate.mjs [--preflight <file.json>]');
      const log = JSON.parse(await fs.readFile(args[1], 'utf8'));
      result = simulatePreflight(log);
    }
    console.log(JSON.stringify(result, null, 2));
  } catch (error) { console.error(error.stack || error); process.exitCode = 1; }
}
