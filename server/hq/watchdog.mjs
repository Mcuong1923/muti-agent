// Hai đồng hồ độc lập: sự kiện CLI chỉ đặt lại ngưỡng im lặng.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const timeBoxes = { lead: 15, dev: 30, frontend: 30, devops: 30, tester: 25, review: 10 };

export function timeBox(ticket, agent, mode, settings) {
  const key = mode === 'review' || ['reviewer', 'security'].includes(agent.role) ? 'review'
    : ['cto', 'pm'].includes(agent.role) ? 'lead' : Object.hasOwn(timeBoxes, agent.role) ? agent.role : 'dev';
  return ticket.eta ? ticket.eta * 1.5 : settings?.timeBoxes?.[key] ?? timeBoxes[key];
}

export function ticketLimits(eta, accept = []) {
  if (eta != null && (!/^\d+(?:\.\d+)?$/.test(String(eta)) || !(Number(eta) > 0 && Number(eta) <= 1440))) {
    throw new Error('--eta cần số phút dương, tối đa 1440');
  }
  if (!Array.isArray(accept) || accept.length > 32 || accept.some(c => typeof c !== 'string' || !c.trim() || c.length > 2000)) {
    throw new Error('Mỗi --accept cần một lệnh nghiệm thu');
  }
  return { eta: Number(eta) || undefined, accept: [...accept] };
}

export function descendantCpu(pid, rows) {
  const children = new Map();
  for (const row of rows.trim().split(/\r?\n/)) {
    const [id, parent, cpu] = row.trim().split(/\s+/).map(Number);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push({ id, cpu });
  }
  const queue = [pid], seen = new Set(queue);
  let max = 0;
  for (const parent of queue) for (const child of children.get(parent) || []) {
    if (seen.has(child.id)) continue;
    queue.push(child.id);
    seen.add(child.id);
    max = Math.max(max, child.cpu || 0);
  }
  return max;
}

async function cpuUsage(pid) {
  const win = process.platform === 'win32';
  const args = win ? ['-NoProfile', '-NonInteractive', '-Command',
    'Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object { "$($_.IDProcess) $($_.CreatingProcessID) $($_.PercentProcessorTime)" }']
    : ['-A', '-o', 'pid=,ppid=,pcpu='];
  const { stdout } = await promisify(execFile)(win ? 'powershell.exe' : 'ps', args,
    { windowsHide: true, timeout: 5000, env: { ...process.env, LC_ALL: 'C' } });
  return descendantCpu(pid, stdout);
}

