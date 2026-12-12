// Giữ nguyên vùng soạn lệnh khi nhận dữ liệu mới từ máy chủ.
import {
  $, S, esc, put, ago, icon, empty, brand, stateDot, agentState, agentLink, agentName, ticketLink,
  ticketCard, ticketPlan, childTickets, projectAgents, preferredAssignee, statusBadge, filterProject, cmdKey, pending, active, inbox, unread, api, act, toast,
} from './ui.js';
import { formatEffort } from './organization.js';

const COMMAND = {
  compose: ['edit', 'Lệnh mới', 'Lệnh'],
  need: ['pending', 'Cần bạn xử lý', 'Cần xử lý'],
  live: ['pulse', 'Đang chạy', 'Đang chạy'],
  inbox: ['inbox', 'Hộp thư của bạn', 'Hộp thư'],
};
const MESSAGES = {
  all: ['chat', 'Tất cả tin nhắn', 'Tất cả'],
  received: ['inbox', 'Đã nhận', 'Đã nhận'],
  sent: ['external', 'Đã gửi', 'Đã gửi'],
  team: ['users', 'Giữa các agent', 'Nội bộ'],
};
const permissions = { plan: 'Lập kế hoạch', createTicket: 'Tạo ticket', review: 'Duyệt code', merge: 'Gộp code', message: 'Nhắn tin' };
const byId = (id) => S.agents.find((a) => a.id === id);
const quickReplies = new Map();

function roster(selected, projectId) {
  return projectAgents(projectId).map((a) => `<button class="agent-line ${a.id === selected ? 'selected' : ''}" data-pick="${esc(a.id)}" aria-pressed="${a.id === selected}">
    <span class="agent-image">${brand(a)}</span>
    <span class="name"><b>${esc(a.name)}</b><small>${esc(a.positionTitle || (a.name === S.roles[a.role]?.label ? S.kinds[a.kind]?.label : S.roles[a.role]?.label))}</small></span>
    ${stateDot(a)}</button>`).join('') || '<a href="#agents" data-add="agent">Thêm agent</a>';
}
function recentTicket(t) {
  return `<button class="recent" data-open="${esc(t.id)}"><span>${esc(t.title)}</span>
    <small><span class="mono">${esc(t.id)}</span> · ${esc(agentName(t.assignee))}<time>${ago(t.updatedAt)}</time></small></button>`;
}
function details(agent, ticketsTab, project) {
  if (ticketsTab) {
    const tasks = S.tickets.filter((t) => (!project || t.projectId === project.id) &&
      (!agent || t.assignee === agent.id || t.reviewer === agent.id)).reverse();
    return `<div class="side-title"><h2>${agent ? 'Ticket của agent' : 'Tất cả ticket'}</h2><a href="#tickets">Xem bảng</a></div>
      ${tasks.map((t) => ticketCard(t)).join('') || empty('ticket', 'Chưa có ticket')}`;
  }
  const line = (label, content) => `<div class="info-line"><dt>${label}</dt><dd>${content}</dd></div>`;
  if (!agent) return `<div class="side-title"><h2>Thành viên</h2><a href="#agents">Quản lý</a></div>
      ${roster('', project?.id)}<p class="muted">Agent có quyền làm dự án có thể nhận ticket trả lời khi bạn nhắn tin.</p>`;
  const a = agent, p = a.perms || {}, role = S.roles[a.role] || {};
  const team = S.teams?.find((t) => t.id === project?.teamId);
  const assign = (p.assign || []).map((id) => {
    if (team && a.role === 'cto' && id === '*') return 'Tech Lead phụ trách';
    if (team && a.role === 'lead' && id.startsWith('department:')) return '';
    if (id.startsWith('department:')) return S.departments?.[id.slice(11)]?.label || id;
    if (id.startsWith('role:')) return S.roles[id.slice(5)]?.label || id;
    return { '*': 'Mọi agent', self: 'Chính mình', reports: 'Người dưới quyền' }[id] || agentName(id);
  }).filter(Boolean);
  const full = !role.readOnly && (a.kind === 'agy' || a.autonomy === 'full');
  return `<div class="side-title"><h2>Thông tin agent</h2>${agentLink(a)}</div>
    <dl>
      ${line('Công cụ', `${brand(a)}${esc(S.kinds[a.kind]?.label)}`)}
      ${line('Vai trò', esc(a.positionTitle || role.label || a.role))}
      ${team ? line('Phòng ban', `<a href="#teams" data-team="${esc(team.id)}">${esc(team.name)}</a>`) : ''}
      ${line('Model', esc(a.model || 'Mặc định'))}
      ${line('Mức suy luận', formatEffort(a.effort))}
      ${line('Mức tự chủ', `<span class="tag ${full ? 'warn' : 'safe'}">${icon(full ? 'pending' : 'shield')}${full ? 'Toàn quyền' : role.readOnly ? 'Rà soát' : 'An toàn'}</span>`)}
      ${line('Đang chạy', `${a.running.length} / ${a.maxParallel || 1} việc`)}
      ${line('Báo cáo cho', esc(agentName(a.reportsTo || 'commander')))}
    </dl>
    <div class="side-title"><h2>Quyền hạn</h2></div>
    <div class="permission-list">${Object.entries(permissions).map(([key, label]) => {
      const allowed = key === 'message' ? p.message !== false : !!p[key];
      return `<div class="${allowed ? '' : 'muted'}"><span class="permission ${allowed ? 'granted' : ''}" role="img" aria-label="${allowed ? 'Có quyền' : 'Không có quyền'}">${icon(allowed ? 'check' : 'close')}</span>${label}</div>`;
    }).join('')}</div>
    <div class="side-title"><h2>Được giao việc cho</h2></div>
    <div class="delegate">${icon('users')}<span>${esc(p.createTicket && assign.length ? assign.join(', ') : 'Không ai')}</span></div>
    ${project ? `<div class="side-title"><h2>Dự án</h2><a href="#projects" data-project="${esc(project.id)}">Chi tiết</a></div>
      <div class="delegate">${icon('folder')}<span>${esc(project.name)}<small>${esc(project.baseBranch)}</small></span></div>` : ''}`;
}

