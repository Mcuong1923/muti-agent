// Mỗi màn hình dựng form một lần. Các lần cập nhật sau chỉ thay đổi phần dữ liệu.
import {
  $, esc, put, ago, STATUS, COLS, S, refresh, filterProject, setFilter, api, act, toast,
  agentName, kindBadge, statusBadge, projName, isRunning, overlapOf, projectSelect,
  agentSelect, agentState, stateDot, closeOnBackdrop, ticketCard, ticketPlan, childTickets, preferredAssignee, icon, brand, empty, ticketLink,
} from './ui.js';
import { command, messages } from './workspace.js';
import { teamPage, dialogForm, teamOptions, effortOptions, formatEffort, pickFolder } from './organization.js';
import { setupShell, resetShell, refreshShell, connection } from './shell.js';
import { lookupPage } from './lookups.js';
import { BRAND_SRC, roleMark, teamMark } from './marks.js';
import { usageText, usageGroups } from './ui.js';
import { bindMetrics, ciOptions } from './metrics-ui.js';
import { mountAccounts } from './accounts.js';

let tab = '', openTicket = null, ticketRequest = 0, returnToDesk = '';

// ================= Ticket =================
const tickets = {
  build() {
    return `<div class="row page-head"><div class="grow"><h1>Ticket</h1><p class="sub">Ticket direct chạy theo phạm vi tệp. Với dự án Git, thay đổi đã duyệt có thể gộp vào <span class="mono">${esc(S.integration)}</span>.</p></div>
    <div style="width:240px">${projectSelect('t-proj', filterProject, true)}</div><label class="inline"><input type="checkbox" id="t-old"> Hiện việc đã hủy</label></div>
    <div class="board" id="t-board"></div>`;
  },
  bind() {
    $('#t-proj').onchange = (e) => { setFilter(e.target.value); tickets.update(); };
    $('#t-old').onchange = () => tickets.update();
  },
  update() {
    const list = S.tickets.filter((t) => !filterProject || t.projectId === filterProject);
    const cols = $('#t-old').checked ? [...COLS, 'cancelled'] : COLS;
    $('#t-board').style.setProperty('--columns', cols.length);
    $('#t-board').innerHTML = cols.map((c) => {
      let items = list.filter((t) => t.status === c);
      items = c === 'done' || c === 'cancelled' ? items.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30) : items.sort((a, b) => (b.priority - a.priority) || (a.createdAt - b.createdAt));
      return `<div class="col"><h3><span class="s-${c}"><i></i>${STATUS[c]}</span><small>${items.length}</small></h3>${items.map((t) => ticketCard(t)).join('') || '<div class="no-tickets">Chưa có ticket</div>'}</div>`;
    }).join('');
  },
};

const noteDrafts = new Map();
async function showTicket(id) {
  const d = $('#drawer');
  const same = d.dataset.ticket === id && d.open;
  openTicket = id;
  const request = ++ticketRequest;
  const r = await api(`/hq/api/tickets/${id}`).catch((e) => { toast(e.message, true); return null; });
  if (!r || openTicket !== id || request !== ticketRequest) return;
  if (same && (d.querySelector('#d-note')?.value || d.querySelector('#d-note:focus, #d-to:focus, [aria-busy="true"]'))) return;
  const t = r.ticket, running = isRunning(t), ov = overlapOf(t);
  const can = (op) => ({
    approve: !running && ['review', 'blocked', 'waiting'].includes(t.status),
    reject: !running && ['review', 'blocked', 'done'].includes(t.status),
    retry: !running && ['blocked', 'todo', 'review'].includes(t.status),
    merge: t.status === 'done' && !t.merged && !!t.branch,
    cancel: !['done', 'cancelled'].includes(t.status),
    stop: running,
  }[op]);
  d.dataset.ticket = id;
  d.innerHTML = `<button class="icon-btn close" id="d-close" aria-label="Đóng ticket">${icon('close')}</button>
    <div class="row"><b class="mono">${esc(t.id)}</b>${statusBadge(t.status)}<span class="faint">${esc(projName(t.projectId))}</span></div>
    <h1 style="margin-top:8px">${esc(t.title)}</h1>
    <div class="row muted" style="margin:8px 0 14px">Giao cho ${kindBadge(t.assignee)} · bởi ${esc(agentName(t.createdBy))}${t.parentId ? ` · con của ${ticketLink(t.parentId)}` : ''}${t.dependsOn?.length ? ` · phụ thuộc ${t.dependsOn.map((x) => `${ticketLink(x)}`).join(', ')}` : ''}${t.branch ? ` · nhánh <span class="mono">${esc(t.branch)}</span>` : ''}${t.merged ? ' · <span class="s-done">đã gộp</span>' : ''}</div>
    <p class="muted">Phạm vi · ${esc(t.scope?.join(', ') || 'Toàn dự án')}</p>
    ${t.body ? `<div class="card pre">${esc(t.body)}</div>` : ''}
    ${ticketPlan(t)}
    ${childTickets(t.id)}
    ${t.result ? `<h2>Kết quả</h2><div class="card pre">${esc(t.result)}</div>` : ''}
    ${ov.length ? `<p class="warn">${icon('pending')} Sửa chung file với ${ov.map((o) => `${ticketLink(o.id)} (${esc(o.files.join(', '))})`).join('; ')}</p>` : ''}
    <h2>Thao tác</h2>
    <textarea id="d-note" aria-label="Ghi chú" rows="2" placeholder="Ghi chú / nhận xét gửi kèm (không bắt buộc)"></textarea>
    <div class="row" style="margin-top:8px">
      <button class="ok" data-op="approve" ${can('approve') ? '' : 'disabled'}>${icon('check')} Duyệt</button>
      <button data-op="reject" ${can('reject') ? '' : 'disabled'}>${icon('back')} Trả lại làm tiếp</button>
      <button data-op="retry" ${can('retry') ? '' : 'disabled'}>${icon('cycle')} Chạy lại</button>
      <button data-op="merge" ${can('merge') ? '' : 'disabled'}>${icon('branch')} Gộp vào ${esc(S.integration)}</button>
      <button data-op="stop" ${can('stop') ? '' : 'disabled'}>${icon('stop')} Dừng</button>
      <button class="danger" data-op="cancel" ${can('cancel') ? '' : 'disabled'}>Hủy</button>
    </div>
    <div class="row" style="margin-top:8px"><span class="muted">Giao lại cho</span><div style="width:280px">${agentSelect('d-to', t.assignee, t.projectId)}</div><button data-op="reassign" ${running ? 'disabled' : ''}>Giao lại</button></div>
    ${t.files?.length ? `<h2>File thay đổi (${t.files.length}) <button id="d-diff" class="link">Xem diff</button></h2><div class="card mono pre">${esc(r.diffStat || t.files.join('\n'))}</div><div id="d-difftext"></div>` : ''}
    <h2>Diễn biến</h2>${(t.notes || []).slice().reverse().map((n) => `<div class="note ${esc(n.kind)}"><div class="faint">${esc(agentName(n.by))} · ${new Date(n.at).toLocaleString('vi-VN')}</div><div class="pre">${esc(n.text)}</div></div>`).join('')}
    <h2>Lượt chạy</h2>${r.runs.length ? `<div class="table-wrap"><table><tr><th>Lượt</th><th>Agent</th><th>Loại</th><th>Token</th><th>Kết quả</th><th></th></tr>${r.runs.slice().reverse().map((x) => `<tr><td class="mono">${esc(x.id)}</td><td>${kindBadge(x.agentId)}</td><td>${x.mode === 'review' ? 'review' : 'làm'}</td><td>${esc(usageText(x.usage))}</td><td>${runStatus(x)} · ${x.tools} lệnh${x.cost ? ` · $${x.cost.toFixed(2)}` : ''}</td><td><button class="link" data-log="${esc(x.id)}">Log</button></td></tr>`).join('')}</table></div>` : '<div class="empty">Chưa chạy</div>'}
    <div id="d-log"></div>`;
  const note = $('#d-note');
  note.value = noteDrafts.get(id) || '';
  note.oninput = () => {
    if (note.value) noteDrafts.set(id, note.value);
    else noteDrafts.delete(id);
  };
  if (!d.open) d.showModal();
  const url = new URL(location.href); url.searchParams.set('ticket', id); history.replaceState(null, '', url);
  if (!same) d.scrollTop = 0;
  $('#d-close').onclick = () => d.close();
  for (const b of d.querySelectorAll('[data-op]')) b.onclick = act(async () => {
    const op = b.dataset.op;
    if (op === 'cancel' && !confirm(`Hủy ${t.id}? Worktree của ticket sẽ bị xóa (nhánh vẫn giữ).`)) return;
    const controls = [...d.querySelectorAll('[data-op]:enabled, #d-to:enabled')];
    const submitted = note.value;
    b.setAttribute('aria-busy', 'true');
    controls.forEach((el) => { el.disabled = true; });
    try {
      await api('/hq/api/tickets/action', { id: t.id, op, note: submitted.trim(), to: $('#d-to').value });
      if (noteDrafts.get(id) === submitted) noteDrafts.delete(id);
      if (note.value === submitted) note.value = '';
      toast('Đã xong');
    } finally {
      b.removeAttribute('aria-busy');
      controls.forEach((el) => { el.disabled = false; });
    }
    if (d.open && openTicket === t.id) await showTicket(t.id);
  });
  const df = $('#d-diff');
  if (df) df.onclick = act(async () => {
    const target = $('#d-difftext');
    const x = await api(`/hq/api/tickets/${t.id}/diff`);
    if (target.isConnected) target.innerHTML = `<div class="log mono pre">${esc(x.diff || '(trống)')}</div>`;
  });
}
async function showLog(id, where = '#d-log') {
  const el = $(where);
  if (!el) return;
  el.dataset.run = id;
  const x = await api(`/hq/api/runs/${id}/log`);
  if (!el.isConnected || el.dataset.run !== id) return;
  el.innerHTML = `<h2>Log ${esc(id)}</h2><div class="log mono pre">${esc(x.log || '(trống)')}</div>`;
  el.scrollIntoView({ behavior: 'smooth' });
}

