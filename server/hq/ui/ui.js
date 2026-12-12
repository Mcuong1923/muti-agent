import { BRAND_SRC } from './marks.js';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = (t) => { if (!t) return ''; const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}p` : s < 86400 ? `${Math.round(s / 3600)}g` : `${Math.round(s / 86400)}n`; };
export function usageText(usage) {
  return ['I', 'C', 'W', 'U', 'O'].map((key) => `${key}: ${Number.isSafeInteger(usage?.[key]) && usage[key] >= 0 ? usage[key].toLocaleString('vi-VN') : 'chưa có'}`).join(' · ');
}

export function usageGroups(runs, key) {
  const groups = new Map();
  for (const run of runs) {
    const name = run[key] || 'Chưa có';
    if (!groups.has(name)) groups.set(name, { name, count: 0, values: {}, missing: {} });
    const group = groups.get(name); group.count++;
    for (const field of ['I', 'C', 'W', 'U', 'O']) {
      const value = run.usage?.[field];
      if (Number.isSafeInteger(value) && value >= 0) group.values[field] = (group.values[field] ?? 0) + value;
      else group.missing[field] = (group.missing[field] || 0) + 1;
    }
  }
  return [...groups.values()];
}

const STATUS = { todo: 'Chờ làm', doing: 'Đang làm', waiting: 'Chờ việc con', review: 'Review', done: 'Xong', blocked: 'Cần bạn', cancelled: 'Đã hủy' };
const COLS = ['todo', 'doing', 'waiting', 'review', 'blocked', 'done'];
const KIND_LABEL = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' };

// Trạng thái dùng chung giữa các màn hình, luôn lấy từ API của HQ.
let S = null, filterProject = localStorage.getItem('hq-project') || '';
function setFilter(value) {
  filterProject = value;
  localStorage.setItem('hq-project', value);
}
let requested = 0, applied = 0;
async function refresh() {
  // Khi đổi màn hình, phản hồi chậm của lần trước có thể đến sau lần cập nhật mới.
  const seq = ++requested;
  const next = await api('/hq/api/state');
  if (seq < applied) return;
  applied = seq;
  S = next;
  if (filterProject && !S.projects.some((p) => p.id === filterProject)) setFilter('');
}

async function api(path, body) {
  const r = await fetch(path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HQ': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
  if (!r.ok || j.ok === false) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
// Không thay form (và vùng đang nhập) khi có cập nhật qua SSE.
const rendered = new WeakMap();
export function put(el, html) {
  if (rendered.get(el) === html || el.querySelector('[data-reply]:focus')) return;
  rendered.set(el, html);
  el.innerHTML = html;
}

function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = `toast${err ? ' err' : ''}`; t.hidden = false;
  t.showPopover?.();
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.hidePopover?.(); t.hidden = true; }, err ? 6000 : 2500);
}
const act = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };

const agentName = (id) => (id === 'commander' ? 'Bạn (CEO)' : S.agents.find((a) => a.id === id)?.name || id || '—');
const kindBadge = (id) => { const a = S.agents.find((x) => x.id === id); return a ? `<span class="badge k-${a.kind}">${brand(a)}${esc(a.name)}</span>` : `<span class="badge">${esc(agentName(id))}</span>`; };
const statusBadge = (s) => `<span class="badge s-${s}">${STATUS[s] || s}</span>`;
const projName = (id) => S.projects.find((p) => p.id === id)?.name || id;
const isRunning = (t) => S.agents.some((a) => a.running.some((r) => r.ticket === t.id));
function overlapOf(t) {
  if (!t.files?.length || !['todo', 'doing', 'waiting', 'review', 'blocked'].includes(t.status)) return [];
  const mine = new Set(t.files), out = [];
  for (const o of S.tickets) if (o.id !== t.id && o.projectId === t.projectId && ['todo', 'doing', 'waiting', 'review', 'blocked'].includes(o.status)) {
    const both = (o.files || []).filter((f) => mine.has(f)); if (both.length) out.push({ id: o.id, files: both });
  }
  return out;
}
function projectSelect(id, value, all = false) {
  return `<select id="${id}" aria-label="Dự án">${all ? '<option value="">Tất cả dự án</option>' : ''}${S.projects.map((p) => `<option value="${esc(p.id)}" ${p.id === value ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`;
}
export function projectAgents(projectId) {
  const project = S.projects.find((p) => p.id === projectId);
  if (project?.roster) {
    const agents = new Map(S.agents.map((a) => [a.id, a]));
    return project.roster.map((member) => ({ ...agents.get(member.id), ...member }));
  }
  return S.agents.filter((a) => a.enabled !== false && (!projectId || !a.projects?.length ||
    a.projects.includes('*') || a.projects.includes(projectId)));
}
export function preferredAssignee(agents) {
  const rank = (a) => S.roles[a.role]?.commandPriority ?? (a.role === 'lead' ? 2 : 0);
  return agents.find((a) => a.id === S.ctoId) || [...agents].sort((a, b) => rank(b) - rank(a))[0];
}
function agentSelect(id, value, projectId) {
  const agents = projectAgents(projectId);
  return `<select id="${id}" aria-label="Giao cho">${agents.some((a) => a.id === value) ? '' : '<option value="">Chọn người nhận</option>'}${agents.map((a) => `<option value="${esc(a.id)}" ${a.id === value ? 'selected' : ''}>${esc(a.name)} · ${esc(a.positionTitle || S.roles[a.role]?.label || KIND_LABEL[a.kind])}</option>`).join('')}</select>`;
}

function ticketCard(t, withActions = false) {
  const ov = overlapOf(t);
  const slow = t.lock && S.runs?.find(r => r.id === t.lock)?.slow;
  return `<button type="button" class="tk${isRunning(t) ? ' running' : ''}" data-open="${esc(t.id)}">
    <span class="m"><b class="mono">${esc(t.id)}</b>${statusBadge(t.status)}${slow ? '<span class="badge warn">chậm</span>' : ''}${t.priority > 0 ? '<span class="badge warn">ưu tiên</span>' : ''}${ov.length ? `<span class="badge warn" title="Sửa chung file với ${esc(ov.map((o) => o.id).join(', '))}">${icon('pending')}Trùng file</span>` : ''}</span>
    <span class="t">${esc(t.title)}</span>
    <span class="m">${kindBadge(t.assignee)}${t.status === 'review' ? (t.reviewer ? `→ ${kindBadge(t.reviewer)}` : '→ <span class="badge">bạn duyệt</span>') : ''}<span class="faint">${esc(projName(t.projectId))}${t.parentId ? ` · con của ${esc(t.parentId)}` : ''}</span></span>
    ${withActions ? `<span class="faint pre" style="margin-top:6px">${esc((t.notes?.at(-1)?.text || '').slice(0, 300))}</span>` : ''}
  </button>`;
}

const icon = (name) => `<svg class="i" aria-hidden="true"><use href="#${name}"/></svg>`;   // (bộ icon nhúng sẵn trong trang, xem api.mjs)
const brand = (a) => `<img class="brand-icon" alt="" src="${BRAND_SRC[a.kind] || `/hq/${a.kind}.svg`}">`;   // (logo nhúng sẵn: hiện cả khi trình duyệt hết kết nối)
/** Bấm ra ngoài hộp thoại (vùng tối phía sau) thì đóng */
const closeOnBackdrop = (dialog) => {
  dialog.onclick = (e) => {
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
  };
};
const empty = (symbol, text) => `<div class="empty">${icon(symbol)}${text}</div>`;
const pending = () => S.tickets.filter((t) => t.status === 'blocked' || (t.status === 'review' && !t.reviewer));
const inbox = () => S.messages.filter((m) => m.to === 'commander');
const unread = () => inbox().filter((m) => !m.read);
const active = () => S.agents.flatMap((a) => a.running.map((r) => ({ a, r, run: S.runs.find((x) => x.id === r.run) })));
const cmdKey = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || '') ? '⌘' : 'Ctrl';
const agentState = (a) => {
  if (a.running.length) return ['busy', 'Đang chạy'];
  if (a.enabled === false) return ['', 'Đã tắt'];
  if (!S.kinds[a.kind]?.bin) return ['missing', 'Chưa tìm thấy CLI'];
  return ['on', 'Sẵn sàng'];
};
const stateDot = (a) => {
  const [type, label] = agentState(a);
  return `<span class="dot ${type}" title="${label}" role="img" aria-label="${label}"></span>`;
};
const agentLink = (a) => `<a class="icon-btn bare" href="#agents" data-member="${esc(a.id)}" title="Chỉnh sửa agent" aria-label="Chỉnh sửa agent">${icon('edit')}</a>`;
const ticketLink = (id) => `<button class="link mono" data-open="${esc(id)}">${esc(id)}</button>`;

