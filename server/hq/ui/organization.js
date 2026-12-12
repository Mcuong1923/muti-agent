import { $, S, esc, put, api, toast, icon, brand, agentName, ticketLink, ago, closeOnBackdrop } from './ui.js';
import { roleMark, teamMark } from './marks.js';
import { budgetRows, DEFAULT_BUDGET_ORDER } from './budget.js';

export const formatEffort = (effort) => ({ low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' })[effort] || 'Mặc định CLI';

const option = (id, title, value) => `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(title)}</option>`;

export function effortOptions(current, inherit = 'Mặc định CLI') {
  return option('', inherit, current) + (S.efforts || []).map((effort) => option(effort, formatEffort(effort), current)).join('');
}

export function teamOptions(current, empty = 'Chưa gán phòng ban') {
  return option('', empty, current) + (S.teams || []).map((team) => option(team.id, team.name, current)).join('');
}

export function dialogForm(dialog, title, fields, save, remove) {
  dialog.innerHTML = `<form><div class="row dialog-title"><h2 class="grow">${esc(title)}</h2>
    <button type="button" class="icon-btn bare" data-close aria-label="Đóng">${icon('close')}</button></div>
    <div class="dialog-fields">${fields}</div>
    <div class="row dialog-actions">${remove ? '<button type="button" class="danger" data-delete>Xóa</button>' : ''}<span class="grow"></span>
      <button type="button" data-close>Hủy</button><button type="submit" class="primary">Lưu</button></div>
    <p role="alert" class="warn form-error" hidden></p></form>`;
  for (const button of dialog.querySelectorAll('[data-close]')) button.onclick = () => dialog.close();
  const form = $('form', dialog), error = $('.form-error', dialog);
  const run = async (button, work) => {
    if (form.dataset.saving) return;
    form.dataset.saving = 'true';
    button.disabled = true;
    error.hidden = true;
    try { await work(); }
    catch (err) { error.hidden = false; error.textContent = err.message; }
    finally { button.disabled = false; delete form.dataset.saving; }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    return run($('button[type=submit]', form), () => save(Object.fromEntries(new FormData(form))));
  };
  if (remove) $('[data-delete]', form).onclick = (e) => run(e.currentTarget, remove);
  closeOnBackdrop(dialog);
  if (!dialog.open) dialog.showModal();
  return form;
}

const modelInfo = (kind, id) => S.models?.[kind]?.find((m) => m.id === id) || { id, label: id };

function memberCaption(agent, effort) {
  if (!agent) return '<span class="faint">Chưa gán agent</span>';
  return `<a class="role-agent" href="#agents" data-member="${esc(agent.id)}">${brand(agent)}<b>${esc(agent.name)}</b></a>
    <span class="faint model-caption">${esc(S.kinds[agent.kind]?.label)} · ${esc(agent.model ? modelInfo(agent.kind, agent.model).label : 'Model mặc định')} · ${formatEffort(effort || agent.effort)}${agent.enabled === false ? ' · Đang tắt' : ''}</span>`;
}

function deskCaption(projects) {
  const ids = new Set(projects.map((p) => p.id));
  const waiting = (S.lookups || []).filter((l) => l.status === 'pending' && ids.has(l.projectId)).length;
  const d = S.desk || {};
  const source = d.hasKey && d.mode !== 'manual' ? `Gemini API${d.textModel ? ` · ${d.textModel}` : ''}` : 'Chuyển tay qua Gemini/ChatGPT web';
  return `<span class="role-agent">${roleMark('librarian', 'Bàn tra cứu', true)}<b>Bàn tra cứu</b></span><span class="faint model-caption">${esc(source)}</span>
    ${waiting ? `<a href="#lookups" class="badge">${waiting} yêu cầu chờ</a>` : ''}`;
}

const resetFormat = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });

function budgetWindow({ label, pct, resetsAt }) {
  if (pct === null) return `<div class="budget-bar"><span>${esc(label)}</span><small class="budget-value faint">Chưa có dữ liệu</small></div>`;
  const level = pct >= 95 ? 'bad' : pct >= 80 ? 'warn' : 'ok';
  const reset = resetsAt === null ? null : new Date(resetsAt);
  return `<div class="budget-bar"><span>${esc(label)}</span><em class="budget-value">${pct}%</em>
    <i class="lv-${level}" aria-hidden="true"><b style="width:${pct}%"></b></i>
    <small class="budget-reset faint">${reset
      ? `Đặt lại lúc <time datetime="${reset.toISOString()}">${resetFormat.format(reset)}</time>`
      : 'Giờ đặt lại · Chưa có dữ liệu'}</small></div>`;
}

