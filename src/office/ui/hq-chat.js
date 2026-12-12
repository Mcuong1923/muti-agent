// Nhóm chat Hypexus trong khung chat của văn phòng: "Toàn công ty" và mỗi dự án một nhóm (server/hq/chat.mjs dựng
// dòng thời gian từ ticket, tin nhắn và báo cáo của các agent). CEO giao việc cho CTO, hỏi tiến độ hoặc nhắn @agent
// ngay trong nhóm. Chỉ dùng được trên chính máy chạy Hypexus (API /hq chỉ nhận kết nối từ máy này).
import { el } from '../core/env.js';
import { icon } from './icons.js';
import { avatar } from './chat-avatars.js';
import { t as tr, locale } from '../../i18n/index.js';

export const hq = { ok: false, channels: [], active: null, items: [], seen: {}, error: '' };
try { hq.seen = JSON.parse(localStorage.getItem('office-hq-seen') || '{}') || {}; } catch { /* storage blocked */ }
const views = new Set();
/** Khung chat lắng nghe: what = 'channels' | 'feed' */
export const onHq = (fn) => views.add(fn);
const emit = (what) => { for (const fn of views) fn(what); };

async function call(route, body) {
  const r = await fetch(`/hq/api/${route}`, {
    method: body ? 'POST' : 'GET', headers: { 'X-HQ': '1', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(j.error || tr('chat.hq.errStatus', { status: r.status }));
  return j;
}

let channelsBusy = null;
export function refreshChannels() {
  channelsBusy ||= call('chat/channels', { seen: hq.seen })
    .then((j) => { hq.ok = true; hq.channels = j.channels || []; if (hq.active && !hq.channels.some((c) => c.id === hq.active)) hq.active = null; emit('channels'); })
    .catch(() => { hq.ok = false; hq.channels = []; hq.active = null; emit('channels'); })
    .finally(() => { channelsBusy = null; });
  return channelsBusy;
}

let feedFor = '';
async function loadFeed() {
  const id = hq.active; if (!id) return;
  feedFor = id;
  try {
    const j = await call(`chat/feed?channel=${encodeURIComponent(id)}`);
    if (hq.active !== id) return;
    hq.items = j.items || []; hq.error = '';
  } catch (err) { if (hq.active === id) { hq.items = []; hq.error = err.message; } }
  markSeen();
  emit('feed');
  emit('channels');   // (số chưa đọc của nhóm vừa xem về 0)
}
function markSeen() {
  const last = hq.items[hq.items.length - 1];
  if (!hq.active || !last) return;
  hq.seen[hq.active] = Math.max(Number(hq.seen[hq.active]) || 0, last.at);
  try { localStorage.setItem('office-hq-seen', JSON.stringify(hq.seen)); } catch { /* storage blocked */ }
  const c = hq.channels.find((x) => x.id === hq.active); if (c) c.unread = 0;
}

/** null: quay về nhóm văn phòng (các phiên Claude Code) */
export function openChannel(id) {
  hq.active = id || null;
  hq.items = id && feedFor === id ? hq.items : [];
  emit('channels');
  if (id) loadFeed(); else emit('feed');
}
/** Dữ liệu Hypexus vừa đổi (luồng trực tiếp của văn phòng: { k: 'hq' }) */
export function hqChanged() {
  refreshChannels();
  if (hq.active) loadFeed();
}
export const hqUnread = () => hq.channels.reduce((n, c) => n + (c.id === hq.active ? 0 : c.unread || 0), 0);
export const activeChannel = () => hq.channels.find((c) => c.id === hq.active) || null;

export async function hqSend({ text, to, projectId, mode, urgent }) {
  const j = await call('chat/send', { channel: hq.active, text, to: to || '', projectId: projectId || '', mode: mode || '', urgent: !!urgent });
  await loadFeed();
  refreshChannels();
  return j;
}

/* ---------- vẽ dòng thời gian ---------- */
const p2 = (n) => String(n).padStart(2, '0');
const hhmm = (ts) => { const d = new Date(ts); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const dayOf = (ts) => new Date(ts).toLocaleDateString(locale(), { weekday: 'long', day: '2-digit', month: '2-digit' });
const LOOKUP_STATUSES = new Set(['pending', 'done', 'cancelled']);
const lookupStatus = (s) => (LOOKUP_STATUSES.has(s) ? tr(`chat.hq.lookupStatus.${s}`) : s);

export function memberOf(id) {
  const c = activeChannel();
  const m = c?.members.find((x) => x.id === id) || hq.channels.flatMap((x) => x.members).find((x) => x.id === id);
  if (id === 'commander') return { id, name: tr('chat.you'), title: tr('chat.hq.ceo'), kind: 'me' };
  if (id === 'hypexus') return { id, name: tr('chat.hq.botName'), title: tr('chat.hq.botTitle'), kind: 'bot' };
  return m || { id, name: id === 'hệ thống' ? tr('chat.hq.system') : id, title: '', kind: '' };
}
/** Logo Hypexus làm ảnh đại diện của nhóm Cty Hypexus */
export function companyLogo(size = 46) {
  const a = el('span', 'zc-av zc-hq-company'); a.style.width = a.style.height = `${size}px`;
  a.innerHTML = `<svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M11.32 3.16a6.62 6.62 0 0 1 9.36 0l8.16 8.16a6.62 6.62 0 0 1 0 9.36l-8.16 8.16a6.62 6.62 0 0 1-9.36 0l-8.16-8.16a6.62 6.62 0 0 1 0-9.36ZM14 6.4a2.83 2.83 0 0 1 4 0l7.6 7.6a2.83 2.83 0 0 1 0 4L18 25.6a2.83 2.83 0 0 1-4 0L6.4 18a2.83 2.83 0 0 1 0-4Z"/><rect x="10.3" y="10.3" width="11.4" height="11.4" rx="2.8" transform="rotate(45 16 16)"/></svg>`;
  a.title = tr('chat.hq.companyLogo');
  return a;
}
const TILE = ['#2563EB', '#7C3AED', '#DB2777', '#EA580C', '#059669', '#0891B2', '#4F46E5', '#B45309'];
const hashOf = (s) => [...String(s)].reduce((h, ch) => (h * 31 + ch.codePointAt(0)) >>> 0, 7);
/** Logo nhóm dự án: ô màu với chữ viết tắt tên dự án (bot_page → BP) */
export function projectLogo(c, size = 46) {
  const a = el('span', 'zc-av zc-hq-plogo'); a.style.width = a.style.height = `${size}px`;
  const words = String(c.name || '?').split(/[\s_\-.]+/).filter(Boolean);
  a.textContent = (words.length > 1 ? words[0][0] + words[1][0] : String(c.name || '?').slice(0, 2)).toUpperCase();
  a.style.background = `linear-gradient(135deg, ${TILE[hashOf(c.name) % TILE.length]}, ${TILE[(hashOf(c.name) + 3) % TILE.length]})`;
  a.style.fontSize = `${Math.round(size * 0.36)}px`;
  a.title = c.name;
  return a;
}
/** Logo nhóm Văn phòng Claude Code */
export function officeLogo(size = 46) {
  const a = el('span', 'zc-av zc-hq-plogo'); a.style.width = a.style.height = `${size}px`;
  a.textContent = '✳'; a.style.background = 'linear-gradient(135deg, #D97757, #E8A07A)'; a.style.fontSize = `${Math.round(size * 0.5)}px`;
  a.title = tr('chat.group');
  return a;
}
/** Mặt của một thành viên: chữ cái đầu, viền màu theo CLI (Claude cam, Codex xanh, Antigravity tím) */
export function face(id, size = 32) {
  const m = memberOf(id), box = el('span', 'zc-hq-face');
  box.dataset.kind = m.kind || '';
  if (m.kind === 'bot') { const a = el('span', 'zc-av zc-hq-bot'); a.style.width = a.style.height = `${size}px`; a.append(icon('logo')); box.append(a); }
  else box.append(avatar({ key: id === 'commander' ? 'me' : id, name: m.name }, size));
  box.title = `${m.name}${m.title ? ` · ${m.title}` : ''}`;
  return box;
}
const ticketChip = (id) => { const a = el('a', 'zc-hq-tk', id); a.href = `/hq?ticket=${encodeURIComponent(id)}#tickets`; a.target = '_blank'; a.rel = 'noopener'; a.title = tr('chat.hq.openTicket'); return a; };
const projectChip = (x) => (x.project ? el('span', 'zc-hq-proj', `📁 ${x.project}`) : null);
const who = (id) => memberOf(id).name;

function longText(text, md, limit = 700) {
  const box = el('div', 'zc-hq-text');
  const s = String(text || '');
  if (s.length <= limit) { box.append(md(s)); return box; }
  const short = el('div'); short.append(md(`${s.slice(0, limit)}…`));
  const more = el('button', 'zc-hq-more', tr('chat.readMore')); more.type = 'button';
  more.addEventListener('click', (e) => { e.stopPropagation(); box.replaceChildren(md(s)); });
  box.append(short, more);
  return box;
}

// Mỗi sự kiện của ticket là một câu nói của đúng người làm, @tag người liên quan: CTO giao cho Lead, Lead chia cho
// thành viên, thành viên nhận việc, làm xong báo cáo người giao. Không tốn token: câu được dựng từ dữ liệu ticket.
const DONE_STAGES = new Set(['handoff', 'review', 'final', 'report']);
const doneTag = (stage) => tr(DONE_STAGES.has(stage) ? `chat.hq.doneTag.${stage}` : 'chat.hq.doneTag.report');
function speech(x) {
  const ticket = x.ticketId;
  switch (x.kind) {
    case 'msg': return x.from === 'commander' && x.task
      ? { tag: tr(x.sub ? 'chat.hq.tagSubTask' : 'chat.hq.tagTask'), to: x.to, text: x.text }
      : { tag: x.act === 'query' ? tr('chat.hq.tagQuery') : '', to: x.to, subject: x.subject && !/^(Tin từ CEO|CEO: )/.test(x.subject) ? x.subject : '', text: x.text };
    case 'auto': return { text: x.text, long: 4000 };
    case 'task': return { tag: tr('chat.hq.tagTask'), to: x.to, lead: x.title, text: x.text, fold: tr('chat.hq.foldReq') };
    case 'start': return { to: x.to, lead: tr(x.first ? 'chat.hq.startFirst' : 'chat.hq.startResume', { ticket }), small: true };
    case 'plan': return { tag: tr('chat.hq.tagPlan'), lead: tr('chat.hq.planLead', { ticket, title: x.title }), text: x.text, fold: tr('chat.hq.foldPlan') };
    case 'done': return { tag: doneTag(x.stage), to: x.to, text: x.text, tone: x.stage === 'final' ? 'ok' : x.stage === 'handoff' ? 'info' : 'ok' };
    case 'review': return { tag: tr(x.ok ? 'chat.hq.tagApprove' : 'chat.hq.tagReject'), to: x.to, lead: tr(x.ok ? 'chat.hq.reviewApprove' : 'chat.hq.reviewReject', { ticket }), text: x.ok ? '' : x.text, tone: x.ok ? 'ok' : 'bad' };
    case 'block': return { tag: tr(x.quota ? 'chat.hq.tagQuota' : 'chat.hq.tagBlock'), to: 'commander', text: x.text, tone: 'bad', go: true };
    default: return null;
  }
}

function bubble(x, md, prev) {
  const say = speech(x); if (!say) return null;
  const mine = x.from === 'commander';
  const first = !prev || prev.from !== x.from || !speech(prev) || x.at - prev.at > 3 * 60e3;
  const row = el('div', `zc-row zc-hq-row${mine ? ' is-mine' : ''}${first ? ' is-first' : ''}`); row.dataset.id = x.id;
  if (!mine) { const slot = el('span', 'zc-av-slot'); if (first) slot.append(face(x.from)); row.append(slot); }
  const bub = el('div', `zc-bub zc-hq-bub${say.tone ? ` is-${say.tone}` : ''}${x.kind === 'auto' ? ' is-auto' : ''}${say.small ? ' is-small' : ''}`);
  if (!mine && first) {
    const m = memberOf(x.from), name = el('span', 'zc-name');
    name.append(el('b', null, m.name));
    if (m.title) name.append(el('span', 'zc-hq-title', ` · ${m.title}`));
    bub.append(name);
  }
  const meta = el('div', 'zc-hq-meta');
  const pc = projectChip(x); if (pc) meta.append(pc);
  if (say.tag) meta.append(el('span', `zc-hq-tag${say.tone ? ` is-${say.tone}` : ''}`, say.tag));
  if (x.ticketId && x.kind !== 'start') meta.append(ticketChip(x.ticketId));
  if (meta.childNodes.length) bub.append(meta);
  // @người nhận + câu mở đầu
  const line = el('div', 'zc-hq-line');
  if (say.to && say.to !== x.from) line.append(el('span', 'zc-at', `@${say.to === 'commander' ? tr('chat.hq.ceo') : who(say.to)}`), ' ');
  if (say.lead) line.append(el('span', 'zc-hq-lead', say.lead));
  if (line.childNodes.length) bub.append(line);
  if (say.subject) bub.append(el('b', 'zc-hq-subject', say.subject));
  if (say.text) {
    if (say.fold) { const d = el('details', 'zc-hq-fold'); d.append(el('summary', null, say.fold), longText(say.text, md, 1500)); bub.append(d); }
    else bub.append(longText(say.text, md, say.long || 700));
  }
  if (say.go) { const go = el('a', 'zc-hq-go', tr('chat.hq.openCommand')); go.href = '/hq#command'; go.target = '_blank'; go.rel = 'noopener'; bub.append(go); }
  bub.append(el('span', 'zc-time', hhmm(x.at)));
  row.append(bub);
  return row;
}

function note(x) {
  const n = el('div', `zc-hq-note is-${x.kind}`); n.dataset.id = x.id;
  const put = (...parts) => n.append(...parts.filter(Boolean));
  if (x.kind === 'merged') put('🔀 ', ticketChip(x.ticketId), ` ${tr('chat.hq.merged')}`, x.title ? ` · ${x.title}` : '');
  if (x.kind === 'error') put('⚠️ ', ticketChip(x.ticketId), ` ${x.text}`);
  if (x.kind === 'lookup') put(x.lookupType === 'image' ? '🖼 ' : '🔎 ', el('b', null, who(x.from)), tr(x.lookupType === 'image' ? 'chat.hq.lookupImage' : 'chat.hq.lookupSearch'), `“${x.text}” · ${lookupStatus(x.status)}`);
  const pc = projectChip(x); if (pc) n.prepend(pc);
  n.append(el('time', null, hhmm(x.at)));
  return n;
}

/** Vẽ toàn bộ dòng thời gian của nhóm đang mở vào `box`. */
export function renderFeed(box, md) {
  const frag = document.createDocumentFragment();
  frag.append(el('div', 'zc-push'));
  if (hq.error) frag.append(el('div', 'zc-sys', hq.error));
  else if (!hq.items.length) {
    const c = activeChannel();
    const intro = el('div', 'zc-hq-intro');
    intro.append(el('b', null, c?.id === 'company' ? tr('chat.hq.introCompany', { name: c.name }) : tr('chat.hq.introProject', { name: c?.name || '' })),
      el('p', null, tr('chat.hq.introBody')));
    frag.append(intro);
  }
  let prev = null;
  for (const x of hq.items) {
    if (!prev || dayOf(prev.at) !== dayOf(x.at) || x.at - prev.at > 30 * 60e3) frag.append(el('div', 'zc-day', `${hhmm(x.at)} ${dayOf(x.at)}`));
    frag.append(speech(x) ? bubble(x, md, prev) : note(x));
    prev = x;
  }
  box.replaceChildren(frag);
}