export function ticketPlan(t, preview = false) {
  if (!t.plan?.text) return '';
  const name = agentName(t.plan.by);
  const text = t.plan.text;
  const summary = text.replace(/\s+/g, ' ').trim();
  const body = preview ? (summary.length > 220 ? summary.slice(0, 220) + '…' : summary) : text;
  return `<section class="ticket-plan" aria-label="Kế hoạch của ${esc(t.id)}">
    <div class="row">${icon('flag')}<strong>Kế hoạch</strong><small>${esc(name)}</small>
    ${preview ? `<button class="link" data-open="${esc(t.id)}">Xem kế hoạch</button>` : ''}</div>
    <div class="plan-text ${preview ? '' : 'pre'}">${esc(body)}</div>
  </section>`;
}

// Liên kết tới các việc con trực tiếp, dùng chung trong hội thoại và chi tiết ticket.
export function childTickets(parentId) {
  const children = S.tickets.filter((t) => t.parentId === parentId);
  if (!children.length) return '';
  const done = children.filter((t) => t.status === 'done').length;
  const cancelled = children.filter((t) => t.status === 'cancelled').length;
  return `<section class="child-tickets" aria-label="Việc con của ${esc(parentId)}">
    <div class="row">${icon('branch')}<strong>Việc con</strong><span class="grow"></span>
      <small>${done}/${children.length} đã xong${cancelled ? ` · ${cancelled} đã hủy` : ''}</small></div>
    ${children.map((t) => `<button data-open="${esc(t.id)}" class="bare">
      <span><b>${esc(t.title)}</b><small>${esc(t.id)} · ${esc(agentName(t.assignee))}</small></span>
      ${statusBadge(t.status)}</button>`).join('')}
  </section>`;
}

export {
  $, esc, ago, STATUS, COLS, KIND_LABEL, S, refresh, filterProject, setFilter,
  api, act, toast, agentName, kindBadge, statusBadge, projName, isRunning, overlapOf,
  projectSelect, agentSelect, ticketCard, icon, brand, empty, pending, inbox, unread, active,
  cmdKey, agentState, stateDot, agentLink, ticketLink, closeOnBackdrop,
};
