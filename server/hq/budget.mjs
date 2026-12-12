// Ngân sách token của Hypexus: hạn mức của 3 tài khoản CLI (Claude Code, Codex, Antigravity) đọc từ văn phòng,
// thứ tự ưu tiên khi chia việc (mặc định Codex → Antigravity → Claude: Codex là gói Pro, dư token nhất), và "Nhóm dự phòng"
// tự nhận việc thay khi tài khoản của người đang làm hết hạn mức.
//
// Các agent dùng chung hạn mức theo CLI. Riêng Antigravity có hai nhóm độc lập: Gemini và Claude/GPT.
import { randomUUID } from 'node:crypto';
import { ROLES, KINDS, defaultPerms } from './roles.mjs';

export const KIND_ORDER = ['codex', 'agy', 'claude'];
export const OUT_PCT = 97;     // từ mức này coi như hết (tránh bắt đầu một lượt rồi lỗi giữa chừng)
export const TIGHT_PCT = 85;   // từ mức này hạn chế giao việc nặng
const SESSION = /^(session|five)/i;
const AGY_LABELS = { 'agy:gemini': 'Antigravity (Gemini)', 'agy:claude': 'Antigravity (Claude+GPT)' };

export function quotaPool(agent) {
  if (agent.kind !== 'agy') return agent.kind;
  return /^(claude|gpt)-/i.test(agent.model || '') ? 'agy:claude' : 'agy:gemini';
}

function rowPool(row) {
  for (const name of [row?.label, row?.key]) {
    if (/gemini/i.test(name)) return 'agy:gemini';
    if (/claude|gpt/i.test(name)) return 'agy:claude';
  }
}

const currentAccount = (tool) => tool?.now != null && Array.isArray(tool.list)
  ? tool.list.find((account) => account?.id === tool.now) : null;
const live = (w, now) => w && (typeof w.pct === 'number' || (typeof w.pct === 'string' && w.pct.trim()))
  && Number.isFinite(Number(w.pct)) && (!w.resetsAt || w.resetsAt > now);

/** Chuẩn hóa hạn mức của văn phòng theo nhóm model, giữ hàng agy tổng hợp cho thẻ tài khoản. */
export function normalizeUsage(raw, now = Date.now()) {
  const out = {};
  const pack = (kind, windows, extra = {}) => {
    const ws = (Array.isArray(windows) ? windows : []).filter((w) => live(w, now)).map((w) => ({ label: w.label || (SESSION.test(w.key || '') ? '5 giờ' : w.key === 'weekly' ? 'Tuần' : w.key || ''), pct: Math.max(0, Math.min(100, Number(w.pct))), resetsAt: w.resetsAt || null }));
    const top = ws.reduce((a, w) => (!a || w.pct > a.pct ? w : a), null);
    const until = ws.reduce((end, w) => w.pct >= OUT_PCT ? Math.max(end, w.resetsAt || now + 60 * 60e3) : end, extra.until || 0);
    out[kind] = { kind, label: AGY_LABELS[kind] || KINDS[kind]?.label || kind, windows: ws, pct: top?.pct ?? null, resetsAt: top?.resetsAt || null, account: extra.account || '', known: ws.length > 0 || until > now, until: until > now ? until : 0 };
  };
  const c = raw?.claude;
  const claudeWins = Array.isArray(c?.windows) && c.windows.length ? c.windows : [c?.five && { ...c.five, key: 'session' }, c?.seven && { ...c.seven, key: 'weekly' }].filter(Boolean);
  pack('claude', claudeWins, { until: c?.until || 0, account: c?.label || '' });
  const cx = currentAccount(raw?.ai?.codex);
  pack('codex', cx?.windows, { until: cx?.until, account: cx?.label || cx?.email });
  const ag = currentAccount(raw?.ai?.ag);
  const rows = Array.isArray(ag?.rows) ? ag.rows : [];
  const account = ag?.label || ag?.email;
  for (const pool of Object.keys(AGY_LABELS)) {
    pack(pool, rows.filter(row => rowPool(row) === pool), { account });
  }
  // ag.until chỉ áp dụng cho model đang chọn trong IDE. Cả tài khoản cạn khi cả hai nhóm cùng cạn.
  pack('agy', rows, { account });
  out.agy.until = Math.min(out['agy:gemini'].until, out['agy:claude'].until);
  return out;
}

function outUntil(usage, outMarks, pool) {
  if (usage?.[pool]?.profiled) return usage[pool].until;
  const legacy = pool.startsWith('agy:') ? outMarks?.agy : 0;
  return Math.max(usage?.[pool]?.until || 0, outMarks?.[pool] || 0, legacy || 0);
}

/** Chấp nhận agent để tra đúng nhóm model, hoặc khóa hạn mức để đọc trực tiếp. */
export function isOut(usage, outMarks, agent, now = Date.now()) {
  const pool = typeof agent === 'string' ? agent : quotaPool(agent);
  return Boolean(usage?.[pool]?.unavailable) || outUntil(usage, outMarks, pool) > now;
}