function bubble(m, reply = false) {
  const self = m.from === 'commander', agent = byId(m.from);
  const target = m.to === 'broadcast' ? 'Cả đội' : agentName(m.to);
  return `<article class="message ${self ? 'self' : ''}" data-msg="${esc(m.id)}">
    <header>${self ? '<span class="avatar">C</span>' : agent ? brand(agent) : icon('chat')}
      <b>${esc(agentName(m.from))}</b>${reply ? '' : `<span>→ ${esc(target)}</span>`}
      <time title="${new Date(m.at).toLocaleString('vi-VN')}">${ago(m.at)} trước</time>
      ${m.ticketId ? ticketLink(m.ticketId) : ''}
      ${!m.read && m.to === 'commander' ? '<span class="dot busy" title="Chưa đọc"></span>' : ''}</header>
    <div class="bubble">${m.subject ? `<b>${esc(m.subject)}</b>` : ''}<div class="pre">${esc(m.body)}</div></div>
    ${reply && agent ? `<form class="reply" data-mid="${esc(m.id)}">
      <input data-reply="${esc(m.from)}" aria-label="Trả lời ${esc(agent.name)}" placeholder="Trả lời ${esc(agent.name)}…" value="${esc(quickReplies.get(m.id) || '')}">
      <button class="icon-btn bare" aria-label="Gửi trả lời">${icon('up')}</button></form>` : ''}
  </article>`;
}
function liveCard({ a, r, run }) {
  return `<div class="card run-preview"><div class="row">${brand(a)}<b>${esc(a.name)}</b>${ticketLink(r.ticket)}
    ${r.mode === 'review' ? statusBadge('review') : ''}<span class="grow"></span>
    <span class="faint">${run ? `${ago(run.startedAt)} · ${run.tools} lệnh` : ''}</span></div>
    <div class="mono pre">${esc((run?.tail || []).slice(-8).join('\n'))}</div></div>`;
}
function welcome(title, text, link = '', button = '') {
  return `<div class="welcome">
    ${link ? '<div class="project-art" aria-hidden="true"></div>' : `<span class="hero-icon">${icon('terminal')}</span>`}
    <h2>${esc(title)}</h2><p>${esc(text)}</p>
    ${link ? `<a class="primary" href="#${link}" data-add="${link === 'projects' ? 'project' : 'agent'}">${icon('plus')}${button}</a>` : ''}
  </div>`;
}
function commandFeed(a, project) {
  if (!project) return welcome('Thêm dự án đầu tiên', 'Kết nối thư mục dự án để bắt đầu giao việc cho các agent.', 'projects', 'Thêm dự án');
  if (project.teamId && !project.coordinatorId && !a) {
    return `<div class="welcome"><span class="hero-icon">${icon('branch')}</span><h2>Chọn CTO điều phối</h2>
      <p>Bổ nhiệm CTO toàn công ty để nhận lệnh cho dự án này.</p><a href="#teams" data-team="${esc(project.teamId)}">Quản lý phòng ban</a></div>`;
  }
  if (!a) return welcome('Chưa có agent nhận lệnh', 'Thêm hoặc bật một agent để giao việc cho dự án này.', 'agents', 'Thêm agent');
  const orders = S.tickets.filter((t) => t.createdBy === 'commander' && t.kind !== 'msg' &&
    t.projectId === project.id && t.assignee === a.id).slice(-30);
  if (!orders.length) return welcome(`Giao việc cho ${a.name}`, a.perms?.plan ?
    'Nhập mục tiêu và tiêu chí nghiệm thu. Kế hoạch và tiến độ từng việc sẽ hiện tại đây.' : 'Mô tả việc cần làm và kết quả bạn mong muốn ở bên dưới.');
  const ids = new Set(orders.map((t) => t.id));
  const timeline = orders.map((t) => ({ at: t.createdAt, html: `<article class="message self">
    <header><span class="avatar">C</span><b>Bạn</b><time>${ago(t.createdAt)} trước</time>${ticketLink(t.id)}${statusBadge(t.status)}</header>
    <button class="bubble" data-open="${esc(t.id)}"><b>${esc(t.title)}</b>${t.body !== t.title ? `<span class="pre">${esc(t.body)}</span>` : ''}</button>
    ${ticketPlan(t, true)}
    ${childTickets(t.id)}</article>` }));
  for (const m of S.messages) if (ids.has(m.ticketId) && (m.from === 'commander' || m.to === 'commander')) {
    timeline.push({ at: m.at, html: bubble(m) });
  }
  return timeline.sort((x, y) => x.at - y.at).map((x) => x.html).join('');
}