export function budgetCard(quota, kinds, standby) {
  const rows = budgetRows(quota);
  const cards = rows.map(({ kind, account, out, windows }, i) => {
    const label = esc(kinds[kind]?.label || kind);
    const bars = windows.map(budgetWindow).join('') || '<div class="faint">Chưa có dữ liệu</div>';
    return `<div class="budget-kind${out ? ' is-out' : ''}"><div class="row"><span class="budget-rank">${i + 1}</span>${brand({ kind })}<b>${label}</b>
      ${out ? '<span class="badge warn">Hết hạn mức</span>' : ''}<span class="grow"></span>
      <button type="button" class="icon-btn bare" data-order="${esc(kind)}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Ưu tiên ${label} hơn"><span class="order-desktop">←</span><span class="order-mobile">↑</span></button>
      <button type="button" class="icon-btn bare" data-order="${esc(kind)}" data-dir="1" ${i === rows.length - 1 ? 'disabled' : ''} aria-label="Giảm ưu tiên ${label}" title="Giảm ưu tiên"><span class="order-desktop">→</span><span class="order-mobile">↓</span></button></div>
      ${account ? `<small class="budget-account faint">${esc(account)}</small>` : ''}${bars}</div>`;
  });
  return `<div class="row"><div class="grow"><h2 style="margin:0">Ngân sách token</h2><p class="faint" style="margin:2px 0 0">Thứ tự này ưu tiên CLI khi chia việc, không thay đổi thứ tự tài khoản trong Văn phòng 3D. Khi hết hạn mức, việc có thể chuyển sang Nhóm dự phòng.</p></div>
    <button type="button" data-standby>${icon('users')} ${standby ? 'Bổ sung Nhóm dự phòng' : 'Tạo Nhóm dự phòng'}</button></div>
    <div class="budget-grid">${cards.join('')}</div>`;
}