// Chỉ giữ số liệu cần cho lịch. Email, đường dẫn và nhãn tùy ý từ CLI không vào DB/prompt.
export function accountBudgets({ id, kind, enabled, loggedIn, maxConcurrent }, reading, now) {
  const windows = (reading?.windows || []).filter(w => live(w, now));
  const capacity = enabled && loggedIn ? maxConcurrent : 0;
  const pools = kind === 'agy' ? Object.keys(AGY_LABELS) : [kind];
  return pools.map(pool => {
    // Mỗi họ có đồng hồ riêng. Giữ ID thật để dùng chung số chỗ chạy của profile.
    const selected = kind === 'agy' ? windows.filter(w => rowPool(w) === pool) : windows;
    const top = selected.reduce((a, w) => !a || Number(w.pct) > Number(a.pct) ? w : a, null);
    const until = selected.reduce((end, w) => w.pct >= OUT_PCT
      ? Math.max(end, w.resetsAt || now + 3600_000) : end, kind === 'agy' ? 0 : reading?.until || 0);
    const markKey = kind === 'agy' ? id + ':' + pool : id;
    return { id, pool, markKey, capacity,
      pct: top ? Math.max(0, Math.min(100, Number(top.pct))) : null, resetsAt: top?.resetsAt || 0, until };
  });
}

export function accountReset(account, marks) {
  const mark = marks?.[account.markKey];
  const legacy = marks?.[account.id];
  return Math.max(account.until, Number.isFinite(mark) ? mark : 0, Number.isFinite(legacy) ? legacy : 0);
}

// Lịch đã xếp các profile theo phần trăm sử dụng tăng dần.
export function profileLimits(accounts, marks, now) {
  const reset = a => accountReset(a, marks);
  const active = accounts.filter(a => a.capacity > 0);
  const best = active.find(a => reset(a) <= now);
  return { profiled: true, unavailable: !active.length, known: !best || best.pct !== null, windows: [], account: '',
    pct: best?.pct ?? null, resetsAt: best?.resetsAt || null,
    until: best || !active.length ? 0 : Math.min(...active.map(reset)) };
}

export const kindOrder = (settings) => {
  const o = Array.isArray(settings?.tokenOrder) ? settings.tokenOrder.filter((k) => KIND_ORDER.includes(k)) : [];
  return [...new Set([...o, ...KIND_ORDER])];
};

/** Hỗ trợ chỉ dẫn đã lưu trước khi dự án có trường allowedKinds. */
export function projectKinds(project, team) {
  const allowed = project?.allowedKinds ?? KIND_ORDER;
  const codexAndAgy = [team?.description, project?.requirements].some(text =>
    /(?:^|[.\n—]\s*|^[-*]\s*)chỉ dùng codex và antigravity\b/im.test(text || ''));
  return KIND_ORDER.filter(kind => Array.isArray(allowed) && allowed.includes(kind) && !(codexAndAgy && kind === 'claude'));
}

/** Đoạn dặn CTO/Lead cách chia việc theo hạn mức (đưa vào lời dặn mỗi lượt) */
export function budgetBrief(usage, outMarks, settings, now = Date.now(), allowed = KIND_ORDER) {
  const order = kindOrder(settings).filter(kind => allowed.includes(kind));
  const pools = order.flatMap(kind => kind === 'agy' ? Object.keys(AGY_LABELS) : [kind]);
  const line = (k) => {
    const u = usage?.[k], until = outUntil(usage, outMarks, k);
    const pct = u?.pct == null ? 'chưa đọc được' : `đã dùng ${u.pct}%`;
    if (u?.unavailable) return `${u.label}: chưa có tài khoản khả dụng`;
    const reset = until > now ? until : u?.resetsAt;
    return `${AGY_LABELS[k] || KINDS[k]?.label || k}: ${until > now ? 'HẾT hạn mức' : pct}${reset ? ` (đặt lại ${new Date(reset).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })})` : ''}`;
  };
  return [
    'Hạn mức tài khoản:', ...pools.map(line),
    order.length < 3 ? `Thứ tự ưu tiên khi giao việc: ${order.map(k => KINDS[k].label).join(' → ')}.` :
    `Thứ tự ưu tiên khi giao việc: ${order.map((k) => KINDS[k]?.label || k).join(' → ')}. Việc tốn token (viết nhiều code, sửa nhiều tệp, refactor, review dài) giao cho agent chạy bằng ${KINDS[order[0]]?.label}; việc vừa cho ${KINDS[order[1]]?.label}; ${KINDS[order[2]]?.label} chỉ nhận việc ngắn hoặc khi hai bên kia hết.`,
    `Không giao cho agent có CLI đã dùng từ ${TIGHT_PCT}% trở lên nếu có người khác cùng chuyên môn. Nếu tài khoản của người đang làm hết hạn mức, Hypexus tự chuyển việc sang Nhóm dự phòng.`,
  ].join('\n');
}