function desk(chat) {
  const prefix = chat ? 'm' : 'c', views = chat ? MESSAGES : COMMAND;
  const first = chat ? 'all' : 'compose';
  let view = first, infoTab = false, selected = chat ? 'broadcast' : '', projectId = '', signature = '', draft = {}, scrollToEnd = true;
  let direct = false, previousFilter = filterProject;
  const element = (name) => $(`#${prefix}-${name}`);
  const options = () => {
    if (!S.projects.some((p) => p.id === projectId)) projectId = filterProject || S.projects[0]?.id || '';
    const project = S.projects.find((p) => p.id === projectId);
    const enabled = projectAgents(projectId);
    if (selected !== 'broadcast' && !enabled.some((a) => a.id === selected)) {
      if (selected) toast('Agent đã tắt hoặc không có quyền làm dự án này.', true);
      selected = chat ? 'broadcast' : project?.teamId ? project.coordinatorId || '' : preferredAssignee(enabled)?.id || '';
      direct = false;
    }
    const html = (chat ? '<option value="broadcast">Cả đội</option>' : '') + enabled.map((a) =>
      `<option value="${esc(a.id)}">${esc(a.name)} · ${esc(a.positionTitle || S.roles[a.role]?.label)} (${esc(S.kinds[a.kind]?.label)})</option>`).join('');
    const projects = S.projects.map((p) => {
      const team = S.teams?.find((t) => t.id === p.teamId);
      return `<option value="${esc(p.id)}">${esc(p.name)}${team ? ` · ${esc(team.name)}` : ''}</option>`;
    }).join('');
    const next = JSON.stringify([html, projects]);
    if (next !== signature) {
      element('to').innerHTML = html;
      element('proj').innerHTML = projects;
      signature = next;
    }
    element('to').value = selected;
    element('proj').value = projectId;
  };
  function openView(next) {
    view = next;
    scrollToEnd = true;
    update();
  }
  function pick(id) {
    if (id !== 'broadcast' && !projectAgents(projectId).some((a) => a.id === id)) return;
    selected = id;
    direct = chat && id !== 'broadcast';
    openView(first);
    if (!chat && matchMedia('(min-width: 861px)').matches) element('body').focus();
  }
  function build() {
    if (previousFilter !== filterProject) {
      if (filterProject) { projectId = filterProject; selected = chat ? 'broadcast' : ''; }
      previousFilter = filterProject;
    }
    signature = '';
    scrollToEnd = true;
    return `<div class="workspace">
      <section class="queue">
        <div class="queue-title"><h1>${chat ? 'Tin nhắn' : 'Bảng lệnh'}</h1>
          <button id="new-entry" class="icon-btn" title="${chat ? 'Soạn tin' : 'Soạn lệnh mới'}" aria-label="${chat ? 'Soạn tin' : 'Soạn lệnh mới'}">${icon('plus')}</button>
        </div>
        <div id="views">${Object.entries(views).map(([id, [symbol, label, short]]) =>
          `<button data-view="${id}">${icon(symbol)}<span>${label}</span><span class="short">${short}</span><small hidden></small></button>`).join('')}</div>
        <div class="queue-group"><div class="side-title"><h2>Đội agent</h2><a href="#agents" data-add="agent" class="icon-btn bare" title="Thêm agent" aria-label="Thêm agent">${icon('plus')}</a></div>
          <div id="roster"></div></div>
        <div class="queue-group"><div class="side-title"><h2>${chat ? 'Tin gần đây' : 'Lệnh gần đây'}</h2>${icon('history')}</div>
          <div id="recent"></div></div>
      </section>
      <section class="conversation">
        <div class="desk-head">
          <div class="identity picker"><span id="recipient"></span>${icon('down')}<select id="${prefix}-to" aria-label="${chat ? 'Gửi tới' : 'Giao cho'}"></select></div>
          <h2 id="view-name" hidden></h2>
          <div class="grow"></div>
          <div class="project-picker picker" title="Dự án">${icon('folder')}<span></span>${icon('down')}<select id="${prefix}-proj" aria-label="Dự án"></select></div>
          <a href="#projects" class="project-picker" id="no-project" aria-label="Quản lý dự án" data-add="project">${icon('folder')}<span>Dự án</span>${icon('external')}</a>
          <button class="link" id="c-readall" aria-label="Đánh dấu đã đọc" title="Đánh dấu đã đọc" hidden>${icon('double')}<span>Đánh dấu đã đọc</span></button>
          <button class="icon-btn" id="info-toggle" aria-controls="inspector" aria-expanded="false" title="Thông tin và ticket" aria-label="Thông tin và ticket">${icon('panel')}</button>
        </div>
        <div id="feed"><div class="feed-content"></div></div>
        <div class="compose-wrap"><div class="composer">
          ${chat ? '' : `<input id="c-title" aria-label="Tiêu đề (không bắt buộc)" placeholder="Tiêu đề (không bắt buộc)" value="${esc(draft.title)}">`}
          <textarea id="${prefix}-body" aria-label="${chat ? 'Nội dung' : 'Lệnh'}" rows="${chat ? 2 : 3}" placeholder="${chat ? 'Nhập tin nhắn…' : 'Mô tả việc cần làm, kết quả mong muốn và ràng buộc…'}">${esc(draft.body)}</textarea>
          <div class="composer-foot">
            ${chat ? `<span class="faint" id="send-target"></span>` : `<label class="inline priority"><input type="checkbox" id="c-prio" ${draft.priority ? 'checked' : ''}>${icon('flag')}Ưu tiên cao</label>`}
            <span class="grow"></span><kbd>${cmdKey} ↵</kbd>
            <button class="primary" id="${prefix}-send">${chat ? 'Gửi' : 'Ra lệnh'}${icon('up')}</button>
          </div>
        </div></div>
      </section>
      <aside id="inspector" aria-label="Thông tin và ticket">
        <div class="info-head"><div class="segmented"><button data-detail="info">Thông tin</button><button data-detail="tickets">Ticket</button></div>
          <button class="icon-btn bare" id="info-close" aria-label="Đóng thông tin">${icon('close')}</button></div>
        <div id="details"></div>
      </aside>
    </div>`;
  }
  function bind() {
    $('#new-entry').onclick = () => { openView(first); element('body').focus(); };
    $('#views').onclick = (e) => {
      const mode = e.target.closest('[data-view]')?.dataset.view;
      if (!mode) return;
      direct = false;
      openView(mode);
    };
    $('.workspace').addEventListener('click', (e) => {
      const target = e.target.closest('[data-pick]');
      if (target) pick(target.dataset.pick);
      const detail = e.target.closest('[data-detail]');
      if (detail) { infoTab = detail.dataset.detail === 'tickets'; update(); }
    });
    element('to').onchange = (e) => pick(e.target.value);
    element('proj').onchange = (e) => { projectId = e.target.value; selected = chat ? 'broadcast' : ''; openView(view); };
    $('#c-readall').onclick = act(() => api('/hq/api/messages/read', {}));
    $('.composer').onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing && (e.metaKey || e.ctrlKey)) { e.preventDefault(); element('send').click(); }
    };
    element('send').onclick = act(async (event) => {
      const send = event.currentTarget, input = element('body'), title = $('#c-title'), priority = $('#c-prio');
      const body = input.value.trim(), to = selected;
      if (!body && !title?.value.trim()) { input.focus(); throw new Error(chat ? 'Nhập tin nhắn trước khi gửi' : 'Nhập lệnh hoặc tiêu đề trước khi gửi'); }
      if (!chat && !projectId) throw new Error('Hãy thêm dự án trước khi ra lệnh');
      if (!to) throw new Error('Chọn agent nhận lệnh');
      send.disabled = true;
      try {
        if (chat) {
          await api('/hq/api/messages', { to, body, projectId });
          view = first;
          direct = to !== 'broadcast';
          toast('Đã gửi');
        } else {
          const r = await api('/hq/api/command', { projectId, to, title: title.value.trim(), body, priority: priority.checked ? 5 : 0 });
          title.value = '';
          toast(`Đã tạo ${r.ticket.id} → ${agentName(r.ticket.assignee)}`);
        }
        input.value = '';
        if (!input.isConnected) draft = {};
        scrollToEnd = true;
      } finally { send.disabled = false; }
    });
    $('#feed').oninput = (e) => {
      if (e.target.matches('[data-reply]')) quickReplies.set(e.target.form.dataset.mid, e.target.value);
    };
    $('#feed').onsubmit = act(async (e) => {
      e.preventDefault();
      const form = e.target, input = $('input', form), m = S.messages.find((item) => item.id === form.dataset.mid);
      if (!m || !input.value.trim() || input.disabled) return;
      input.disabled = true;
      try {
        await api('/hq/api/messages', { to: m.from, body: input.value.trim(), ticketId: m.ticketId || null, projectId: m.projectId || null });
        input.value = '';
        quickReplies.delete(m.id);
        toast('Đã gửi');
      } finally { input.disabled = false; }
    });
  }
  function feedHTML(a, project) {
    if (chat) {
      const filtered = S.messages.filter((m) => {
        if (view === 'received') return m.to === 'commander';
        if (view === 'sent') return m.from === 'commander';
        if (view === 'team') return m.from !== 'commander' && m.to !== 'commander';
        return !direct || !a || m.from === a.id || m.to === a.id;
      });
      return filtered.slice(-200).map((m) => bubble(m)).join('') || empty('chat', 'Chưa có tin nhắn');
    }
    if (view === 'need') return pending().map((t) => ticketCard(t, true)).join('') || empty('check', 'Không có việc cần bạn xử lý');
    if (view === 'live') return active().map(liveCard).join('') || empty('pulse', 'Không có agent đang chạy');
    if (view === 'inbox') return inbox().slice(-30).reverse().map((m) => bubble(m, true)).join('') || empty('inbox', 'Chưa có tin nhắn');
    return commandFeed(a, project);
  }
  function update() {
    options();
    const a = projectAgents(projectId).find((member) => member.id === selected), project = S.projects.find((p) => p.id === projectId);
    const team = S.teams?.find((t) => t.id === project?.teamId);
    const composing = chat || view === first;
    const counts = { need: pending().length, live: active().length, inbox: unread().length, received: unread().length };
    for (const el of document.querySelectorAll('[data-view]')) {
      const id = el.dataset.view;
      el.setAttribute('aria-pressed', !direct && id === view);
      $('small', el).hidden = counts[id] === undefined;
      $('small', el).textContent = counts[id] ?? '';
    }
    put($('#roster'), roster(selected, projectId));
    const recent = chat ? S.messages.slice(-8).reverse().map((m) => `<button class="recent" data-pick="${esc(byId(m.from)?.id || byId(m.to)?.id || 'broadcast')}">
      <span>${esc(m.subject || m.body)}</span><small>${esc(agentName(m.from))}<time>${ago(m.at)}</time></small></button>`) :
      S.tickets.filter((t) => t.createdBy === 'commander' && t.kind !== 'msg').slice(-8).reverse().map(recentTicket);
    put($('#recent'), recent.join('') || `<p class="muted">${chat ? 'Chưa có tin nhắn' : 'Chưa có lệnh nào'}</p>`);
    $('.identity').hidden = !composing;
    put($('#recipient'), a ? `<span class="agent-image">${brand(a)}</span><span class="name"><b>${esc(a.name)}</b><small>${stateDot(a)}${agentState(a)[1]}${a.effort ? ' · ' + formatEffort(a.effort) : ''}</small></span>` :
      `${icon('users')}<b>${selected === 'broadcast' ? 'Cả đội' : 'Chọn agent'}</b>`);
    $('.project-picker.picker').hidden = !composing || !project;
    $('.project-picker.picker span').textContent = project ? `${project.name}${team ? ` · ${team.name}` : ''}` : '';
    $('#no-project').hidden = !composing || !!project;
    $('#view-name').hidden = composing;
    $('#view-name').textContent = views[view][1];
    $('#c-readall').hidden = !['received', 'inbox'].includes(view);
    $('#c-readall').disabled = !counts.inbox;
    $('.compose-wrap').hidden = !composing;
    if (chat) $('#send-target').textContent = selected ? `Gửi tới ${a?.name || team?.name || 'cả đội'}` : 'Chọn người nhận';
    for (const el of document.querySelectorAll('[data-detail]')) el.setAttribute('aria-pressed', (el.dataset.detail === 'tickets') === infoTab);
    put($('#details'), details(a, infoTab, project));
    const feed = $('#feed'), content = $('.feed-content');
    const bottom = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 40;
    content.id = chat ? 'm-list' : 'c-' + view;
    put(content, feedHTML(a, project));
    if (composing && (bottom || scrollToEnd)) feed.scrollTop = feed.scrollHeight;
    else if (scrollToEnd) feed.scrollTop = 0;
    scrollToEnd = false;
  }
  function leave() {
    draft = { body: element('body').value, title: $('#c-title')?.value, priority: $('#c-prio')?.checked };
  }
  return { build, bind, update, openView, leave, setProject(id) { projectId = id; selected = chat ? 'broadcast' : ''; view = first; previousFilter = filterProject; } };
}

export const command = desk(false);
export const messages = desk(true);