export function teamPage(sync) {
  let selected = localStorage.getItem('hq-department') || '';
  const teams = () => S.teams || [];
  const agent = (id) => S.agents.find((a) => a.id === id);
  const linked = (id) => S.projects.filter((p) => p.teamId === id);
  const current = () => teams().find((t) => t.id === selected);

  function select(id) {
    selected = id;
    localStorage.setItem('hq-department', id);
    update();
  }

  async function save(path, data, message) {
    const result = await api(path, data);
    if (result.team && data.op !== 'delete') {
      selected = result.team.id;
      localStorage.setItem('hq-department', selected);
    }
    $('#team-dialog')?.close();
    toast(message);
    await sync();
  }

  function editTeam(team) {
    const fields = `<label for="team-name">Tên phòng ban</label><input id="team-name" name="name" required maxlength="80" value="${esc(team?.name)}">
      <label for="team-description">Phạm vi phụ trách</label><textarea id="team-description" name="description" rows="3" maxlength="1200">${esc(team?.description)}</textarea>
      ${team ? '' : '<label for="team-template">Vị trí ban đầu</label><select id="team-template" name="template"><option value="standard">Đội IT tiêu chuẩn</option><option value="blank">Đội trống</option></select>'}`;
    dialogForm($('#team-dialog'), team ? 'Chỉnh sửa phòng ban' : 'Thêm phòng ban', fields,
      (data) => save('/hq/api/teams', { ...data, id: team?.id }, team ? 'Đã lưu phòng ban' : 'Đã tạo phòng ban'),
      team ? async () => {
        const n = linked(team.id).length;
        if (confirm(`Xóa ${team.name}?${n ? ` ${n} dự án sẽ bỏ liên kết với phòng ban.` : ''}`)) {
          await save('/hq/api/teams', { id: team.id, op: 'delete' }, 'Đã xóa phòng ban');
        }
      } : null);
  }

  function editPosition(team, position) {
    const roles = Object.entries(S.roles).filter(([id]) => id !== 'cto');
    const holder = S.agents.find((a) => a.id === position?.agentId);
    const kinds = ['claude', 'codex', 'agy'].filter((k) => S.kinds[k]);
    const kindChoices = option('', 'Để trống', holder?.kind || '')
      + kinds.map((k) => option(k, `${S.kinds[k].label}${S.kinds[k].bin ? '' : ' (chưa thấy CLI)'}`, holder?.kind || '')).join('');
    const fields = `<div class="grid2"><div><label for="pos-title">Tên vị trí</label><input id="pos-title" name="title" placeholder="Theo vai trò" maxlength="80" value="${esc(position?.title)}"></div>
      <div><label for="pos-role">Vai trò</label><select id="pos-role" name="role">${roles.map(([id, r]) => option(id, r.label, position?.role || 'dev')).join('')}</select></div></div>
      <div class="grid2" id="pos-agent-fields"><div><label for="pos-kind">Agent</label><select id="pos-kind" name="kind">${kindChoices}</select></div>
      <div><label for="pos-model">Model</label><select id="pos-model" name="model"></select></div>
      <div><label for="pos-effort">Mức suy luận tại vị trí</label><select id="pos-effort" name="effort">${effortOptions(position?.effort, 'Theo cài đặt agent')}</select></div></div>
      <div class="model-advice" id="pos-advice" hidden></div>
      <div class="desk-note" id="pos-desk" hidden></div>
      <p class="role-desc" id="position-description"></p>
      <label for="pos-duties">Nhiệm vụ riêng</label><textarea id="pos-duties" name="duties" rows="4" maxlength="4000">${esc(position?.duties)}</textarea>`;
    const form = dialogForm($('#team-dialog'), position ? 'Chỉnh sửa vị trí' : 'Thêm vị trí', fields,
      (data) => save('/hq/api/teams/positions', { ...data, teamId: team.id, id: position?.id }, 'Đã lưu vị trí'),
      position ? async () => {
        if (confirm(`Xóa vị trí ${position.title}?`)) {
          await save('/hq/api/teams/positions', { teamId: team.id, id: position.id, op: 'delete' }, 'Đã xóa vị trí');
        }
      } : null);
    const role = $('#pos-role', form), kind = $('#pos-kind', form), model = $('#pos-model', form);
    const advice = $('#pos-advice', form);
    const suggested = () => S.recommend?.[role.value] || null;

    function loadModels(current) {
      if (!kind.value) {
        model.innerHTML = option('', 'Chọn agent trước', '');
        model.disabled = true;
        return;
      }
      const all = [...(S.models?.[kind.value] || [])];
      if (current && !all.some((m) => m.id === current)) all.unshift({ id: current, label: current });
      const best = suggested()?.[kind.value] || [];
      const text = (m, star) => `${star ? '★ ' : ''}${m.label}${m.note && m.note.length <= 40 ? ` (${m.note})` : ''}`;
      model.innerHTML = option('', 'Mặc định của CLI', current)
        + (best.length ? `<optgroup label="Khuyên dùng cho ${esc(S.roles[role.value]?.label || '')}">${best.map((id) => option(id, text(modelInfo(kind.value, id), true), current)).join('')}</optgroup>` : '')
        + `<optgroup label="Tất cả model ${esc(S.kinds[kind.value].label)}">${all.filter((m) => !best.includes(m.id)).map((m) => option(m.id, text(m), current)).join('')}</optgroup>`;
      model.disabled = false;
    }

    function showAdvice() {
      const r = suggested();
      const chips = r ? kinds.flatMap((k) => (r[k] || []).slice(0, 1).map((id) => `<button type="button" class="advice-chip" data-kind="${k}" data-model="${esc(id)}">
        ${brand({ kind: k })}<span>${esc(modelInfo(k, id).label)}</span></button>`)).join('') : '';
      advice.hidden = !chips;
      advice.innerHTML = chips ? `<div><b>Khuyên dùng cho ${esc(S.roles[role.value]?.label || '')}</b> <span class="faint">${esc(r.why)}</span></div><div class="advice-chips">${chips}</div>` : '';
    }

    function showDesk() {
      const desk = Boolean(S.roles[role.value]?.desk);
      $('#pos-agent-fields', form).hidden = desk;
      $('#pos-desk', form).hidden = !desk;
      if (desk) {
        advice.hidden = true;
        const d = S.desk || {};
        $('#pos-desk', form).innerHTML = d.hasKey
          ? `${icon('check')} <span>Trả lời tự động qua <b>Gemini API</b>${d.mode === 'manual' ? ' (đang tắt, dùng chuyển tay)' : ''}. Lỗi hoặc hết quota thì chuyển vào hàng chờ <a href="#lookups">Tra cứu</a>.</span>`
          : `${icon('pending')} <span>Chưa có Gemini API key: yêu cầu vào hàng chờ <a href="#lookups">Tra cứu</a> để bạn hỏi trên Gemini/ChatGPT web rồi dán kết quả. Nhập key ở <a href="#settings">Cài đặt</a> để chạy tự động.</span>`;
      } else showAdvice();
    }

    role.onchange = () => {
      $('#position-description', form).textContent = S.roles[role.value]?.desc || '';
      showDesk();
      loadModels(model.value);
    };
    kind.onchange = () => loadModels(suggested()?.[kind.value]?.[0] || S.models?.[kind.value]?.[0]?.id || '');
    advice.onclick = (event) => {
      const chip = event.target.closest('[data-kind]');
      if (!chip) return;
      kind.value = chip.dataset.kind;
      loadModels(chip.dataset.model);
    };
    $('#position-description', form).textContent = S.roles[role.value]?.desc || '';
    showDesk();
    loadModels(holder ? holder.model || '' : '');
  }

  function editCto() {
    const candidates = S.agents.filter((a) => a.enabled !== false && a.role === 'cto');
    dialogForm($('#team-dialog'), 'Chọn CTO', `<label for="cto-choice">Agent điều phối toàn công ty</label>
      <select name="id" id="cto-choice" required>${option('', 'Chọn agent', S.ctoId)}
      ${candidates.map((a) => option(a.id, `${a.name} · ${a.model || S.kinds[a.kind]?.label}`, S.ctoId)).join('')}</select>
      <p class="faint">Thiết lập vai trò CTO ở <a href="#agents">Agent &amp; vai trò</a> để bổ nhiệm thêm ứng viên.</p>`,
    (data) => save('/hq/api/teams/cto', data, 'Đã cập nhật CTO'));
  }

  function linkProject(team) {
    const candidates = S.projects.filter((p) => p.teamId !== team.id);
    if (!candidates.length) {
      $('.team-project-add').click();
      return;
    }
    dialogForm($('#team-dialog'), `Gắn dự án vào ${team.name}`, `<label for="team-project">Dự án trên máy</label>
      <select name="id" id="team-project" required>${candidates.map((p) => option(p.id,
        `${p.name}${p.teamId ? ` · ${teams().find((t) => t.id === p.teamId)?.name || ''}` : ''}`, '')).join('')}</select>`,
    (data) => save('/hq/api/projects/team', { id: data.id, teamId: team.id }, 'Đã gắn dự án'));
  }

  async function makeStandby(button) {
    button.disabled = true;
    try { const r = await api('/hq/api/teams/standby', {}); selected = r.team.id; localStorage.setItem('hq-department', selected); toast('Đã sẵn sàng Nhóm dự phòng'); await sync(); }
    catch (err) { toast(err.message, true); } finally { button.disabled = false; }
  }
  async function moveKind(kind, dir) {
    const order = [...(S.quota?.order || DEFAULT_BUDGET_ORDER)], i = order.indexOf(kind), j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    await api('/hq/api/settings', { tokenOrder: order });
    toast('Đã đổi thứ tự ưu tiên token');
    await sync();
  }

  function update() {
    if (!current()) selected = teams()[0]?.id || '';
    const team = current(), cto = agent(S.ctoId);
    put($('#team-budget'), budgetCard(S.quota, S.kinds, teams().some((t) => t.standby)));
    put($('#team-governance'), `<div class="governance-person"><span class="avatar">C</span><div><b>Bạn · CEO</b><small>Đặt mục tiêu và phân quyền</small></div></div>
      ${icon('right')}<div class="governance-person"><span class="org-symbol">${roleMark('cto', 'CTO')}</span><div><b>CTO toàn công ty</b><small>Sắp xếp và điều phối các dự án</small></div></div>
      <div class="governance-model">${memberCaption(cto)}</div><button type="button" data-cto>Chọn CTO</button>`);
    put($('#team-list'), teams().map((t, index) => {
      const seats = t.positions.filter((p) => !S.roles[p.role]?.desk);
      const filled = seats.filter((p) => {
        const a = agent(p.agentId);
        return a && a.enabled !== false;
      }).length;
      return `<button type="button" class="team-choice" data-team-choice="${esc(t.id)}" aria-pressed="${t.id === selected}">
        <span class="org-symbol">${teamMark(index, t.name)}</span><span class="team-choice-text"><b>${esc(t.name)}</b><small>${t.standby ? 'Tự nhận việc khi tài khoản hết hạn mức · ' : `${linked(t.id).length} dự án · `}${filled}/${seats.length} vị trí</small></span>${icon('right')}</button>`;
    }).join('') || '<p class="muted">Chưa có phòng ban.</p>');
    if (!team) { put($('#team-detail'), ''); return; }
    const projects = linked(team.id);
    const lead = agent(team.positions.find((p) => p.role === 'lead')?.agentId);
    const projectIds = new Set(projects.map((p) => p.id));
    const reports = S.messages.filter((m) => m.act === 'report' && projectIds.has(m.projectId)).slice(-8).reverse();
    put($('#team-detail'), `<div class="card team-overview"><div class="row"><span class="org-symbol">${teamMark(teams().indexOf(team), team.name)}</span>
      <div class="grow"><h2>${esc(team.name)}</h2>${team.description ? `<p class="faint">${esc(team.description)}</p>` : ''}</div><button type="button" data-team-edit>${icon('edit')} Chỉnh sửa</button></div>
      ${!lead || lead.enabled === false ? '<p class="warn">Cần một Tech Lead đang bật để nhận kế hoạch từ CTO.</p>' : ''}
      <div class="team-reporting"><span>CEO</span>${icon('right')}<span>${esc(cto?.name || 'CTO')}</span>${icon('right')}<span>${esc(lead?.name || 'Tech Lead')}</span>${icon('right')}<span>Thành viên</span></div></div>
      <div class="row team-section-head"><h2 class="grow">Dự án phụ trách</h2><button type="button" data-project-link>Gắn dự án</button>
        <a class="button team-project-add" href="#projects" data-add="project" data-for-team="${esc(team.id)}">${icon('plus')} Thêm dự án</a></div>
      <div class="team-projects">${projects.map((p) => `<div class="card team-project"><span class="org-symbol">${icon('folder')}</span>
        <div class="grow"><a href="#projects" data-project="${esc(p.id)}"><b>${esc(p.name)}</b></a><small class="faint mono" title="${esc(p.repoPath)}">${esc(p.repoPath)}</small></div>
        <a href="#command" data-command-project="${esc(p.id)}">Ra lệnh</a></div>`).join('') || '<p class="team-empty faint">Chọn thư mục dự án để bắt đầu giao việc.</p>'}</div>
      <div class="row team-section-head"><h2 class="grow">Vị trí trong phòng ban</h2><button class="primary" type="button" data-position-add>${icon('plus')} Thêm vị trí</button></div>
      <div class="position-grid">${team.positions.map((p) => `<article class="card team-position">
        <div class="row"><span class="org-symbol">${roleMark(p.role, S.roles[p.role]?.label)}</span><div class="grow"><h3>${esc(p.title)}</h3>
          <small class="faint">${S.roles[p.role]?.desk ? 'Phục vụ cả phòng ban' : `Báo cáo cho ${esc(p.role === 'lead' ? cto?.name || 'CTO' : lead?.name || 'Tech Lead')}`}</small></div>
          <button type="button" class="icon-btn bare" data-position-edit="${esc(p.id)}" title="Chỉnh sửa" aria-label="Chỉnh sửa ${esc(p.title)}">${icon('edit')}</button></div>
        <div class="position-member">${S.roles[p.role]?.desk ? deskCaption(projects) : memberCaption(agent(p.agentId), p.effort)}</div>
        ${p.duties ? `<p class="faint">${esc(p.duties)}</p>` : ''}</article>`).join('') || '<p class="team-empty faint">Thêm vị trí đầu tiên cho phòng ban.</p>'}</div>
      <div class="row team-section-head"><h2 class="grow">Báo cáo gần đây</h2><a href="#messages">Tin nhắn</a></div>
      <div class="team-reports">${reports.map((m) => `<article class="card"><div class="row">
        ${m.ticketId ? ticketLink(m.ticketId) : ''}<b class="grow">${esc(agentName(m.from))} → ${esc(agentName(m.to))}</b>
        <time class="faint">${ago(m.at)} trước</time></div><p class="pre">${esc(m.body)}</p></article>`).join('') || '<p class="team-empty faint">Chưa có báo cáo.</p>'}</div>`);
  }

  return {
    select, update,
    build() {
      return `<div class="row page-head"><div class="grow"><h1>Phòng ban IT</h1><p class="sub">Gán dự án, vị trí và trách nhiệm cho từng đội.</p></div><button class="primary" type="button" data-team-add>${icon('plus')} Thêm phòng ban</button></div>
        <div id="team-governance" class="card"></div><div id="team-budget" class="card budget-card"></div><div class="team-layout"><section aria-label="Danh sách phòng ban"><div id="team-list"></div></section>
        <section id="team-detail" aria-label="Chi tiết phòng ban"></section></div><dialog class="form-dialog" id="team-dialog"></dialog>`;
    },
    bind() {
      $('#main').onclick = (event) => {
        if (!$('#team-detail')) return;
        const button = event.target.closest('button');
        if (!button) return;
        const d = button.dataset, team = current();
        if ('teamAdd' in d) editTeam();
        if ('standby' in d) makeStandby(button);
        if (d.order) moveKind(d.order, Number(d.dir));
        if ('cto' in d) editCto();
        if (d.teamChoice) select(d.teamChoice);
        if ('teamEdit' in d) editTeam(team);
        if ('positionAdd' in d) editPosition(team);
        if (d.positionEdit) editPosition(team, team.positions.find((p) => p.id === d.positionEdit));
        if ('projectLink' in d) linkProject(team);
      };
    },
    leave() { $('#main').onclick = null; },
  };
}