/* ---------- Nhóm dự phòng ---------- */
// Mỗi vai trò chính có người dự phòng ở cả 3 CLI, xếp theo thứ tự ưu tiên token. Agent riêng (tên có "· DP").
export const STANDBY_SEATS = [
  { role: 'lead', title: 'Tech Lead dự phòng', kind: 'agy', model: 'gemini-pro-orchestrator', name: 'Orchestrator · DP' },
  { role: 'dev', title: 'Developer dự phòng (việc nặng)', kind: 'codex', model: 'gpt-6.3-astra', name: 'Astra · DP' },
  { role: 'dev', title: 'Developer dự phòng', kind: 'agy', model: 'gemini-4-neon-high', name: 'Gemini Neon · DP' },
  { role: 'dev', title: 'Developer dự phòng (việc nhẹ)', kind: 'claude', model: 'claude-sonnet-5-5', name: 'Sonnet · DP' },
  { role: 'frontend', title: 'Frontend dự phòng', kind: 'codex', model: 'gpt-6.1-terra', name: 'Terra · DP' },
  { role: 'tester', title: 'QA dự phòng', kind: 'agy', model: 'gemini-4-hydrogen-high', name: 'Gemini Hydrogen · DP' },
  { role: 'tester', title: 'QA dự phòng (Codex)', kind: 'codex', model: 'gpt-6.2-sol', name: 'Sol · DP' },
  { role: 'ba', title: 'BA dự phòng', kind: 'agy', model: 'gemini-4-neon-medium', name: 'Gemini Neon M · DP' },
];
export const STANDBY_ID = 'nhom-du-phong';

/** Tạo hoặc bổ sung Nhóm dự phòng (không xóa gì người dùng đã sửa) */
export function ensureStandby(db) {
  let team = db.teams.find((t) => t.standby);
  if (!team) {
    team = { id: STANDBY_ID, name: 'Nhóm dự phòng (khẩn cấp)', standby: true, description: 'Tự nhận việc thay khi tài khoản CLI của người đang làm hết hạn mức. Ưu tiên Codex → Antigravity → Claude.', positions: [] };
    db.teams.push(team);
  }
  for (const seat of STANDBY_SEATS) {
    if (team.positions.some((p) => p.title === seat.title)) continue;
    let agent = db.agents.find((a) => a.standby && a.kind === seat.kind && a.model === seat.model && a.role === seat.role);
    if (!agent) {
      let id = `dp-${seat.kind}-${seat.role}-${seat.model}`.replace(/[^a-z0-9-]+/g, '-').slice(0, 40);
      for (let i = 2; db.agents.some((a) => a.id === id); i++) id = `${id.slice(0, 36)}-${i}`;
      agent = { id, name: seat.name, kind: seat.kind, role: seat.role, model: seat.model, effort: '', reportsTo: '', teamOnly: true, standby: true, projects: ['*'],
        maxParallel: 1, autonomy: 'edits', enabled: true, instructions: 'Bạn thuộc Nhóm dự phòng: nhận việc thay người đã hết hạn mức. Đọc nhật ký ticket (hq task show) để làm tiếp đúng chỗ đang dở.', perms: defaultPerms(seat.role), createdAt: Date.now() };
      db.agents.push(agent);
    }
    team.positions.push({ id: randomUUID(), title: seat.title, role: seat.role, agentId: agent.id, effort: '', duties: `Dự phòng ${ROLES[seat.role]?.label || seat.role} khi tài khoản chính hết hạn mức.` });
  }
  return team;
}

/** Chọn người thay cùng vai trò, khác nhóm hạn mức, theo thứ tự ưu tiên token. */
export function pickBackup(db, member, usage, outMarks, now = Date.now(), eligible = () => true) {
  const team = db.teams.find((t) => t.standby);
  if (!team || !member) return null;
  const order = kindOrder(db.settings);
  const sameDept = (r) => ROLES[r]?.department === ROLES[member.role]?.department;
  const seats = team.positions
    .map((p) => ({ p, a: db.agents.find((x) => x.id === p.agentId) }))
    .filter(({ a }) => a && eligible(a) && a.enabled !== false && a.id !== member.id && quotaPool(a) !== quotaPool(member) && !isOut(usage, outMarks, a, now));
  const rank = ({ p, a }) => (p.role === member.role ? 0 : sameDept(p.role) ? 1 : 2) * 10 + order.indexOf(a.kind);
  const best = seats.filter(({ p }) => p.role === member.role || sameDept(p.role) || (!ROLES[member.role]?.commandPriority && p.role === 'dev'))
    .sort((x, y) => rank(x) - rank(y))[0];
  return best ? { agent: best.a, position: best.p } : null;
}
