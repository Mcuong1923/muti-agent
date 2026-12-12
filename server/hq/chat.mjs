// Nhóm chat của Hypexus trong văn phòng 3D: một nhóm toàn công ty và một nhóm cho mỗi dự án.
// Không lưu thêm gì: dòng thời gian dựng lại từ ticket (giao việc, kế hoạch, bắt đầu, xong, duyệt, vướng, gộp),
// tin nhắn giữa các agent và yêu cầu tra cứu. CEO viết trong nhóm:
//   - hỏi tiến độ/báo cáo  → Hypexus tổng hợp ngay từ dữ liệu ticket, không tốn token
//   - nhắn @agent         → tin nhắn tới agent đó (agent được đánh thức để trả lời)
//   - còn lại             → ticket giao cho CTO; CTO chia cho Lead, Lead chia cho đội, kết quả báo cáo ngược lên
import { ROLES, KINDS } from './roles.mjs';
import { companyCto, projectCoordinator, pureGreeting, implementationRequest, projectRoster, teamOf } from './organization.mjs';

export const COMPANY_NAME = 'Cty Hypexus';
export const PROGRESS = /^(?:xin |cho (?:tôi|mình) (?:xem|biết) )?(?:báo cáo(?: tiến độ)?|tiến độ|tình hình|đến đâu|tới đâu|progress|status|report)(?: dự án)?(?: hiện tại| thế nào| ra sao| đi| rồi)?[?!. ]*$/iu;
const RESOLVED = ['done', 'cancelled'];
const STATUS = { todo: 'Chờ làm', doing: 'Đang làm', waiting: 'Chờ việc con', review: 'Chờ duyệt', blocked: 'Vướng', done: 'Xong', cancelled: 'Đã hủy' };
const clip = (s, n) => { const x = String(s || '').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
const hhmm = (ts) => new Date(ts).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

export function createChat({ store, engine }) {
  const db = () => store.db;
  const projectName = (id) => store.project(id)?.name || id;

  function member(a, title) {
    return { id: a.id, name: a.name, kind: a.kind, kindLabel: KINDS[a.kind]?.label || a.kind, model: a.model || '', title: `${title || ROLES[a.role]?.label || a.role}${a.enabled === false ? ' · đang tắt' : ''}`, enabled: a.enabled !== false };
  }
  function membersOf(channel) {
    const ceo = { id: 'commander', name: 'CEO', kind: 'me', title: 'Bạn · CEO' };
    if (channel === 'company') {
      const cto = companyCto(db());
      const placed = new Map();
      for (const team of db().teams) for (const p of team.positions) if (p.agentId && !placed.has(p.agentId)) placed.set(p.agentId, `${p.title} · ${team.name}`);
      // nhóm tổng: mọi agent đã tạo (kể cả đang tắt), CTO đứng đầu, rồi người có vị trí, rồi người chưa xếp
      const rank = (a) => (a.id === cto?.id ? 0 : placed.has(a.id) ? 1 : 2);
      const list = [...db().agents].sort((a, b) => rank(a) - rank(b))
        .map((a) => member(a, a.id === cto?.id ? 'CTO toàn công ty' : placed.get(a.id) || `${ROLES[a.role]?.label || a.role} · chưa xếp phòng ban`));
      return [ceo, ...list];
    }
    const project = store.project(channel.slice(2));
    return project ? [ceo, ...projectRoster(db(), project).map((a) => member(a, a.positionTitle))] : [ceo];
  }

  // Người giao việc cho ticket này: người làm ticket cha (CTO, Lead), hoặc người tạo (CEO)
  const bossOf = (t) => (t.parentId && store.ticket(t.parentId)?.assignee) || t.createdBy || 'commander';

  function noteEvent(t, n, i, taskPosted) {
    const base = { id: `${t.id}#${i}`, at: n.at, ticketId: t.id, title: t.title, projectId: t.projectId, from: n.by };
    if (i === 0 && String(n.text).startsWith('Tạo ticket')) {
      if (taskPosted.has(t.id)) return null;   // CEO đã giao trong nhóm: bong bóng của CEO thay cho dòng này
      return { ...base, kind: 'task', from: t.createdBy, to: t.assignee, text: clip(t.body, 600), parentId: t.parentId };
    }
    if (n.kind === 'plan') return { ...base, kind: 'plan', text: clip(t.plan?.text, 1500) };
    if (n.kind === 'done') {
      // một lượt "xong" chưa chắc là xong việc: CTO/Lead chia việc rồi chờ việc con, hoặc việc còn chờ duyệt
      const after = (t.notes || []).slice(i + 1).find((x) => x.by === 'hệ thống' || x.kind === 'done');
      const stage = after?.kind === 'done' ? 'report'
        : /^Chờ \d+ ticket con/.test(after?.text || '') ? 'handoff'
        : /^(Chuyển review|Chờ bạn duyệt)/.test(after?.text || '') ? 'review'
        : t.status === 'done' ? 'final' : 'report';
      return { ...base, kind: 'done', stage, to: bossOf(t), text: clip(String(n.text).replace(/^Xong lượt:\s*/, ''), 1500) };
    }
    if (n.kind === 'approve' || n.kind === 'reject') return { ...base, kind: 'review', ok: n.kind === 'approve', to: t.assignee, text: clip(String(n.text).replace(/^(Trả lại|Duyệt|Commander duyệt):?\s*/, ''), 600) };
    if (n.kind === 'block') return { ...base, kind: 'block', to: 'commander', text: clip(String(n.text).replace(/^Cần commander:\s*/, ''), 600) };
    if (n.kind === 'quota') return { ...base, kind: 'block', quota: true, to: 'commander', text: clip(n.text, 600) };
    if (n.kind === 'reroute') return { ...base, kind: 'auto', reroute: true, text: clip(n.text, 600) };
    if (n.kind === 'error') return { ...base, kind: 'error', text: clip(n.text, 300) };
    if (String(n.text).startsWith('Bắt đầu làm')) return { ...base, kind: 'start', to: bossOf(t), first: !(t.notes || []).slice(0, i).some((x) => String(x.text).startsWith('Bắt đầu làm')) };
    if (String(n.text).startsWith('Đã gộp vào')) return { ...base, kind: 'merged' };
    return null;
  }

  /** Dòng thời gian của một nhóm: 'company' hoặc 'p:<projectId>' */
  function feed(channel, limit = 250) {
    const pid = channel.startsWith('p:') ? channel.slice(2) : null;
    if (pid && !store.project(pid)) return [];
    const inScope = (projectId) => (pid ? projectId === pid : true);
    const items = [];
    const taskPosted = new Set(db().messages.filter((m) => m.task && m.ticketId).map((m) => m.ticketId));
    for (const m of db().messages) {
      if (m.channel) { if (m.channel !== channel) continue; }
      else if (pid ? m.projectId !== pid : m.to !== 'commander' && m.from !== 'commander') continue;
      if (m.act === 'done' || m.act === 'report') continue;   // kết quả đã hiện ở dòng "xong" của ticket
      items.push({ id: m.id, at: m.at, kind: m.from === 'hypexus' ? 'auto' : 'msg', act: m.act, from: m.from, to: m.to, text: m.body, subject: m.subject, ticketId: m.ticketId, projectId: m.projectId, task: !!m.task, sub: !!m.sub });
    }
    const notices = new Set(items.filter((x) => x.from === 'hệ thống').map((x) => x.ticketId + '/' + x.text));
    for (const t of db().tickets) {
      if (!inScope(t.projectId) || t.kind === 'msg') continue;
      if (!pid && (t.parentId || t.createdBy !== 'commander')) continue;   // toàn công ty: chỉ việc CEO giao
      (t.notes || []).forEach((n, i) => {
        const ev = noteEvent(t, n, i, taskPosted);
        if (ev?.reroute && notices.has(t.id + '/' + n.text)) return;
        if (ev && (pid || ev.reroute || ['task', 'done', 'block', 'merged'].includes(ev.kind))) items.push(ev);
      });
    }
    for (const l of db().lookups || []) {
      if (!pid || l.projectId !== pid) continue;
      items.push({ id: l.id, at: l.at, kind: 'lookup', from: l.by, text: clip(l.question, 400), status: l.status, lookupType: l.type, ticketId: l.ticketId, projectId: l.projectId });
    }
    items.sort((a, b) => a.at - b.at);
    return items.slice(-limit).map((x) => (pid ? x : { ...x, project: x.projectId ? projectName(x.projectId) : '' }));
  }

  const nameOf = (id) => (id === 'commander' ? 'Bạn' : id === 'hypexus' ? 'Trợ lý Hypexus' : store.agent(id)?.name || id);
  /** Một dòng tóm tắt tin cuối cho danh sách nhóm */
  function preview(x) {
    const t = x.ticketId || '';
    const what = {
      task: () => `giao ${t} cho ${nameOf(x.to)}: ${x.title}`,
      start: () => `nhận việc ${t}`,
      plan: () => `lập kế hoạch ${t}`,
      done: () => `${{ handoff: 'đã chia việc', review: 'xong, chờ duyệt', final: 'hoàn thành', report: 'báo cáo' }[x.stage] || 'báo cáo'} ${t}: ${x.text}`,
      review: () => `${x.ok ? 'duyệt' : 'trả lại'} ${t}`,
      block: () => `cần bạn quyết định ở ${t}`,
      merged: () => `${t} đã gộp code`,
      error: () => `lỗi ở ${t}`,
      lookup: () => `tra cứu: ${x.text}`,
    }[x.kind];
    return clip(`${nameOf(x.from)}: ${what ? what() : x.text || ''}`.replace(/\s+/g, ' '), 90);
  }

  /** Việc đang chạy của dự án cho thanh ghim trên đầu nhóm: việc gốc còn mở cùng các việc con */
  function tasksOf(projectId) {
    const all = db().tickets.filter((t) => t.projectId === projectId && t.kind !== 'msg');
    const kidsOf = (id) => all.filter((k) => k.parentId === id);
    const brief = (t) => ({ id: t.id, title: clip(t.title, 90), status: t.status, assignee: t.assignee, who: nameOf(t.assignee) });
    const tree = (t) => { const kids = kidsOf(t.id); return { ...brief(t), kids: kids.map(tree), total: kids.length, done: kids.filter((k) => k.status === 'done').length }; };
    return all.filter((t) => !t.parentId && !RESOLVED.includes(t.status)).sort((a, b) => b.createdAt - a.createdAt).slice(0, 3).map(tree);
  }

  function channels(seen = {}) {
    const list = [{ id: 'company', name: COMPANY_NAME, icon: 'company' },
      ...db().projects.map((p) => ({ id: `p:${p.id}`, name: p.name, icon: 'project', team: teamOf(db(), p)?.name || '' }))];
    return list.map((c) => {
      const items = feed(c.id);
      const last = items[items.length - 1];
      const since = Number(seen[c.id]) || 0;
      return {
        ...c, members: membersOf(c.id), last: last ? { at: last.at, from: last.from, kind: last.kind, text: preview(last) } : null,
        tasks: c.id.startsWith('p:') ? tasksOf(c.id.slice(2)) : [],
        unread: items.filter((x) => x.at > since && x.from !== 'commander' && x.kind !== 'start').length,
      };
    });
  }

  function tokenReport(runs) {
    const values = ['I', 'C', 'W', 'U', 'O'].map((key) => {
      const known = runs.map((r) => r.usage?.[key]).filter((n) => Number.isSafeInteger(n) && n >= 0);
      const sum = known.length ? known.reduce((a, b) => a + b, 0).toLocaleString('vi-VN') : 'chưa có';
      return `${key}: ${sum}${known.length < runs.length ? ` (thiếu ${runs.length - known.length} lượt)` : ''}`;
    });
    return `• Token ${runs.length} lượt còn lưu: ${values.join(' · ')}. I gồm cache; không cộng I với C/W.`;
  }

  function progressReport(projects) {
    const L = [`📊 Báo cáo tiến độ lúc ${hhmm(Date.now())}`];
    if (!projects.length) return `${L[0]}\nChưa có dự án nào. Thêm dự án ở trang Phòng ban IT.`;
    for (const p of projects) {
      const team = teamOf(db(), p);
      const tickets = db().tickets.filter((t) => t.projectId === p.id && t.kind !== 'msg');
      const who = (id) => store.agent(id)?.name || id;
      const line = (t) => `${t.id} ${clip(t.title, 60)} (${who(t.assignee)})`;
      const by = (s) => tickets.filter((t) => t.status === s);
      const done = by('done').sort((a, b) => b.updatedAt - a.updatedAt);
      L.push('', `📁 ${p.name}${team ? ` · ${team.name}` : ''} — ${done.length}/${tickets.length} việc xong`);
      if (!tickets.length) { L.push('• Chưa có việc. Giao việc cho CTO ngay trong nhóm của dự án.'); continue; }
      for (const s of ['doing', 'review', 'waiting', 'todo']) {
        const list = by(s);
        if (list.length) L.push(`• ${STATUS[s]} (${list.length}): ${list.slice(0, 4).map(line).join('; ')}${list.length > 4 ? '…' : ''}`);
      }
      for (const t of by('blocked').slice(0, 4)) {
        const why = [...(t.notes || [])].reverse().find((n) => ['block', 'error', 'reject', 'quota'].includes(n.kind))?.text || '';
        L.push(`• ⛔ Vướng: ${line(t)}${why ? ` — ${clip(why, 140)}` : ''}`);
      }
      if (done.length) L.push(`• ✅ Xong gần đây: ${done.slice(0, 3).map(line).join('; ')}`);
      L.push(tokenReport(db().runs.filter((r) => r.projectId === p.id)));
      const waitingLookups = (db().lookups || []).filter((l) => l.projectId === p.id && l.status === 'pending').length;
      if (waitingLookups) L.push(`• 🔎 ${waitingLookups} yêu cầu tra cứu đang chờ bạn ở trang Tra cứu`);
    }
    L.push('', 'Muốn agent tự báo cáo chi tiết: nhắn @CTO hoặc @tên agent.');
    return L.join('\n');
  }

  /** Báo cáo nhanh việc của một agent trong dự án, dựng từ dữ liệu ticket (không tốn token) */
  function agentReport(project, agentId) {
    const name = nameOf(agentId);
    const mine = db().tickets.filter((t) => t.projectId === project.id && t.kind !== 'msg' && t.assignee === agentId);
    const L = [`📊 Tiến độ của ${name} trong ${project.name} lúc ${hhmm(Date.now())}`];
    if (!mine.length) return `${L[0]}\n${name} chưa được giao việc nào trong dự án này.`;
    L.push(tokenReport(db().runs.filter((r) => r.projectId === project.id && r.agentId === agentId)));
    const running = db().runs.find((r) => r.agentId === agentId && r.projectId === project.id && r.status === 'running');
    if (running) L.push(`• ▶ Đang chạy ${running.ticketId} (${running.mode === 'review' ? 'review' : 'làm việc'}) từ ${hhmm(running.startedAt)}`);
    for (const s of ['doing', 'review', 'waiting', 'todo', 'blocked']) {
      const list = mine.filter((t) => t.status === s);
      if (!list.length) continue;
      L.push(`• ${s === 'blocked' ? '⛔ ' : ''}${STATUS[s]}: ${list.map((t) => {
        const why = s === 'blocked' ? [...(t.notes || [])].reverse().find((n) => ['block', 'error', 'reject', 'quota'].includes(n.kind))?.text : '';
        return `${t.id} ${clip(t.title, 60)}${why ? ` — ${clip(why, 120)}` : ''}`;
      }).join('; ')}`);
    }
    const done = mine.filter((t) => t.status === 'done').sort((a, b) => (b.doneAt || b.updatedAt) - (a.doneAt || a.updatedAt));
    if (done.length) L.push(`• ✅ Đã xong ${done.length}: ${done.slice(0, 3).map((t) => `${t.id} ${clip(t.title, 50)}${t.result ? ` — ${clip(t.result, 120)}` : ''}`).join('; ')}`);
    return L.join('\n');
  }

  function post(fields) {
    const m = { id: `M-${store.next('msg')}`, from: 'commander', to: '', subject: '', body: '', act: 'inform', ticketId: null, hops: 0, projectId: null, at: Date.now(), read: true, ...fields };
    db().messages.push(m);
    store.save();
    return m;
  }

  /** Việc gốc đang mở mới nhất của dự án (việc phụ gắn vào đây để CTO tổng hợp chung) */
  const openRoot = (projectId) => db().tickets.filter((t) => t.projectId === projectId && !t.parentId && t.kind !== 'msg' && !RESOLVED.includes(t.status))
    .sort((a, b) => b.createdAt - a.createdAt)[0] || null;

  /**
   * CEO viết trong nhóm. mode:
   *   'task'     giao việc: cho CTO (không chọn ai) hoặc việc phụ cho một agent của dự án
   *   'message'  nhắn / hỏi riêng một agent (agent được đánh thức để trả lời)
   *   'progress' báo cáo tiến độ ngay từ dữ liệu: cả dự án, hoặc của một agent
   * Không truyền mode: @agent là nhắn, câu hỏi tiến độ là báo cáo, còn lại là giao việc cho CTO.
   */
  function send({ channel = 'company', text, to = '', projectId = '', mode = '', urgent = false, scope, directToMember = false }) {
    const priority = urgent ? 10 : undefined;   // 🔥 khẩn cấp: chạy trước mọi việc khác
    const body = String(text || '').trim();
    if (!body && mode !== 'progress') throw new Error('Nhập nội dung');
    if (body.length > 8000) throw new Error('Tin nhắn tối đa 8.000 ký tự');
    if (channel !== 'company' && !channel.startsWith('p:')) throw new Error('Không có nhóm này');
    if (mode && !['task', 'message', 'progress'].includes(mode)) throw new Error('Kiểu tin không hợp lệ');
    const kind = mode || (to ? 'message' : PROGRESS.test(body) && body.length <= 200 ? 'progress' : 'task');
    const targetId = to || (kind === 'message' ? companyCto(db())?.id : '');
    let pid = channel.startsWith('p:') ? channel.slice(2) : projectId;
    if (!pid && channel === 'company') {
      const candidates = targetId ? db().projects.filter((p) => projectRoster(db(), p).some((a) => a.id === targetId)) : db().projects;
      if (candidates.length === 1) pid = candidates[0].id;
      else if (targetId && candidates.length > 1) throw new Error('Chọn dự án trước');
      else if (targetId && !candidates.length) throw new Error('Agent này không thuộc dự án nào');
    }
    const project = pid ? store.project(pid) : null;
    if ((pid || channel.startsWith('p:')) && !project) throw new Error('Không có dự án này');
    const member = (id) => {
      if (!project) throw new Error('Chọn dự án trước');
      const a = projectRoster(db(), project).find((x) => x.id === id);
      if (!a) throw new Error('Agent này không thuộc dự án');
      return a;
    };
    if ((!mode || mode === 'message') && pureGreeting(body)) {
      if (to) member(to);
      const message = post({ body, to, projectId: pid || null, channel, read: !to });
      const report = post({ from: 'hypexus', to: 'commander', body: 'Xin chào! Hypexus đã nhận lời chào.', projectId: pid || null, channel });
      return { message, report };
    }
    if (kind === 'progress') {
      if (to) member(to);
      const question = post({ body: body || (to ? `@${nameOf(to)} báo cáo tiến độ` : 'Báo cáo tiến độ'), to: to || '', act: 'query', projectId: project?.id || null, channel });
      const report = post({ from: 'hypexus', to: 'commander', body: to ? agentReport(project, to) : progressReport(project ? [project] : db().projects), projectId: project?.id || null, channel });
      return { message: question, report };
    }
    if (kind === 'message') {
      const target = to ? member(to) : project && projectCoordinator(db(), project);
      if (!target) throw new Error('Chọn agent để nhắn');
      const m = engine.sendMessage({ from: 'commander', to: target.id, subject: `CEO: ${clip(body.split('\n')[0], 60)}`, body, scope, act: !implementationRequest(body) && (/\?\s*$/.test(body) || PROGRESS.test(body)) ? 'query' : 'request', projectId: project.id });
      m.channel = channel;
      store.save();
      return { message: m, ticket: m.task ? store.ticket(m.ticketId) : undefined };
    }
    if (!project) throw new Error('Chọn dự án để giao việc cho CTO');
    const title = clip(body.split('\n')[0], 120);
    if (directToMember && (to || !project.teamId)) throw new Error('Chọn CTO của phòng ban cho lệnh một thành viên');
    if (to) {
      // việc phụ giao thẳng cho một agent; gắn vào việc gốc đang mở để CTO tổng hợp khi mọi việc xong
      member(to);
      const root = openRoot(project.id);
      const ticket = engine.createTicket({ projectId: project.id, title: `${urgent ? '🔥 ' : ''}${title}`, scope, body, assignee: to, createdBy: 'commander', parentId: root?.id || null, priority });
      const message = post({ to, body, act: 'request', ticketId: ticket.id, projectId: project.id, channel, task: true, sub: true });
      return { message, ticket };
    }
    const coordinator = projectCoordinator(db(), project);
    if (!coordinator) throw new Error(project.teamId ? 'Chọn CTO đang bật ở trang Phòng ban' : 'Chưa có agent nào để nhận việc');
    if (project.teamId && directToMember !== true && !projectRoster(db(), project).some((a) => a.role === 'lead')) {
      throw new Error('Gán Tech Lead đang bật cho phòng ban của dự án để CTO chia việc');
    }
    const ticket = engine.createTicket({ projectId: project.id, title: `${urgent ? '🔥 ' : ''}${title}`, scope, body, singleMember: directToMember === true, assignee: coordinator.id, createdBy: 'commander', priority });
    const message = post({ to: coordinator.id, body, act: 'request', ticketId: ticket.id, projectId: project.id, channel, task: true });
    return { message, ticket };
  }

  return { channels, feed, send, membersOf, progressReport, agentReport, tasksOf };
}