// ================= Agent =================
const permissionLabels = { plan: 'Lập kế hoạch', createTicket: 'Tạo ticket', review: 'Duyệt code', merge: 'Gộp code', message: 'Nhắn tin' };
// Vai trò chạy bằng CLI (bàn Tra cứu & Tạo ảnh không phải agent nên chỉ đặt ở trang Phòng ban)
const agentRoles = () => Object.entries(S.roles).filter(([, role]) => !role.desk);
const departments = () => Object.entries(S.departments || {}).filter(([id]) => agentRoles().some(([, r]) => r.department === id));

function roleOptions(selected) {
  const entries = agentRoles();
  const option = ([key, role]) => `<option value="${esc(key)}" ${key === selected ? 'selected' : ''}>${esc(role.label)}</option>`;
  const grouped = departments().map(([id, department]) =>
    `<optgroup label="${esc(department.label)}">${entries.filter(([, r]) => r.department === id).map(option).join('')}</optgroup>`);
  return grouped.join('') + entries.filter(([, role]) => !S.departments?.[role.department]).map(option).join('');
}

function assignOptions(a) {
  const cur = new Set(a.perms?.assign || []);
  const choices = (opts) => opts.map(([key, label]) => `<label class="inline"><input type="checkbox" data-assign="${esc(key)}" ${cur.has(key) ? 'checked' : ''}> ${esc(label)}</label>`).join('');
  const group = (label, opts) => opts.length ? `<details class="assign-group" ${opts.some(([key]) => cur.has(key)) ? 'open' : ''}>
    <summary>${label}</summary><div class="perm">${choices(opts)}</div></details>` : '';
  return `<div class="perm">${choices([['*', 'Mọi agent'], ['self', 'Chính mình'], ['reports', 'Người dưới quyền']])}</div>
    ${group('Theo chuyên môn', departments().map(([id, d]) => [`department:${id}`, d.label]))}
    ${group('Theo vai trò', agentRoles().map(([id, r]) => [`role:${id}`, r.label]))}
    ${group('Chọn từng agent', S.agents.filter((x) => x.id !== a.id).map((x) => [x.id, x.name]))}`;
}

