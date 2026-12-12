import { $, S, esc, icon, brand, pending, active, unread, agentName, cmdKey } from './ui.js';

const mobile = matchMedia('(max-width: 760px)');
const narrow = matchMedia('(max-width: 1119px)');
const root = document.body;
const finder = $('#finder');
const panels = { side: '#menu', inspector: '#info-toggle' };
let toolbar = null;

function popover(button) {
  if (toolbar) {
    $('#' + toolbar.getAttribute('aria-controls')).hidden = true;
    toolbar.setAttribute('aria-expanded', 'false');
  }
  if (button && button !== toolbar) {
    $('#' + button.getAttribute('aria-controls')).hidden = false;
    button.setAttribute('aria-expanded', 'true');
    toolbar = button;
  } else toolbar = null;
}

function syncPanels() {
  const side = root.dataset.panel === 'side', info = root.dataset.panel === 'inspector';
  $('#side').inert = info || (mobile.matches && !side);
  $('#main').inert = side;
  $('#top').inert = side || info;
  $('#shade').hidden = !side && !info;
  $('#menu').setAttribute('aria-expanded', side);
  const compact = root.classList.contains('compact');
  const label = mobile.matches ? 'Đóng menu' : compact ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên';
  $('#collapse').title = label;
  $('#collapse').innerHTML = icon(mobile.matches ? 'close' : 'panel');
  $('#collapse').setAttribute('aria-label', label);
  const inspector = $('#inspector');
  if (inspector) {
    const shown = narrow.matches ? info : !root.classList.contains('hide-info');
    $('#info-toggle').setAttribute('aria-expanded', shown);
    inspector.inert = !shown;
    $('.queue').inert = info;
    $('.conversation').inert = info;
  }
}

function setPanel(name) {
  const previous = root.dataset.panel;
  popover(null);
  root.dataset.panel = name || '';
  syncPanels();
  if (name) $('#' + name).querySelector('button, a').focus();
  else if (previous) $(panels[previous])?.focus();
}

export function resetShell() {
  setPanel(null);
  if (finder.open) finder.close();
}

function themeButton() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const label = dark ? 'Chuyển sang chế độ sáng' : 'Chuyển sang chế độ tối';
  const btn = $('#theme');
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.innerHTML = icon(dark ? 'sun' : 'moon');
}

const normalize = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('đ', 'd');
function search() {
  const q = normalize($('#query').value.trim());
  const found = [];
  function add(label, detail, image, href, attr = '') {
    if (found.length >= 24 || !normalize(label + ' ' + detail).includes(q)) return;
    const tag = href ? 'a' : 'button';
    found.push(`<${tag} ${href ? `href="#${href}"` : ''} ${attr}>${image}<span>${esc(label)}</span><small>${esc(detail)}</small></${tag}>`);
  }
  for (const item of document.querySelectorAll('#nav a')) add(item.title, 'Trang', $('svg', item).outerHTML, item.dataset.tab);
  for (const t of [...S.tickets].reverse()) add(t.title, t.id, icon('ticket'), '', `data-open="${esc(t.id)}"`);
  for (const p of S.projects) add(p.name, 'Dự án', icon('folder'), 'projects', `data-project="${esc(p.id)}"`);
  for (const a of S.agents) add(a.name, a.name === S.kinds[a.kind].label ? S.roles[a.role].label : S.kinds[a.kind].label, brand(a), 'agents', `data-member="${esc(a.id)}"`);
  $('#matches').innerHTML = found.join('') || '<div class="empty">Không tìm thấy kết quả</div>';
}
function openSearch() {
  if (!S || $('#drawer').open) return;
  resetShell();
  $('#query').value = '';
  search();
  finder.showModal();
  $('#query').focus();
}

export function setupShell() {
  root.classList.toggle('compact', localStorage.getItem('hq-nav') === 'compact');
  themeButton();
  $('#theme').onclick = () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('hq-theme', theme);
    themeButton();
  };
  $('#collapse').onclick = () => {
    if (mobile.matches) return setPanel(null);
    localStorage.setItem('hq-nav', root.classList.toggle('compact') ? 'compact' : 'full');
    syncPanels();
  };
  $('#menu').onclick = () => setPanel('side');
  $('#shade').onclick = () => setPanel(null);
  for (const size of [mobile, narrow]) size.addEventListener('change', () => setPanel(null));
  $('#shortcut').textContent = cmdKey + ' K';
  $('#search').onclick = openSearch;
  $('#query').oninput = search;
  $('#finder .icon-btn').onclick = () => finder.close();
  finder.addEventListener('keydown', (e) => {
    const items = [...$('#matches').children];
    if (e.key === 'Enter' && e.target === $('#query')) items[0]?.click();
    if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const index = items.indexOf(document.activeElement) + (e.key === 'ArrowUp' ? -1 : 1);
    (items[index] || $('#query')).focus();
  });
  for (const d of [finder, $('#drawer')]) d.addEventListener('click', (e) => {
    const rect = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)) d.close();
  });
  document.addEventListener('click', (e) => {
    const button = e.target.closest('#profile, #bell');
    if (button) popover(button);
    else if (!e.target.closest('.popover') || e.target.closest('a, button')) popover(null);
    if (e.target.closest('#info-close')) setPanel(null);
    if (e.target.closest('#info-toggle')) {
      if (narrow.matches) setPanel('inspector');
      else { root.classList.toggle('hide-info'); syncPanels(); }
    }
    if (e.target.closest('#matches a, #matches button')) finder.close();
    if (e.target.closest('a, [data-pick], [data-open]') && root.dataset.panel) setPanel(null);
  });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); }
    if (e.key === 'Escape') {
      if (toolbar) { toolbar.focus(); popover(null); }
      if (root.dataset.panel) setPanel(null);
    }
  });
  syncPanels();
}

export function connection(connected) {
  const paused = !S?.settings.autoRun;
  $('#connection').innerHTML = !connected ? `<span class="dot missing"></span>Đang kết nối lại` :
    paused ? `${icon('pause')}Đội đang tạm dừng` : '<span class="dot on"></span>Đã kết nối';
  $('#connection').classList.toggle('warn', !connected || paused);
}

export function refreshShell() {
  const mail = unread(), need = pending(), running = active(), num = mail.length + need.length;
  const badge = (selector, n) => { $(selector).hidden = !n; $(selector).textContent = n; };
  badge('#nav-runs', running.length);
  badge('#nav-tickets', need.length);
  badge('#nav-messages', mail.length);
  badge('#nav-lookups', (S.lookups || []).filter((l) => l.status === 'pending').length);
  badge('#bell small', num);
  $('#bell').setAttribute('aria-label', num ? `${num} thông báo` : 'Thông báo');
  const row = (mode, sym, count, label) => `<button data-queue="${mode}">${icon(sym)}<span>${count} ${label}</span></button>`;
  if (!$('#alerts').contains(document.activeElement)) $('#alerts').innerHTML = `<strong>Thông báo</strong>
    <div id="live">${row('need', 'pending', need.length, 'việc cần xử lý')}${row('inbox', 'inbox', mail.length, 'tin chưa đọc')}${row('live', 'pulse', running.length, 'lượt đang chạy')}</div>
    ${need.slice(-3).reverse().map((t) => `<button data-open="${esc(t.id)}">${esc(t.id)}<span>${esc(t.title)}</span></button>`).join('')}
    ${mail.slice(-3).reverse().map((m) => `<button data-queue="inbox"><span>${esc(agentName(m.from))} · ${esc(m.subject || m.body)}</span></button>`).join('')}`;
  document.title = `${num ? `(${num}) ` : ''}Hypexus`;
}