export function pickFolder(dialog, input) {
  dialog.innerHTML = `<div class="row dialog-title"><h2 class="grow">Chọn thư mục trên máy</h2>
    <button type="button" class="icon-btn bare" data-close aria-label="Đóng">${icon('close')}</button></div>
    <form class="row folder-location"><input class="grow" name="path" aria-label="Đường dẫn thư mục" required><button type="submit">Mở</button></form>
    <div class="row folder-tools"><button type="button" data-up>${icon('up')} Thư mục cha</button><button type="button" data-home>Thư mục cá nhân</button></div>
    <div class="folder-items"></div>
    <div class="row dialog-actions"><span class="grow"></span><button type="button" data-close>Hủy</button><button class="primary" type="button" data-choose disabled>Chọn thư mục này</button></div>`;
  const form = $('form', dialog), location = $('input', form), list = $('.folder-items', dialog), submit = $('[data-choose]', dialog);
  let folder, request = 0;
  async function load(path) {
    const id = ++request;
    submit.disabled = true;
    list.textContent = 'Đang mở thư mục…';
    try {
      const next = await api('/hq/api/folders', { path });
      if (id !== request || !dialog.open) return;
      folder = next;
      location.value = folder.path;
      $('[data-up]', dialog).disabled = folder.parent === folder.path;
      list.innerHTML = folder.folders.map((item) => `<button type="button" data-folder="${esc(item.path)}">${icon('folder')} ${esc(item.name)}${icon('right')}</button>`).join('') || '<p class="faint">Thư mục này không có thư mục con.</p>';
      submit.disabled = false;
    } catch (err) {
      if (id !== request) return;
      list.innerHTML = `<p class="warn" role="alert">${esc(err.message)}</p>`;
    }
  }
  for (const button of dialog.querySelectorAll('[data-close]')) button.onclick = () => dialog.close();
  submit.onclick = () => { input.value = folder.path; dialog.close(); };
  list.onclick = (event) => { const button = event.target.closest('[data-folder]'); if (button) load(button.dataset.folder); };
  $('[data-home]', dialog).onclick = () => load('');
  $('[data-up]', dialog).onclick = () => { if (folder) load(folder.parent); };
  location.oninput = () => { submit.disabled = !folder || location.value.trim() !== folder.path; };
  form.onsubmit = (event) => { event.preventDefault(); load(location.value.trim()); };
  closeOnBackdrop(dialog);
  dialog.showModal();
  load(input.value.trim());
}
