// Khoảng thời gian [from, to), tất cả thời lượng tính bằng mili giây.
export function computeMetrics({ tickets = [], runs = [], projectId, parentId, from, to } = {}) {
  const now = Date.now();
  const lower = from == null || from === '' ? -Infinity : Number(from);
  const upper = to == null || to === '' ? now : Number(to);
  if (Number.isNaN(lower) || !Number.isFinite(upper) || lower >= upper) throw new Error('Khoảng thời gian không hợp lệ');
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const belongs = (ticket) => {
    if (!parentId) return true;
    const seen = new Set();
    let t = ticket;
    while (t && !seen.has(t.id)) {
      if (t.id === parentId) return true;
      seen.add(t.id); t = byId.get(t.parentId);
    }
    return false;
  };
  const selected = tickets.filter((t) => (!projectId || t.projectId === projectId) && belongs(t));
  const ids = new Set(selected.map((t) => t.id));
  const interval = (start, end) => {
    if (!Number.isFinite(start) || start < 0) return 0;
    const stop = Number.isFinite(end) && end > 0 ? end : Math.min(now, upper);
    return Math.max(0, Math.min(stop, upper, now) - Math.max(start, lower));
  };
  const matchingRuns = runs.filter((r) => ids.has(r.ticketId));
  const starts = matchingRuns.map((r) => r.startedAt).filter((v) => Number.isFinite(v) && v >= 0 && v < Math.min(upper, now));
  const ends = matchingRuns.map((r) => r.endedAt > 0 ? r.endedAt : Math.min(now, upper)).filter(Number.isFinite);
  const start = Number.isFinite(lower) ? lower : starts.length ? Math.min(...starts) : upper;
  const end = to == null || to === '' ? (ends.length ? Math.min(upper, Math.max(...ends)) : upper) : Math.min(upper, now);
  const wallMs = Math.max(0, end - start);
  const roleMs = {};
  let agentMs = 0;
  for (const run of matchingRuns) {
    const duration = interval(run.startedAt, run.endedAt);
    if (!duration) continue;
    agentMs += duration;
    const role = run.role || 'chưa rõ';
    roleMs[role] = (roleMs[role] || 0) + duration;
  }
  let gateMs = 0, gateCount = 0;
  for (const ticket of selected) for (const gate of ticket.gates || []) {
    const duration = interval(gate.startedAt, gate.endedAt);
    if (duration > 0) { gateMs += duration; gateCount++; }
  }
  // Review và trả lại là số lũy kế, nên lọc theo thời điểm tạo ticket.
  const cohort = selected.filter((t) => !Number.isFinite(t.createdAt) || (t.createdAt >= lower && t.createdAt < upper));
  const reviews = cohort.filter((t) => (Number.isFinite(t.reviewWaitMs) && t.reviewWaitMs >= 0) || (t.status === 'review' && Number.isFinite(t.reviewRequestedAt) && t.reviewRequestedAt >= 0));
  const reviewWaitMs = reviews.reduce((sum, t) => sum + (Number.isFinite(t.reviewWaitMs) && t.reviewWaitMs >= 0 ? t.reviewWaitMs : 0) + (t.status === 'review' ? interval(t.reviewRequestedAt) : 0), 0);
  const rejectedTickets = cohort.filter((t) => Number(t.rejects) > 0).length;
  return { from: Number.isFinite(lower) ? lower : null, to: upper, wallMs, agentMs,
    averageBusySeats: wallMs ? agentMs / wallMs : 0, parallelism: wallMs ? agentMs / wallMs : 0,
    roleMs, reviewWaitMs, reviewCount: reviews.length, averageReviewWaitMs: reviews.length ? reviewWaitMs / reviews.length : 0,
    ticketCount: cohort.length, rejectedTickets, rejectRate: cohort.length ? rejectedTickets / cohort.length : 0,
    gateMs, gateCount, averageGateMs: gateCount ? gateMs / gateCount : 0 };
}