const normalize = text => String(text).trim().replace(/\s+/g, ' ').replace(/^(?:\/\S+\/)?(?:ba|z)?sh -[lc]+ (['"])(.*)\1$/, '$2').trim();
// Chỉ khóa cả CLI khi có mã lỗi HTTP/API hoặc thông báo cạn hạn mức.
const http429 = /\b(?:HTTP(?:\/[\d.]+)?(?: error| status)?|API error|status(?:[_ ]?code)?)["']?\s*[:=]?\s*["']?429\b|\b429\s+Too Many Requests\b/i;
const exhausted = /hit your [\w -]*limit|RESOURCE_EXHAUSTED|(?:quota|(?:usage|rate)[_ -]limit)[_ -](?:exceeded|reached|exhausted)|exceeded (?:your |the )?(?:current )?(?:quota|(?:usage|rate) limit)|hết hạn mức/i;
export const isQuotaError = line => http429.test(line) || exhausted.test(line);
const denial = /sandbox.*(?:denied|reject|refus|từ chối)|permission denied|operation not permitted|access denied/i;
const count = (map, key) => {
  const n = (map.get(key) || 0) + 1;
  map.set(key, n);
  return n;
};

export function monitorRun({ run, pid, idleMin, stop, warn, changed, workerPid = () => null, cpu = cpuUsage, minute = 60000 }) {
  const commands = new Map(), errors = new Map(), attempts = [], findings = [];
  let idleAt = Date.now(), denials = 0, retries = 0, sampling = false, closed = false, checkpoint = false;
  let pending = Promise.resolve(), extended = false;
  const elapsed = () => (Date.now() - run.startedAt) / minute;
  const halt = (code, reason, cause = '') => {
    if (run.stopReason || closed) return;
    run.stopReason = { code, reason, cause, at: Date.now(), minutes: elapsed() };
    stop();
  };
  const idleLimit = Math.min(idleMin || 10, 10);
  async function check() {
    const idle = (Date.now() - idleAt) / minute;
    if (closed || run.stopReason) return;
    if (!run.slow && (elapsed() >= run.timeBoxMin * .7 || idle >= 6)) {
      run.slow = { at: Date.now(), reason: idle >= 6 ? 'Im lặng 6 phút' : 'Đã dùng 70% thời gian' };
      warn(run.slow.reason);
    }
    if (elapsed() >= run.timeBoxMin) return halt('S2', 'Quá thời hạn ' + run.timeBoxMin + ' phút');
    if (idle < idleLimit || sampling || (extended && idle < 20)) return;
    if (extended) return halt('S1', 'Không có phản hồi 20 phút sau khi gia hạn vì CPU con trên 5%');
    sampling = true;
    const last = idleAt;
    let percent = 0;
    try {
      percent = await cpu(pid);
      const worker = workerPid();
      if (worker) percent = Math.max(percent, await cpu(worker));
    } catch { /* Không có bằng chứng tiến trình con đang bận. */ }
    sampling = false;
    if (idleAt !== last || closed) return;
    if (percent > 5 && idle < 20) { extended = true; return; }
    halt('S1', 'Không có phản hồi ' + idle.toFixed(1) + ' phút, CPU con ' + percent + '%');
  }
  const timer = setInterval(check, Math.max(10, Math.min(1000, minute / 5, idleLimit * minute / 3))).unref();
  function retry() {
    pending = pending.then(async () => {
      if (await changed('retry')) retries = 0;
      else if (++retries >= 3) halt('S3', 'Chạy lại 3 lần không đổi file trong scope');
    });
  }
  function diagnostic(text, infrastructure = false, denied = 0) {
    const line = normalize(text).slice(0, 600);
    if (!line) return;
    if (infrastructure && isQuotaError(line)) return halt('S4', line, 'quota');
    denials += denied || Number(denial.test(line));
    if (denials >= 2) return halt('S4', 'Sandbox từ chối ' + denials + ' lần: ' + line, 'permission');
    if (count(errors, line) >= 3) halt('S3', 'Cùng lỗi 3 lần: ' + line);
  }
  function event(e) {
    if (run.stopReason) return;
    idleAt = Date.now();
    extended = false;
    if (e.t === 'quota' && e.rejected) halt('S4', 'CLI từ chối do hết hạn mức', 'quota');
    if (e.t === 'result' && !e.ok) diagnostic(e.text, true, e.deniedCount);
    if (e.t === 'text') {
      if (findings.length >= 8) findings.shift();
      findings.push(e.text.slice(0, 1000));
    }
    if (e.t === 'tool' && e.input?.command) {
      const cmd = normalize(e.input.command);
      attempts.push({ cmd, id: e.id });
      const n = count(commands, cmd);
      if (n >= 4) halt('S3', 'Cùng lệnh 4 lần: ' + cmd.slice(0, 400));
      else if (n > 1 && !/^hq\s/.test(cmd)) retry();
    }
    if (e.t === 'toolDone') {
      const item = attempts.findLast(a => !a.result && a.id === e.id);
      if (item) Object.assign(item, { failed: e.failed, result: e.result || (e.failed ? 'Lỗi' : 'Đã kết thúc') });
      if (e.failed) diagnostic(e.error || e.result || item?.cmd || 'Lỗi công cụ');
    }
    if (e.t === 'usage') {
      const tokens = (e.usage.I || 0) + (e.usage.O || 0);
      if (tokens > 2_000_000) pending = pending.then(async () => {
        if (!checkpoint && !(await changed('start')) && !checkpoint) halt('S5', tokens + ' token, không đổi scope hay checkpoint');
      });
    }
  }
  return {
    event, attempts, findings, errors,
    checkpoint() { checkpoint = true; idleAt = Date.now(); extended = false; },
    stderr(line) {
      if (isQuotaError(line) || denial.test(line) || /error|failed|failure|fatal|lỗi/i.test(line)) diagnostic(line, true);
    },
    async close() { clearInterval(timer); await pending; closed = true; },
  };
}

export function stallMetrics(runs) {
  const stats = { b1: 0, b2: 0, reasons: {}, lostMin: 0, savedMin: 0 };
  for (const r of runs) {
    if (r.slow) stats.b1++;
    if (!r.stopReason) continue;
    const { code, minutes } = r.stopReason;
    stats.b2++;
    stats.reasons[code] = (stats.reasons[code] || 0) + 1;
    stats.lostMin += minutes;
    stats.savedMin += Math.max(0, r.timeBoxMin - minutes);
  }
  return stats;
}