function departmentCards() {
  return departments().map(([id, department]) => {
    const roles = agentRoles().filter(([, role]) => role.department === id);
    const members = S.agents.filter((agent) => S.roles[agent.role]?.department === id);
    return `<section class="department-card">
      <div class="row">${icon(department.icon)}<h3>${esc(department.label)}</h3><span class="grow"></span><small>${members.length} agent</small></div>
      <div class="role-buttons">${roles.map(([key, role]) => `<button data-role-template="${esc(key)}" title="${esc(role.desc)}">${roleMark(key, '', true)}${esc(role.label)}</button>`).join('')}</div>
    </section>`;
  }).join('');
}
function agentForm(a, fresh = false) {
  const kinds = Object.entries(S.kinds).map(([k, v]) => `<option value="${k}" ${a.kind === k ? 'selected' : ''}>${esc(v.label)}${v.bin ? '' : ' (chưa cài)'}</option>`).join('');
  const projs = a.projects || ['*'];
  const p = a.perms || {};
  return `<div class="card member-card" data-agent="${esc(a.id || '')}">
    <div class="row">${brand(a)}<b style="font-size:16px">${esc(a.name || 'Agent mới')}</b>
      ${a.id && a.id !== a.name.toLowerCase() ? `<span class="faint mono">${esc(a.id)}</span>` : ''}
      <span class="grow"></span><span class="a-status faint"></span></div>
    <div class="grid2">
      <div><label>Tên</label><input name="name" value="${esc(a.name || '')}"></div>
      <div><label>Chạy bằng</label><select name="kind">${kinds}</select></div>
      <div><label>Vai trò</label><select name="role" aria-describedby="role-desc-${esc(a.id || 'new')}">${roleOptions(a.role)}</select></div>
      <div><label>Báo cáo cho</label><select name="reportsTo"><option value="">Bạn (CEO)</option>${S.agents.filter((x) => x.id !== a.id).map((x) => `<option value="${esc(x.id)}" ${a.reportsTo === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
      <div><label>Model</label><input name="model" list="models-${esc(a.id || 'new')}" value="${esc(a.model || '')}" placeholder="Mặc định của CLI"><datalist id="models-${esc(a.id || 'new')}"></datalist></div>
      <div><label>Mức suy luận</label><select name="effort">${effortOptions(a.effort)}</select></div>
      <div><label>Số việc chạy song song</label><select name="maxParallel">${[1, 2, 3, 4].map((n) => `<option ${Number(a.maxParallel || 1) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
    </div>
    <p class="role-desc" id="role-desc-${esc(a.id || 'new')}"></p>
    <label>Mức tự chủ</label>
    <select name="autonomy">
      <option value="edits" ${a.autonomy !== 'full' ? 'selected' : ''}>An toàn</option>
      <option value="full" ${a.autonomy === 'full' ? 'selected' : ''}>Toàn quyền</option>
    </select>
    <div class="autonomy-hint faint"></div>
    <label>Dự án được làm</label><div class="perm"><label class="inline"><input type="checkbox" name="teamOnly" ${a.teamOnly ? 'checked' : ''}> Chỉ nhận việc qua phòng ban</label><label class="inline"><input type="checkbox" data-proj="*" ${projs.includes('*') ? 'checked' : ''}> Tất cả</label>${S.projects.map((x) => `<label class="inline"><input type="checkbox" data-proj="${esc(x.id)}" ${projs.includes(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('')}</div>
    <label>Quyền</label><div class="perm">
      ${Object.entries(permissionLabels).map(([key, label]) => `<label class="inline"><input type="checkbox" name="p-${key}" ${(key === 'message' ? p.message !== false : p[key]) ? 'checked' : ''}> ${label}</label>`).join('')}
      <label class="inline"><input type="checkbox" name="enabled" ${a.enabled !== false ? 'checked' : ''}> Đang bật</label></div>
    <div class="assign-options"><label>Được giao việc cho</label>${assignOptions(a)}</div>
    <label>Chỉ dẫn riêng (thêm vào mọi lượt chạy)</label><textarea name="instructions" rows="3" placeholder="VD: Chuyên frontend React. Luôn chạy npm test trước khi báo xong.">${esc(a.instructions || '')}</textarea>
    <div class="row" style="margin-top:12px"><button class="primary" data-save>${fresh ? 'Thêm agent' : 'Lưu'}</button>${fresh ? '<button data-cancel>Bỏ</button>' : '<button class="danger" data-del>Xóa</button>'}</div>
  </div>`;
}
function readAgentForm(card) {
  const v = (n) => card.querySelector(`[name="${n}"]`);
  const projs = [...card.querySelectorAll('[data-proj]:checked')].map((x) => x.dataset.proj);
  return {
    id: card.dataset.agent || undefined, name: v('name').value.trim(), kind: v('kind').value, role: v('role').value, reportsTo: v('reportsTo').value,
    model: v('model').value.trim(), effort: v('effort').value, maxParallel: Number(v('maxParallel').value), autonomy: v('autonomy').dataset.previous || v('autonomy').value, enabled: v('enabled').checked,
    instructions: v('instructions').value, teamOnly: v('teamOnly').checked, projects: projs.includes('*') || !projs.length ? ['*'] : projs,
    perms: { ...Object.fromEntries(Object.keys(permissionLabels).map((key) => [key, v(`p-${key}`).checked])),
      assign: [...card.querySelectorAll('[data-assign]:checked')].map((x) => x.dataset.assign) },
  };
}
function orgTree() {
  const roots = S.agents.filter((a) => !a.reportsTo || !S.agents.some((x) => x.id === a.reportsTo));
  const node = (a, seen) => seen.has(a.id) ? '' : `<li><a class="badge" href="#agents" data-member="${esc(a.id)}">${brand(a)}${esc(a.name)}</a> <span class="faint">${esc(S.roles[a.role]?.label || a.role)}${a.enabled === false ? ' · tắt' : ''}</span>${(() => { const ks = S.agents.filter((x) => x.reportsTo === a.id); seen.add(a.id); return ks.length ? `<ul>${ks.map((k) => node(k, seen)).join('')}</ul>` : ''; })()}</li>`;
  return `<div class="org"><ul><li><span class="avatar">C</span> <b>Bạn (CEO)</b><ul>${roots.map((a) => node(a, new Set())).join('')}</ul></li></ul></div>`;
}
const agents = {
  build() {
    return `<div class="row page-head"><div class="grow"><h1>Agent &amp; vai trò</h1><p class="sub">Cài CLI, model, mức suy luận và quyền mặc định của agent.</p></div><button class="primary" id="a-add">${icon('plus')} Thêm agent</button></div>
    ${S.departments ? '' : '<p class="upgrade-note warn">Cần khởi động lại Hypexus để nạp danh mục phòng ban và vai trò mới.</p>'}
    <div id="a-new"></div>
    <div class="row team-section-head"><div class="grow"><h2>Thành viên</h2><p class="sub">Theo tuyến báo cáo: CEO → CTO → phòng ban → thành viên. Bấm vào một agent để chỉnh sửa.</p></div></div>
    <div id="a-roster" class="roster"></div>
    <div class="grid2"><div class="card"><h2 style="margin-top:0">Báo cáo mặc định</h2><div id="a-org"></div></div>
    <div class="card"><h2 style="margin-top:0">CLI trên máy</h2><div id="a-bins"></div></div></div>
    ${departments().length ? '<h2>Danh mục chuyên môn</h2><p class="role-help muted">Chọn một vai trò để thêm agent với bộ quyền mặc định.</p><div class="departments" id="a-departments"></div>' : ''}
    <div id="a-list" hidden></div><dialog class="form-dialog agent-dialog" id="agent-dialog"></dialog>`;
  },
  bind() {
    const addAgent = (role) => {
      const next = { kind: 'claude', role, perms: S.roles[role].perms, projects: ['*'] };
      if (role === 'cto') Object.assign(next, { kind: 'codex', model: S.recommend?.cto?.codex?.[0] || S.models?.codex?.[0]?.id, effort: 'medium' });
      if (role !== 'cto') next.reportsTo = preferredAssignee(S.agents.filter((a) => a.enabled !== false && (S.roles[a.role]?.commandPriority || a.role === 'lead')))?.id || '';
      $('#a-new').innerHTML = `<h2>Agent mới</h2>${agentForm(next, true)}`;
      wireAgentCard($('#a-new .card'), true);
      $('#a-new [name="name"]').focus();
    };
    $('#a-add').onclick = () => addAgent('dev');
    const catalog = $('#a-departments');
    if (catalog) catalog.onclick = (e) => {
      const choice = e.target.closest('[data-role-template]');
      if (choice) addAgent(choice.dataset.roleTemplate);
    };
    $('#a-roster').onclick = (e) => {
      const row = e.target.closest('[data-edit-agent]');
      if (row) agents.edit(row.dataset.editAgent);
    };
    const dialog = $('#agent-dialog');
    // Đóng hộp thoại thì trả form về danh sách ẩn để lần sau mở lại
    dialog.onclose = () => { for (const card of dialog.querySelectorAll('.member-card')) $('#a-list')?.append(card); };
    agents.render();
  },
  render() {
    const dialog = $('#agent-dialog');
    if (dialog?.open) dialog.close();
    $('#a-list').innerHTML = S.agents.map((a) => agentForm(a)).join('');
    for (const c of document.querySelectorAll('#a-list .card')) wireAgentCard(c, false);
  },
  edit(id) {
    const dialog = $('#agent-dialog'), card = document.querySelector(`.member-card[data-agent="${CSS.escape(id)}"]`);
    if (!dialog || !card) return;
    if (dialog.open) dialog.close();
    dialog.innerHTML = `<div class="row dialog-title"><h2 class="grow">Chỉnh sửa agent</h2>
      <button type="button" class="icon-btn bare dialog-close" data-close title="Đóng (Esc)" aria-label="Đóng">${icon('close')}</button></div>`;
    $('[data-close]', dialog).onclick = () => dialog.close();
    closeOnBackdrop(dialog);
    dialog.append(card);
    dialog.showModal();
    $('input', card)?.focus();
  },
  update() {
    put($('#a-roster'), roster());
    put($('#a-org'), orgTree());
    if ($('#a-departments')) put($('#a-departments'), departmentCards());
    put($('#a-bins'), Object.entries(S.kinds).map(([k, v]) => `
      <div class="tool-row">
        ${brand({ kind: k })}<b>${esc(v.label)}</b>
        ${v.bin ? `<span class="safe">${icon('check')} Đã tìm thấy</span>
          <span class="faint mono" title="${esc(v.bin)}">${esc(v.bin)}</span>` :
          `<a class="warn" href="#settings" data-configure="${esc(k)}">Đặt đường dẫn ${icon('external')}</a>
          <span class="faint">Chưa tìm thấy ${esc(k)} trên máy</span>`}
      </div>`).join(''));
    for (const c of document.querySelectorAll('.member-card[data-agent]')) {
      c.loadModels?.();
      const a = S.agents.find((x) => x.id === c.dataset.agent); if (!a) continue;
      $('.a-status', c).innerHTML = `${stateDot(a)}${agentState(a)[1]}${a.running.length ? ' · ' + a.running.map((r) => esc(r.ticket)).join(', ') : ''}`;
    }
  },
};
// ---- Sơ đồ thành viên: Ban điều hành → từng phòng ban → chưa xếp ----
const modelName = (a) => (a.model ? S.models?.[a.kind]?.find((m) => m.id === a.model)?.label || a.model : 'Model mặc định');
function rosterRow(a, title, effort, role) {
  return `<button type="button" class="roster-row" data-edit-agent="${esc(a.id)}" aria-label="Chỉnh sửa ${esc(a.name)}">
    <span class="roster-who">${brand(a)}<span><b>${esc(a.name)}</b><small class="faint mono">${esc(a.id)}</small></span></span>
    <span class="roster-role">${roleMark(role || a.role, S.roles[role || a.role]?.label, true)}<span>${esc(title || S.roles[a.role]?.label || a.role)}</span></span>
    <span class="roster-run">${esc(S.kinds[a.kind]?.label || a.kind)} · <b>${esc(modelName(a))}</b></span>
    <span class="roster-effort">${esc(formatEffort(effort || a.effort))}</span>
    <span class="roster-state">${stateDot(a)}${agentState(a)[1]}</span>
    <span class="roster-edit">${icon('edit')}</span></button>`;
}
function rosterGroup(mark, title, caption, rows, extra = '') {
  return `<section class="roster-group"><header class="row">${mark}<b>${title}</b><small class="faint grow">${caption}</small>${extra}</header>
    ${rows || '<p class="faint roster-empty">Chưa có agent.</p>'}</section>`;
}
function roster() {
  const byId = new Map(S.agents.map((a) => [a.id, a]));
  const cto = byId.get(S.ctoId);
  const placed = new Set((S.teams || []).flatMap((t) => t.positions.map((p) => p.agentId)).filter(Boolean));
  const head = `<div class="roster-head" aria-hidden="true"><span>Agent</span><span>Vị trí</span><span>Chạy bằng · Model</span><span>Suy luận</span><span>Trạng thái</span><span></span></div>`;
  const leadership = rosterGroup(roleMark('cto', 'Ban điều hành'), 'Ban điều hành', 'Báo cáo cho bạn (CEO)', cto ? rosterRow(cto, 'CTO toàn công ty', '', 'cto') : '',
    cto ? '' : '<a href="#teams" class="warn">Chưa chọn CTO</a>');
  const teams = (S.teams || []).map((team, index) => {
    const seats = team.positions.filter((p) => !S.roles[p.role]?.desk)
      .sort((x, y) => (y.role === 'lead') - (x.role === 'lead'));
    const filled = seats.filter((p) => byId.has(p.agentId));
    const empty = seats.filter((p) => !byId.has(p.agentId));
    const desk = team.positions.find((p) => S.roles[p.role]?.desk);
    const projects = S.projects.filter((p) => p.teamId === team.id).length;
    return rosterGroup(teamMark(index, team.name), esc(team.name), `${filled.length}/${seats.length} vị trí · ${projects} dự án${desk ? ' · có bàn tra cứu' : ''}`,
      filled.map((p) => rosterRow(byId.get(p.agentId), p.title, p.effort, p.role)).join('')
        + (empty.length ? `<p class="roster-vacant faint">Còn trống: ${empty.map((p) => esc(p.title)).join(', ')}</p>` : ''),
      `<a href="#teams" data-team="${esc(team.id)}">Mở phòng ban</a>`);
  }).join('');
  const loose = S.agents.filter((a) => a.id !== S.ctoId && !placed.has(a.id));
  const free = rosterGroup(`<span class="hx-free">${icon('inbox')}</span>`, 'Chưa xếp phòng ban', 'Nhận việc trực tiếp từ CTO hoặc được gán vào vị trí ở trang Phòng ban',
    loose.map((a) => rosterRow(a)).join(''));
  return head + leadership + teams + free;
}

function wireAgentCard(card, fresh) {
  const loadModels = () => {
    $('datalist', card).innerHTML = (S.models?.[$('[name=kind]', card).value] || [])
      .map((model) => `<option value="${esc(model.id)}">${esc(model.label)}</option>`).join('');
  };
  $('[name=kind]', card).addEventListener('change', loadModels);
  card.loadModels = loadModels; // danh sách model của Antigravity có thể về sau khi trang đã dựng
  loadModels();
  for (const field of card.querySelectorAll('input:not([type="checkbox"]), select, textarea')) {
    const label = field.previousElementSibling;
    if (label?.matches('label')) label.htmlFor = field.id = `agent-${card.dataset.agent}-${field.name}`;
  }
  const kind = $('[name="kind"]', card), role = $('[name="role"]', card), autonomy = $('[name="autonomy"]', card);
  const explain = () => {
    const agy = kind.value === 'agy', hint = $('.autonomy-hint', card);
    const info = S.roles[role.value], restricted = Boolean(info.readOnly);
    const forced = restricted ? 'edits' : agy ? 'full' : '';
    if (forced) {
      if (!autonomy.disabled) autonomy.dataset.previous = autonomy.value;
      autonomy.value = forced;
    } else if (autonomy.disabled) {
      autonomy.value = autonomy.dataset.previous || 'edits';
      delete autonomy.dataset.previous;
    }
    autonomy.disabled = Boolean(forced);
    const full = autonomy.value === 'full';
    hint.textContent = restricted ? 'Chế độ rà soát tĩnh. Agent bàn giao báo cáo qua ticket.' :
      agy ? 'Antigravity chạy với chế độ tự duyệt công cụ.' :
      full ? 'Agent có thể chạy lệnh, cài gói và thay đổi tệp mà không hỏi lại.' :
      'Claude chỉ sửa tệp và dùng lệnh hq được phép. Codex chạy trong sandbox.';
    hint.classList.toggle('warn', full);
    $('.brand-icon', card).src = BRAND_SRC[kind.value] || `/hq/${kind.value}.svg`;
    $('.role-desc', card).textContent = [S.departments?.[info.department]?.label, info.desc].filter(Boolean).join(' · ');
    for (const key of ['plan', 'createTicket', 'review', 'merge']) {
      const field = $(`[name="p-${key}"]`, card);
      field.disabled = restricted || (key === 'plan' && !S.departments);
      if (restricted) field.checked = false;
    }
    $('.assign-options', card).hidden = restricted;
  };
  kind.onchange = autonomy.onchange = explain;
  explain();
  for (const key of ['proj', 'assign']) {
    const choices = [...card.querySelectorAll(`[data-${key}]`)];
    for (const choice of choices) choice.onchange = () => {
      if (!choice.checked) return;
      for (const option of choices) {
        if (option !== choice && (choice.dataset[key] === '*' || option.dataset[key] === '*')) option.checked = false;
      }
    };
  }
  role.onchange = (e) => {   // đổi vai trò: đặt lại quyền theo mặc định của vai trò
    const p = S.roles[e.target.value].perms;
    for (const k of Object.keys(permissionLabels)) card.querySelector(`[name="p-${k}"]`).checked = !!p[k];
    for (const x of card.querySelectorAll('[data-assign]')) x.checked = p.assign.includes(x.dataset.assign);
    for (const group of card.querySelectorAll('.assign-group')) group.open = Boolean($('[data-assign]:checked', group));
    explain();
  };
  card.querySelector('[data-save]').onclick = act(async () => {
    const b = readAgentForm(card);
    if (!b.name) throw new Error('Đặt tên cho agent');
    if (!$('[data-proj]:checked', card)) throw new Error('Chọn ít nhất một dự án hoặc chọn “Tất cả”');
    await api('/hq/api/agents', b); toast('Đã lưu');
    if (fresh && tab === 'agents') $('#a-new').innerHTML = '';
    await refresh();
    if (tab === 'agents') { agents.render(); agents.update(); }
  });
  const del = card.querySelector('[data-del]');
  if (del) del.onclick = act(async () => {
    if (!confirm('Xóa agent này?')) return;
    await api('/hq/api/agents/delete', { id: card.dataset.agent });
    await refresh();
    if (tab === 'agents') { agents.render(); agents.update(); }
  });
  const cancel = card.querySelector('[data-cancel]');
  if (cancel) cancel.onclick = () => { $('#a-new').innerHTML = ''; };
}

// ================= Dự án =================
const teams = teamPage(update);
const briefFields = (p, prefix) => `<div><label for="${prefix}-objective">Mục tiêu</label><textarea id="${prefix}-objective" name="objective" rows="2" maxlength="4000" placeholder="Kết quả muốn đạt được">${esc(p?.objective)}</textarea></div>
  <div><label for="${prefix}-requirements">Yêu cầu</label><textarea id="${prefix}-requirements" name="requirements" rows="2" maxlength="8000" placeholder="Tiêu chí nghiệm thu và ràng buộc">${esc(p?.requirements)}</textarea></div>`;

const projects = {
  build() {
    return `<h1>Dự án</h1><p class="sub">Chọn một thư mục trên máy. Agent có thể sửa trực tiếp trong thư mục (không đụng tới git), hoặc làm trên nhánh riêng rồi gộp vào <span class="mono">${esc(S.integration)}</span>.</p>
    <form class="card add-project"><h2>Thêm dự án</h2><div class="grid2"><div><label for="p-name">Tên dự án</label><input id="p-name" placeholder="VD: bot_page" maxlength="60"></div>
    <div><label for="p-path">Thư mục dự án</label><div class="folder-field"><input id="p-path" placeholder="/Users/…/testcode/botpage" required><button type="button" id="p-browse">${icon('folder')} Chọn thư mục</button></div></div>
    <div class="project-team-field"><label for="p-team">Phòng ban phụ trách</label><select id="p-team">${teamOptions('')}</select></div>
    <div><label for="p-mode">Cách làm việc</label><select id="p-mode"><option value="direct" selected>Sửa trực tiếp trong thư mục · không commit, không tạo nhánh</option><option value="git">Qua git · mỗi việc một nhánh, tự commit, gộp vào ${esc(S.integration)}</option></select></div>${briefFields(null, 'p')}</div>
    <div class="row project-actions"><label class="inline"><input type="checkbox" id="p-create"> Tạo thư mục nếu chưa có</label><span class="grow"></span><button class="primary" id="p-add" type="submit">${icon('plus')} Thêm dự án</button></div></form>
    <div id="p-list"></div><dialog class="form-dialog" id="project-config"></dialog><dialog class="form-dialog folder-dialog" id="project-folders"></dialog>`;
  },
  bind() {
    const form = $('.add-project'), submit = $('#p-add');
    $('#p-browse').onclick = () => pickFolder($('#project-folders'), $('#p-path'));
    form.onsubmit = act(async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      const name = $('#p-name').value.trim(), repoPath = $('#p-path').value.trim();
      if (!repoPath) { $('#p-path').focus(); throw new Error('Nhập đường dẫn thư mục dự án'); }
      submit.disabled = true;
      try {
        const { project } = await api('/hq/api/projects', {
          name, repoPath, create: $('#p-create').checked, teamId: $('#p-team').value, workMode: $('#p-mode').value,
          objective: $('#p-objective').value, requirements: $('#p-requirements').value,
        });
        const destination = returnToDesk;
        if (form.isConnected) (destination === 'messages' ? messages : command).setProject(project.id);
        await update();
        if (!form.isConnected) return;
        form.reset();
        toast('Đã thêm dự án');
        if (destination) show(destination);
      } finally { submit.disabled = false; }
    });
  },
  update() {
    const teamField = $('#p-team');
    put(teamField, teamOptions(teamField.value));
    const list = $('#p-list');
    if (!S.projects.length) { list.innerHTML = empty('folder', 'Chưa có dự án'); return; }
    // Mỗi dự án có ô ghi chú và bản diff riêng. Giữ nguyên cả hai khi trạng thái Git thay đổi.
    $('.empty', list)?.remove();
    const existing = new Map([...list.children].map((el) => [el.dataset.repo, el]));
    for (const p of S.projects) {
      let card = existing.get(p.id);
      if (!card) {
        card = document.createElement('section');
        card.className = 'card';
        card.dataset.repo = p.id;
        card.innerHTML = `<div class="repo-head"></div><div id="pd-${esc(p.id)}"></div>
          <div class="memory"></div>
          <form class="row memory-form"><input class="grow" placeholder="Thêm ghi chú cho cả đội" aria-label="Ghi chú cho ${esc(p.name)}" data-pmem="${esc(p.id)}" maxlength="1000">
          <button type="submit">${icon('plus')} Thêm</button></form>`;
        list.append(card);
        const form = $('form', card), input = $('input', form), submit = $('button', form);
        form.onsubmit = act(async (e) => {
          e.preventDefault();
          const text = input.value.trim();
          if (!text || submit.disabled) return;
          submit.disabled = true;
          try {
            await api('/hq/api/projects/memory', { id: p.id, op: 'add', text });
            if (input.value.trim() === text) input.value = '';
            toast('Đã thêm ghi chú');
            await update();
          } finally { submit.disabled = false; }
        });
      }
      existing.delete(p.id);
      const st = p.status || {}, open = S.tickets.filter((t) => t.projectId === p.id && !['done', 'cancelled'].includes(t.status)).length;
      const team = S.teams?.find((t) => t.id === p.teamId);
      put($('.repo-head', card), `<div class="row"><b style="font-size:16px">${esc(p.name)}</b><span class="faint mono">${esc(p.repoPath)}</span><span class="grow"></span><span class="faint">${open} ticket đang mở</span></div>
      <div class="row project-actions">${team ? `<a href="#teams" class="badge" data-team="${esc(team.id)}">${icon('users')}${esc(team.name)}</a>` : '<span class="badge">Chưa gán phòng ban</span>'}
        <button type="button" data-pconfig="${esc(p.id)}">Phòng ban &amp; yêu cầu</button><a href="#command" data-command-project="${esc(p.id)}">Ra lệnh</a></div>
      ${p.objective || p.requirements ? `<dl class="project-brief">${p.objective ? `<dt>Mục tiêu</dt><dd class="pre">${esc(p.objective)}</dd>` : ''}${p.requirements ? `<dt>Yêu cầu</dt><dd class="pre">${esc(p.requirements)}</dd>` : ''}</dl>` : ''}
      <div class="row project-actions">${p.workMode === 'direct' ? `<span class="badge">${icon('folder')} Sửa trực tiếp trong thư mục · không dùng git</span><span class="faint">Các ticket có phạm vi ghi tách biệt có thể chạy cùng lúc.</span>` : st.repo ? `<span class="badge">nhánh gốc: <span class="mono">${esc(p.baseBranch)}</span></span><span class="badge ${st.ahead ? 'warn' : ''}">${st.ahead || 0} commit chờ gộp vào ${esc(p.baseBranch)}</span>
        <button data-pdiff="${esc(p.id)}">Xem thay đổi</button><button class="primary" data-pmerge="${esc(p.id)}" ${st.ahead ? '' : 'disabled'}>Gộp vào ${esc(p.baseBranch)}</button>` : `<span class="s-blocked">Chưa phải repo git</span><button data-pinit="${esc(p.id)}">Khởi tạo git</button>`}
        <span class="grow"></span><button class="danger" data-pdel="${esc(p.id)}">Xóa khỏi HQ</button></div>`);
      put($('.memory', card), `<h2>Bộ nhớ chung</h2>${(p.memory || []).map((m, i) => `<div class="row" style="margin-bottom:4px"><span class="faint">${esc(agentName(m.by))}</span><span class="grow">${esc(m.text)}</span><button class="link" data-pmemdel="${esc(p.id)}" data-i="${i}">Xóa</button></div>`).join('') || '<div class="faint">Bạn và các agent có thể thêm ghi chú cho dự án này.</div>'}`);
    }
    for (const card of existing.values()) card.remove();
    const on = (sel, fn) => { for (const b of document.querySelectorAll(sel)) b.onclick = act(() => fn(b)); };
    on('[data-pconfig]', (b) => {
      const p = S.projects.find((item) => item.id === b.dataset.pconfig);
      const dialog = $('#project-config');
      dialogForm(dialog, p.name, `<label for="pc-team">Phòng ban phụ trách</label><select id="pc-team" name="teamId">${teamOptions(p.teamId || '')}</select>
        ${briefFields(p, 'pc')}`, async (data) => {
        await api('/hq/api/projects/team', { id: p.id, ...data });
        dialog.close();
        toast('Đã lưu phòng ban và yêu cầu');
        await update();
      });
    });
    on('[data-pinit]', async (b) => { await api('/hq/api/projects/init-git', { id: b.dataset.pinit }); toast('Đã khởi tạo git'); });
    on('[data-pmerge]', async (b) => { const p = S.projects.find((x) => x.id === b.dataset.pmerge); if (!confirm(`Gộp ${S.integration} vào ${p.baseBranch} của ${p.name}?`)) return; await api('/hq/api/projects/merge-base', { id: p.id }); toast('Đã gộp'); });
    on('[data-pdel]', async (b) => { if (!confirm('Xóa dự án khỏi Hypexus? (không xóa file của bạn)')) return; await api('/hq/api/projects/delete', { id: b.dataset.pdel }); });
    on('[data-pdiff]', async (b) => {
      const target = $(`#pd-${b.dataset.pdiff}`);
      const x = await api(`/hq/api/projects/${b.dataset.pdiff}/integration-diff`);
      if (target.isConnected) target.innerHTML = `<div class="log mono pre" style="margin-top:10px"><button class="close icon-btn" aria-label="Đóng thay đổi" data-hide-diff>${icon('close')}</button>${esc(x.stat || 'Không có thay đổi')}</div>`;
    });
    list.onclick = (e) => e.target.closest('[data-hide-diff]')?.closest('.log').remove();
    on('[data-pmemdel]', async (b) => { await api('/hq/api/projects/memory', { id: b.dataset.pmemdel, op: 'del', index: Number(b.dataset.i) }); });
  },
};

// ================= Lượt chạy =================
function runStatus(run) {
  if (run.stopReason) return '<span class="warn">' + esc(run.stopReason.code + ' · ' + run.stopReason.reason) + '</span>';
  if (run.status !== 'running') return esc(run.status);
  return run.slow ? '<span class="badge warn">chậm</span> ' + esc(run.slow.reason) : '<span class="dot on"></span>đang chạy';
}

const runs = {
  build() { return `<h1>Lượt chạy</h1><section class="card" aria-labelledby="metrics-title"><h2 id="metrics-title">Hiệu suất đội</h2><div class="grid2"><div><label for="metrics-project">Dự án</label><select id="metrics-project"><option value="">Tất cả dự án</option>${S.projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></div><div><label for="metrics-parent">Ticket cha</label><select id="metrics-parent"><option value="">Tất cả đợt</option>${S.tickets.map((t) => `<option value="${esc(t.id)}">${esc(t.id)} · ${esc(t.title)}</option>`).join('')}</select></div><div><label for="metrics-from">Từ giờ</label><input id="metrics-from" type="datetime-local"></div><div><label for="metrics-to">Đến giờ</label><input id="metrics-to" type="datetime-local"></div></div><button type="button" id="metrics-load">Xem hiệu suất</button><div id="metrics-result" aria-live="polite"></div><p class="faint">Review và tỉ lệ trả lại tính theo ticket được tạo trong khoảng; lượt chạy và cổng tính theo phần thời gian nằm trong khoảng.</p></section><p class="sub">Theo dõi tiến độ và xem nhật ký các lượt làm việc hoặc review. I: đầu vào gồm cache; C: đọc cache; W: ghi cache; U: đầu vào chưa cache; O: đầu ra. Không cộng I với C hoặc W. Chỉ hiển thị các lượt còn lưu.</p><div id="stall-summary"></div><div id="usage-summary"></div><div class="table-wrap"><table class="runs-table"><thead><tr><th>Lượt</th><th>Agent</th><th>Ticket</th><th>Vai trò / mục đích</th><th>Token</th><th>Trạng thái</th><th>Bắt đầu</th><th>Tóm tắt</th><th></th></tr></thead><tbody id="r-list"></tbody></table></div><div id="r-log"></div>`; },
  bind() {
    bindMetrics();
  },
  update() {
    const m = S.stallMetrics;
    if (m) $('#stall-summary').innerHTML = `<h2>Hiệu suất xử lý lượt chậm</h2>
      <div class="table-wrap"><table><thead><tr><th>B1 · Cảnh báo</th><th>B2 · Dừng</th><th>Lý do</th><th>Phút đã dùng</th><th>Phút tiết kiệm ước tính</th></tr></thead>
      <tbody><tr><td>${m.b1}</td><td>${m.b2}</td><td>${esc(Object.entries(m.reasons).map(([code,n]) => code + ' × ' + n).join(', ') || '—')}</td><td>${m.lostMin.toFixed(1)}</td><td>${m.savedMin.toFixed(1)}</td></tr></tbody></table></div>
      <p class="faint">Ước tính theo thời gian còn lại khi dừng sớm. Chỉ tính các lượt còn lưu.</p>`;
    $('#usage-summary').innerHTML = ['ticketId', 'agentId', 'kind'].map((key) => {
      const label = { ticketId: 'Ticket', agentId: 'Agent', kind: 'CLI' }[key];
      const rows = usageGroups(S.runs, key).map((g) => `<tr><td>${esc(g.name)}</td><td>${g.count}</td>${['I', 'C', 'W', 'U', 'O'].map((f) => `<td>${esc(g.values[f] == null ? 'chưa có' : g.values[f].toLocaleString('vi-VN'))}${g.missing[f] ? ` <span class="faint">(thiếu ${g.missing[f]} lượt)</span>` : ''}</td>`).join('')}</tr>`).join('');
      return `<details><summary>Token theo ${label}</summary><div class="table-wrap"><table><thead><tr><th>${label}</th><th>Lượt</th><th>I</th><th>C</th><th>W</th><th>U</th><th>O</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
    }).join('');
    $('#r-list').innerHTML = S.runs.slice().reverse().map((r) => `<tr><td class="mono">${esc(r.id)}</td><td>${kindBadge(r.agentId)}${r.model || r.effort ? `<small class="run-model faint">${esc(r.model || 'Model mặc định')} · ${formatEffort(r.effort)}</small>` : ''}</td><td>${ticketLink(r.ticketId)}</td><td>${esc(r.role || 'chưa có')} · ${esc(r.intent || (r.mode === 'review' ? 'review' : 'chưa có'))}</td><td>${esc(usageText(r.usage))}</td>
      <td>${runStatus(r)} · ${r.tools} lệnh</td><td class="faint">${ago(r.startedAt)} trước</td><td class="faint" style="max-width:360px">${esc((r.summary || '').slice(0, 200))}</td>
      <td><button class="link" data-rlog="${esc(r.id)}">Xem log</button>${r.status === 'running' ? ` · <button class="link danger" data-rstop="${esc(r.id)}">Dừng</button>` : ''}</td></tr>`).join('');
    if (!S.runs.length) $('#r-list').innerHTML = `<tr><td colspan="9">${empty('pulse', 'Chưa có lượt chạy')}</td></tr>`;
    for (const a of document.querySelectorAll('[data-rlog]')) a.onclick = act(() => showLog(a.dataset.rlog, '#r-log'));
    for (const a of document.querySelectorAll('[data-rstop]')) a.onclick = act(() => api('/hq/api/runs/stop', { id: a.dataset.rstop }));
  },
};

// ================= Cài đặt =================
let unmountAccounts = () => {};
const settings = {
  build() {
    const s = S.settings;
    const driveProjects = Array.isArray(s.driveBridge?.projectIds) ? s.driveBridge.projectIds : [];
    return `<h1>Cài đặt</h1><p class="sub">Thiết lập quy trình làm việc của đội agent.</p><section class="card accounts-card" id="accounts-settings"></section><div class="card settings"><h2>Điều phối</h2>
    <label class="inline"><input type="checkbox" id="s-auto" ${s.autoRun ? 'checked' : ''}> Tự chạy ticket (tắt để tạm dừng cả đội)</label><br>
    <label class="inline"><input type="checkbox" id="s-review" ${s.requireReview !== false ? 'checked' : ''}> Yêu cầu reviewer hoặc trưởng nhóm duyệt ticket có thay đổi code</label><br>
    <label class="inline"><input type="checkbox" id="s-merge" ${s.autoMerge !== false ? 'checked' : ''}> Tự gộp ticket đã duyệt vào ${esc(S.integration)}</label>
    <label for="s-ci">Tự đẩy CI</label><select id="s-ci">${ciOptions(s.ciAutoPush)}</select>
    <div class="grid2"><div><label for="s-max">Số agent tối đa chạy cùng lúc</label><input id="s-max" type="number" min="1" max="12" value="${s.maxConcurrent}"></div>
    <div><label for="s-timeout">Giới hạn im lặng (tối đa 10 phút, 20 khi CPU con trên 5%)</label><input id="s-timeout" type="number" min="5" max="10" value="${Math.min(s.runTimeoutMin || 10, 10)}"></div></div>
    <h2>Thời hạn mỗi lượt (phút)</h2><p class="faint">Áp dụng từ lượt kế tiếp. Vé có ETA dùng 1,5 lần ETA.</p>
    <div class="grid2">${Object.entries({ lead: 'Lead lập kế hoạch', dev: 'Lập trình', frontend: 'Giao diện', devops: 'Vận hành', tester: 'Kiểm thử', review: 'Duyệt' }).map(([key, label]) =>
      `<div><label for="box-${key}">${label}</label><input type="number" id="box-${key}" data-box="${key}" min="1" max="1440" value="${esc(s.timeBoxes[key])}"></div>`).join('')}</div>
    <h2>Đường dẫn CLI</h2>
    ${Object.entries(S.kinds).map(([k, v]) => `<label for="bin-${k}">${esc(v.label)} · <span class="mono">${esc(v.bin || 'không tìm thấy')}</span></label><input id="bin-${k}" data-bin="${k}" value="${esc(s.bins?.[k] || '')}" placeholder="Để trống để tự tìm">`).join('')}
    <h2>Bàn Tra cứu &amp; Tạo ảnh (Gemini API)</h2>
    <p class="faint">Agent dùng <span class="mono">hq ask</span> / <span class="mono">hq image</span> để tra tài liệu hoặc xin ảnh mà không tốn token của CLI lập trình.
      Lấy key tại <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a>. Quota của Gemini API tách riêng với Antigravity; vượt gói miễn phí sẽ tính tiền theo tài khoản Google Cloud của bạn.
      Key được lưu trên máy này (data/hq/db.json) và không gửi ra trang web.</p>
    <div class="grid2"><div><label for="g-key">Gemini API key ${S.desk?.hasKey ? '<span class="safe">· đã lưu</span>' : ''}</label>
      <input id="g-key" type="password" autocomplete="off" placeholder="${S.desk?.hasKey ? 'Để trống để giữ key hiện tại' : 'Dán key bắt đầu bằng AIza…'}"></div>
      <div><label for="g-mode">Cách trả lời</label><select id="g-mode">
        <option value="auto" ${S.desk?.mode !== 'manual' ? 'selected' : ''}>Gemini API trước, lỗi hoặc hết quota thì chuyển tay</option>
        <option value="manual" ${S.desk?.mode === 'manual' ? 'selected' : ''}>Luôn chuyển tay qua web chat</option></select></div>
      <div><label for="g-text">Model tra cứu</label><input id="g-text" list="g-text-models" value="${esc(S.desk?.textModel || '')}" placeholder="Tự chọn model đầu tiên"><datalist id="g-text-models"></datalist></div>
      <div><label for="g-image">Model tạo ảnh</label><input id="g-image" list="g-image-models" value="${esc(S.desk?.imageModel || '')}" placeholder="Tự chọn model ảnh đầu tiên"><datalist id="g-image-models"></datalist></div></div>
    <div class="row" style="margin-top:8px">${S.desk?.hasKey ? '<button type="button" id="g-load">Tải danh sách model</button><button type="button" class="danger" id="g-clear">Xóa key</button>' : ''}<span class="grow"></span></div>
    <h2>Cầu nối Drive</h2>
    <p class="faint">Chỉ đồng bộ Markdown qua thư mục Drive riêng Hypexus-Bridge; không chọn hay đưa repo hoặc data vào thư mục này. Chỉ cấp quyền cho người tin cậy theo từng tệp cần trao đổi.</p>
    <p class="faint">Trong thư mục dự án: câu hỏi ở hoi/L-*.md, trả lời tại tra-loi/L-*.md; kế hoạch đặt tại ke-hoach/*.md. Đặt phản hồi chung tại hoi/phan-hoi-&lt;slug&gt;.md (slug chỉ gồm chữ ASCII thường, số và dấu gạch ngang) để tạo ticket CTO; tệp đã giao được lưu tại hoi/da-giao/.</p>
    <p class="faint">Yêu cầu rà soát được tạo từ trang Tra cứu tại duyet/R-&lt;uuid&gt;.md và không sửa sau khi xuất. Đặt câu trả lời cùng mã tại hoi/R-&lt;uuid&gt;.md; mỗi mã chỉ được nhận một lần, tạo ticket CTO gắn ticket gốc và chuyển tệp vào hoi/da-giao/.</p>
    <label class="inline"><input type="checkbox" id="drive-enabled" ${s.driveBridge?.enabled ? 'checked' : ''}> Bật cầu nối Drive</label>
    <label for="drive-path">Đường dẫn thư mục Drive</label><input id="drive-path" value="${esc(s.driveBridge?.path || '')}" placeholder="/đường/dẫn/tuyệt/đối" aria-describedby="drive-path-help">
    <p id="drive-path-help" class="faint">Nhập đường dẫn tuyệt đối tới thư mục Hypexus-Bridge riêng trên máy chạy Hypexus khi bật cầu nối.</p>
    <fieldset aria-describedby="drive-project-help"><legend>Dự án được trao đổi qua Drive</legend>
    <p id="drive-project-help" class="faint">Chỉ chọn dự án bạn định chia sẻ; không có dự án nào được tự chọn. Để trống để không trao đổi dự án nào. Thay đổi quyền không xóa các tệp đã xuất trước đó.</p>
    ${(S.projects || []).map((p) => `<label class="inline"><input type="checkbox" name="drive-project" value="${esc(p.id)}" ${driveProjects.includes(p.id) ? 'checked' : ''}> ${esc(p.name)} · ${esc(p.id)}</label>`).join('') || '<p class="faint">Chưa có dự án.</p>'}</fieldset>
    <div class="row" style="margin-top:14px"><span class="grow"></span><button class="primary" id="s-save">Lưu cài đặt</button></div></div>`;
  },
  bind() {
    unmountAccounts = mountAccounts($('#accounts-settings'));
    $('#s-save').onclick = act(async () => {
      const bins = {}; for (const i of document.querySelectorAll('[data-bin]')) if (i.value.trim()) bins[i.dataset.bin] = i.value.trim();
      const gemini = { apiKey: $('#g-key').value, mode: $('#g-mode').value, textModel: $('#g-text').value, imageModel: $('#g-image').value };
      const driveBridge = { enabled: $('#drive-enabled').checked, path: $('#drive-path').value.trim(), projectIds: [...document.querySelectorAll('[name=drive-project]:checked')].map((input) => input.value) };
      const timeBoxes = Object.fromEntries([...document.querySelectorAll('[data-box]')].map(el => [el.dataset.box, Number(el.value)]));
      await api('/hq/api/settings', { timeBoxes, autoRun: $('#s-auto').checked, requireReview: $('#s-review').checked, autoMerge: $('#s-merge').checked, ciAutoPush: $('#s-ci').value === 'auto' ? null : $('#s-ci').value === 'on', maxConcurrent: Number($('#s-max').value), runTimeoutMin: Number($('#s-timeout').value), bins, gemini, driveBridge });
      toast('Đã lưu'); await update();
      if (tab === 'settings') show(tab, true);
    });
    if ($('#g-load')) $('#g-load').onclick = act(async () => {
      const { text, image } = await api('/hq/api/desk/models', {});
      const fill = (id, list) => { $(id).innerHTML = list.map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join(''); };
      fill('#g-text-models', text);
      fill('#g-image-models', image);
      toast(`Có ${text.length} model tra cứu, ${image.length} model ảnh. Bấm vào ô model để chọn.`);
    });
    if ($('#g-clear')) $('#g-clear').onclick = act(async () => {
      if (!confirm('Xóa Gemini API key? Yêu cầu tra cứu sẽ chuyển tay cho bạn.')) return;
      await api('/hq/api/settings', { gemini: { clearKey: true } });
      toast('Đã xóa key'); await update();
      if (tab === 'settings') show(tab, true);
    });
  },
  update() {},
  leave() { unmountAccounts(); },
};

const lookups = lookupPage(update);
const TABS = { command, tickets, lookups, teams, agents, projects, messages, runs, settings };

function show(name, rebuild = false) {
  if (!Object.hasOwn(TABS, name)) name = 'command';
  if (tab === name && !rebuild) { resetShell(); return; }
  TABS[tab]?.leave?.();
  if (tab === 'projects') returnToDesk = '';
  tab = name;
  location.hash = tab;
  for (const a of document.querySelectorAll('#nav a')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  const main = $('#main');
  main.classList.toggle('desk', tab === 'command' || tab === 'messages');
  main.innerHTML = TABS[tab].build();
  main.scrollTop = 0;
  TABS[tab].bind();
  TABS[tab].update();
  resetShell();
}

let connected = false;
async function update() {
  await refresh();
  refreshShell();
  connection(connected);
  TABS[tab].update();
  const drawer = $('#drawer');
  if (openTicket && drawer.open && !drawer.querySelector('#d-note:focus, #d-to:focus, .log') &&
      !$('#d-note').value && $('#d-to').value === S.tickets.find((t) => t.id === openTicket)?.assignee) {
    showTicket(openTicket);
  }
}
function navigate(e) {
  if (!S) return;
  const target = e.target.closest('[data-open], [data-log], [data-queue], a[href^="#"]');
  if (!target || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  const data = target.dataset;
  if (data.open) { showTicket(data.open); return; }
  if (data.log) { showLog(data.log).catch((err) => toast(err.message, true)); return; }
  if (data.queue) { show('command'); command.openView(data.queue); return; }
  const from = tab;
  if (data.commandProject) command.setProject(data.commandProject);
  show(target.hash.slice(1));
  if (data.team) teams.select(data.team);
  if (tab === 'command') command.openView('compose');
  if (data.add === 'agent') $('#a-add').click();
  if (data.add === 'project') {
    returnToDesk = ['command', 'messages'].includes(from) ? from : '';
    if (data.forTeam) $('#p-team').value = data.forTeam;
    $('#p-name').focus();
  }
  if (data.project) $(`[data-repo="${CSS.escape(data.project)}"]`)?.scrollIntoView({ block: 'start' });
  if (data.configure) $(`#bin-${CSS.escape(data.configure)}`)?.focus();
  if (data.member && tab === 'agents') agents.edit(data.member);
}

setupShell();
document.addEventListener('click', navigate);
$('#drawer').onclose = () => { openTicket = null; ticketRequest++; const url = new URL(location.href); if (url.searchParams.has('ticket')) { url.searchParams.delete('ticket'); history.replaceState(null, '', url); } };
window.addEventListener('hashchange', () => { if (S && location.hash.slice(1) !== tab) show(location.hash.slice(1)); });

(async () => {
  try {
    await refresh();
    refreshShell();
    show(location.hash.slice(1));
    const ticket = new URLSearchParams(location.search).get('ticket');
    if (ticket && /^T-\d+$/.test(ticket)) await showTicket(ticket);
  } catch (e) {
    $('#main').innerHTML = `<div class="empty">Không tải được dữ liệu. ${esc(e.message)}<button id="reload">Thử lại</button></div>`;
    $('#reload').onclick = () => location.reload();
    return;
  }
  // Trình duyệt chỉ cho khoảng 6 kết nối tới cùng một địa chỉ. Tab đang ẩn trả lại kết nối nhận cập nhật,
  // nếu không thì mở nhiều tab Hypexus sẽ làm tab mới đứng ở trạng thái đang tải.
  let timer, es = null;
  const sync = () => update().catch(() => connection(false));
  const listen = () => {
    if (es) return;
    es = new EventSource('/hq/stream');
    es.onopen = () => { connected = true; connection(true); };
    es.onerror = () => { connected = false; connection(false); };
    es.onmessage = () => { clearTimeout(timer); timer = setTimeout(sync, 150); };
  };
  const release = () => { es?.close(); es = null; };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) release();
    else { listen(); sync(); }
  });
  window.addEventListener('pagehide', release);
  if (!document.hidden) listen();
  setInterval(() => { if (!document.hidden) sync(); }, 15000);
})();
