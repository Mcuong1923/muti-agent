import { esc, api } from './ui.js';

const words = {
  vi: { title: 'Tài khoản', intro: 'Quản lý đăng nhập và hạn mức của từng CLI.', language: 'Ngôn ngữ', add: 'Đăng nhập thêm', login: 'Đăng nhập', retry: 'Thử lại', loading: 'Đang tải tài khoản…', empty: 'Chưa có tài khoản.', error: 'Không thể tải hoặc cập nhật tài khoản. Vui lòng thử lại.', pending: 'Đang chờ đăng nhập trong trình duyệt…', failed: 'Đăng nhập thất bại', signed: 'Đã đăng nhập', signedOut: 'Chưa đăng nhập', enabled: 'Cho phép sử dụng', concurrent: 'Số lượt đồng thời', save: 'Lưu', used: 'đã dùng', reset: 'Đặt lại', unavailable: 'Chưa có dữ liệu', until: 'Tạm hết hạn mức đến', browser: 'CLI sẽ tự mở trình duyệt để đăng nhập.', invalid: 'Nhập số nguyên từ 1 đến 8.' },
  en: { title: 'Accounts', intro: 'Manage sign-in and usage limits for each CLI.', language: 'Language', add: 'Add account', login: 'Sign in', retry: 'Try again', loading: 'Loading accounts…', empty: 'No accounts yet.', error: 'Could not load or update accounts. Please try again.', pending: 'Waiting for sign-in in your browser…', failed: 'Sign-in failed', signed: 'Signed in', signedOut: 'Not signed in', enabled: 'Enabled', concurrent: 'Concurrent runs', save: 'Save', used: 'used', reset: 'Resets', unavailable: 'No data', until: 'Limit reached until', browser: 'The CLI opens a browser for sign-in.', invalid: 'Enter a whole number from 1 to 8.' },
  th: { title: 'บัญชี', intro: 'จัดการการลงชื่อเข้าใช้และขีดจำกัดของแต่ละ CLI', language: 'ภาษา', add: 'เพิ่มบัญชี', login: 'ลงชื่อเข้าใช้', retry: 'ลองอีกครั้ง', loading: 'กำลังโหลดบัญชี…', empty: 'ยังไม่มีบัญชี', error: 'โหลดหรืออัปเดตบัญชีไม่ได้ โปรดลองอีกครั้ง', pending: 'กำลังรอการลงชื่อเข้าใช้ในเบราว์เซอร์…', failed: 'ลงชื่อเข้าใช้ไม่สำเร็จ', signed: 'ลงชื่อเข้าใช้แล้ว', signedOut: 'ยังไม่ได้ลงชื่อเข้าใช้', enabled: 'อนุญาตให้ใช้งาน', concurrent: 'จำนวนงานพร้อมกัน', save: 'บันทึก', used: 'ใช้แล้ว', reset: 'รีเซ็ต', unavailable: 'ไม่มีข้อมูล', until: 'ถึงขีดจำกัดจนถึง', browser: 'CLI จะเปิดเบราว์เซอร์เพื่อลงชื่อเข้าใช้', invalid: 'ใส่จำนวนเต็มตั้งแต่ 1 ถึง 8' },
};
const names = { codex: 'Codex', claude: 'Claude', agy: 'Antigravity' };
const locales = { vi: 'vi-VN', en: 'en-US', th: 'th-TH' };
const windowWords = { vi: ['5 giờ', 'Tuần', 'Hạn mức'], en: ['5 h', 'Week', 'Quota'], th: ['5 ชม.', 'สัปดาห์', 'โควตา'] };
function windowLabel(w, lang) {
  const labels = windowWords[lang] || windowWords.vi;
  if (w.key === 'session') return labels[0];
  if (w.key === 'weekly') return labels[1];
  const quota = typeof w.key === 'string' && /^quota-(\d+)$/.exec(w.key);
  return quota ? `${labels[2]} ${quota[1]}` : w.label || w.key || '';
}
const date = (value, lang) => Number.isFinite(value) && value > 0 && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toLocaleString(locales[lang]) : '';
// Never display an address unless the local part is visibly masked.
export function safeEmail(value) {
  return typeof value === 'string' && /^[^@\s]*[*•●…][^@\s]*@[^@\s]+$/.test(value) ? value : '';
}
export function renderAccounts(accounts, lang = 'vi') {
  const t = words[lang] || words.vi;
  return accounts.map((a, i) => {
    const name = names[a.kind] || 'CLI';
    const state = a.loginState === 'pending' ? t.pending : a.loginState === 'failed' ? t.failed : a.loggedIn ? t.signed : t.signedOut;
    const windows = (Array.isArray(a.windows) ? a.windows : []).map((w) => {
      const pct = Number.isFinite(w.pct) && w.pct >= 0 && w.pct <= 100 ? w.pct : null;
      const reset = date(w.resetsAt, lang);
      const label = windowLabel(w, lang);
      return `<div class="account-window"><div class="account-window-head"><span>${esc(label)}</span><span>${pct === null ? esc(t.unavailable) : `${esc(pct)}% ${esc(t.used)}`}</span></div>${pct === null ? '' : `<progress max="100" value="${pct}" aria-label="${esc(label || name)}"></progress>`}${reset ? `<small>${esc(t.reset)}: ${esc(reset)}</small>` : ''}</div>`;
    }).join('');
    const until = date(a.until, lang);
    return `<article class="account-item"><div class="account-head"><div><h3>${esc(name)}</h3>${safeEmail(a.maskedEmail) ? `<div class="faint">${esc(safeEmail(a.maskedEmail))}</div>` : ''}<div class="account-state">${esc(state)}</div></div><button type="button" data-login="${i}" ${a.loginState === 'pending' ? 'disabled' : ''}>${esc(a.loginState === 'failed' ? t.retry : t.login)}</button></div>${until && a.until > Date.now() ? `<p class="warn">${esc(t.until)} ${esc(until)}</p>` : ''}<div class="account-windows">${windows || `<span class="faint">${esc(t.unavailable)}</span>`}</div><div class="account-controls"><label class="inline"><input type="checkbox" data-enabled="${i}" ${a.enabled ? 'checked' : ''}> ${esc(t.enabled)}</label><label>${esc(t.concurrent)}<input type="number" min="1" max="8" step="1" value="${Number.isInteger(a.maxConcurrent) && a.maxConcurrent >= 1 && a.maxConcurrent <= 8 ? a.maxConcurrent : 1}" data-max="${i}"></label><button type="button" data-save="${i}">${esc(t.save)}</button></div></article>`;
  }).join('');
}
export function mountAccounts(root) {
  let lang = ['vi', 'en', 'th'].includes(document.documentElement.lang) ? document.documentElement.lang : 'vi';
  let accounts = [], timer, active = true, busy = false, error = '', loading = true, deferred = false;
  const draw = () => {
    if (!active) return;
    deferred = false;
    const t = words[lang];
    root.lang = lang;
    root.innerHTML = `<div class="account-title"><div><h2>${esc(t.title)}</h2><p class="faint">${esc(t.intro)}</p></div><label>${esc(t.language)}<select data-language><option value="vi" ${lang === 'vi' ? 'selected' : ''}>Tiếng Việt</option><option value="en" ${lang === 'en' ? 'selected' : ''}>English</option><option value="th" ${lang === 'th' ? 'selected' : ''}>ไทย</option></select></label></div><p class="faint">${esc(t.browser)}</p><div class="account-add">${Object.entries(names).map(([kind, name]) => `<button type="button" data-add="${kind}" ${busy ? 'disabled' : ''}>+ ${esc(t.add)} · ${esc(name)}</button>`).join('')}</div><div role="status" aria-live="polite" class="${error ? 'warn' : 'faint'}">${esc(error || (loading ? t.loading : ''))}</div><div class="account-list">${accounts.length ? renderAccounts(accounts, lang) : !loading && !error ? `<p class="faint">${esc(t.empty)}</p>` : ''}</div>`;
    root.querySelectorAll('button, input').forEach((el) => { if (busy) el.disabled = true; });
  };
  const schedule = () => { clearTimeout(timer); if (active && accounts.some((a) => a.loginState === 'pending')) timer = setTimeout(load, 3000); };
  const accept = (response) => { if (!response || response.ok !== true || !Array.isArray(response.accounts)) throw new Error('invalid response'); accounts = response.accounts; };
  async function load() {
    if (!active || busy) return;
    try {
      const r = await fetch('/hq/api/accounts', { cache: 'no-store', headers: { 'X-HQ': '1' } });
      const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
      if (!r.ok || j.ok === false) throw new Error(j.error || `HTTP ${r.status}`);
      accept(j); error = '';
    } catch { error = words[lang].error; }
    loading = false;
    if (!active) return;
    if (!root.contains(document.activeElement)) draw();
    else deferred = true;
    schedule();
  }
  async function send(path, body) {
    if (busy) return;
    busy = true; error = ''; clearTimeout(timer); draw();
    try { accept(await api(path, body)); } catch { error = words[lang].error; }
    busy = false; loading = false; draw(); schedule();
  }
  root.addEventListener('change', (event) => { if (event.target.matches('[data-language]')) { lang = event.target.value; error = ''; draw(); } });
  root.addEventListener('focusout', () => { queueMicrotask(() => { if (deferred && !root.contains(document.activeElement)) draw(); }); });
  root.addEventListener('click', (event) => {
    const button = event.target.closest('button'); if (!button || busy) return;
    if (button.dataset.add) send('/hq/api/accounts/login', { kind: button.dataset.add });
    if (button.dataset.login !== undefined) { const a = accounts[Number(button.dataset.login)]; if (a) send('/hq/api/accounts/login', { kind: a.kind, id: a.id }); }
    if (button.dataset.save !== undefined) {
      const i = Number(button.dataset.save), a = accounts[i], input = root.querySelector(`[data-max="${i}"]`), n = Number(input.value);
      if (!a) return;
      if (!input.value.trim() || !Number.isInteger(n) || n < 1 || n > 8) { input.setCustomValidity(words[lang].invalid); input.reportValidity(); input.setCustomValidity(''); return; }
      send('/hq/api/accounts/update', { id: a.id, enabled: root.querySelector(`[data-enabled="${i}"]`).checked, maxConcurrent: n });
    }
  });
  draw(); load();
  return () => { active = false; clearTimeout(timer); };
}

