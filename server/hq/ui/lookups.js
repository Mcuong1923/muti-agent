// Trang Tra cứu: hàng chờ yêu cầu `hq ask` / `hq image` mà Gemini API chưa xử lý được.
// CEO sao chép câu hỏi sang Gemini/ChatGPT web, rồi dán kết quả hoặc tải ảnh về để Hypexus chuyển lại cho agent.
import { $, S, esc, put, api, act, toast, icon, agentName, ticketLink, ago, projName } from './ui.js';

const WEB = [
  ['Gemini', 'https://gemini.google.com/app'],
  ['ChatGPT', 'https://chatgpt.com/'],
];
const TYPE = { research: 'Tra cứu', image: 'Tạo ảnh' };
const promptFor = (l) => l.type === 'image' ? l.question : `${l.question}\n\nTrả lời ngắn gọn, đúng trọng tâm, kèm link nguồn.`;
const readFile = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('Không đọc được ảnh'));
  reader.readAsDataURL(file);
});

export function lookupPage(sync) {
  let shown = '';
  let driveRequest = false, driveCheckedAt = 0, driveTimer, ticketSignature = '';
  const pending = () => (S.lookups || []).filter((l) => l.status === 'pending');

  async function updateDrive() {
    const target = $('#drive-status');
    if (!target || driveRequest || Date.now() - driveCheckedAt < 10000) return;
    driveRequest = true;
    driveCheckedAt = Date.now();
    try {
      const d = await api('/hq/api/drive/status');
      if (!target.isConnected) return;
      const last = d.lastSyncAt == null ? 'Chưa đồng bộ' : new Date(d.lastSyncAt).toLocaleString('vi-VN');
      put(target, `<div class="row"><h2 class="grow">Cầu nối Drive</h2><button type="button" data-drive-open ${d.enabled ? '' : 'disabled'}>Mở thư mục</button></div>
        <p><span id="drive-state">${d.enabled ? 'Đang bật' : 'Đang tắt'}</span> · <a href="#settings">Cài đặt</a></p>
        <p style="overflow-wrap:anywhere">Thư mục: <span id="drive-path-value" class="mono">${esc(d.path || 'Chưa chọn')}</span></p>
        <p>Đồng bộ cuối: ${esc(last)} · Tệp đầu vào đang chờ: <span id="drive-pending">${esc(String(d.pendingFiles ?? 0))}</span></p>
        ${d.error ? `<p class="danger" role="alert" style="overflow-wrap:anywhere">Lỗi: ${esc(d.error)}</p>` : ''}`);
    } catch (e) {
      if (target.isConnected) put(target, `<h2>Cầu nối Drive</h2><p role="alert">Không tải được trạng thái: ${esc(e.message)}</p>`);
    } finally { driveRequest = false; }
  }

  function card(l) {
    return `<article class="card lookup" data-lookup="${esc(l.id)}">
      <div class="row"><b class="mono">${esc(l.id)}</b><span class="badge">${icon(l.type === 'image' ? 'box' : 'search')}${TYPE[l.type]}</span>
        <span class="grow faint">${esc(agentName(l.by))} · ${ticketLink(l.ticketId)} · ${esc(projName(l.projectId))} · ${ago(l.at)} trước</span></div>
      ${l.reason ? `<p class="faint">${esc(l.reason)}</p>` : ''}
      <p class="pre lookup-question">${esc(l.question)}${l.out ? `\n\nLưu vào: ${esc(l.out)}` : ''}</p>
      <div class="row lookup-tools"><button type="button" data-copy>${icon('double')} Sao chép câu hỏi</button>
        ${WEB.map(([name, url]) => `<a class="button" href="${url}" target="_blank" rel="noopener noreferrer">${icon('external')} Mở ${name}</a>`).join('')}</div>
      ${l.type === 'image'
        ? `<label for="img-${esc(l.id)}">Ảnh đã tạo</label><input id="img-${esc(l.id)}" type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-image>
           <label for="ans-${esc(l.id)}">Ghi chú (không bắt buộc)</label><textarea id="ans-${esc(l.id)}" rows="2" data-answer></textarea>`
        : `<label for="ans-${esc(l.id)}">Kết quả tra cứu</label><textarea id="ans-${esc(l.id)}" rows="6" data-answer placeholder="Dán câu trả lời từ Gemini hoặc ChatGPT"></textarea>`}
      <div class="row"><button type="button" class="danger" data-skip>Bỏ qua</button><span class="grow"></span><button type="button" class="primary" data-send>Gửi cho ${esc(agentName(l.by))}</button></div>
    </article>`;
  }

  function history() {
    const done = (S.lookups || []).filter((l) => l.status !== 'pending').slice(-20).reverse();
    return done.map((l) => `<details class="card lookup-done"><summary class="row"><b class="mono">${esc(l.id)}</b>
      <span>${TYPE[l.type]}</span><span class="grow faint">${esc(agentName(l.by))} · ${l.status === 'cancelled' ? 'đã bỏ qua' : l.via === 'api' ? `Gemini API${l.model ? ` · ${esc(l.model)}` : ''}` : 'chuyển tay'} · ${ago(l.doneAt || l.at)} trước</span></summary>
      <p class="pre">${esc(l.question)}</p>${l.image ? `<p class="faint mono">${esc(l.image)}</p>` : ''}${l.answer ? `<p class="pre faint">${esc(l.answer.slice(0, 3000))}</p>` : ''}</details>`).join('')
      || '<p class="faint">Chưa có yêu cầu nào được xử lý.</p>';
  }

  return {
    build() {
      shown = '';
      driveCheckedAt = 0;
      ticketSignature = '';
      return `<div class="row page-head"><div class="grow"><h1>Tra cứu</h1><p class="sub">Yêu cầu tra tài liệu và tạo ảnh của agent. Gemini API xử lý tự động; phần còn lại chờ bạn chuyển tay qua web chat hoặc cầu nối Drive.</p></div>
        <a class="button" href="#settings">${icon('settings')} Gemini API</a></div>
        <div id="desk-status" class="card"></div><section id="drive-status" class="card" aria-live="polite">Đang tải trạng thái cầu nối Drive…</section>
        <section class="card" aria-labelledby="drive-review-heading"><h2 id="drive-review-heading">Gửi yêu cầu rà soát qua Drive</h2>
          <p class="faint">Chỉ hiện ticket thuộc dự án đã chọn trong Cài đặt → Cầu nối Drive. Chọn ticket và chỉ dán unified diff đã kiểm tra, không chứa bí mật. Mỗi yêu cầu tạo một tệp Markdown bất biến trong Hypexus-Bridge; chỉ chia sẻ tệp cần rà soát.</p>
          <form id="drive-review-form"><label for="drive-review-ticket">Ticket cần rà soát</label><select id="drive-review-ticket" required><option value="">Chọn ticket</option></select>
            <label for="drive-review-diff">Unified diff đã kiểm tra</label><textarea id="drive-review-diff" rows="10" required spellcheck="false" aria-describedby="drive-review-help" placeholder="diff --git a/... b/...&#10;--- a/...&#10;+++ b/...&#10;@@ ... @@"></textarea>
            <p id="drive-review-help" class="faint">Diff cần có các dòng diff --git, ---, +++ và @@. Kiểm tra nội dung và quyền truy cập trước khi gửi.</p>
            <label class="inline"><input type="checkbox" id="drive-review-confirm" required> Tôi đã kiểm tra diff và đồng ý xuất tệp để rà soát.</label>
            <div class="row"><button type="submit" class="primary" id="drive-review-submit">Gửi yêu cầu rà soát</button></div>
          </form><p id="drive-review-result" role="status" aria-live="polite" style="overflow-wrap:anywhere"></p></section>
        <h2>Đang chờ bạn</h2><div id="lookup-pending"></div><h2>Đã xử lý</h2><div id="lookup-history"></div>`;
    },
    bind() {
      clearInterval(driveTimer);
      driveTimer = setInterval(() => { if (!document.hidden) void updateDrive(); }, 15000);
      const form = $('#drive-review-form'), ticket = $('#drive-review-ticket'), diff = $('#drive-review-diff'), checked = $('#drive-review-confirm');
      ticket.onchange = diff.oninput = () => { checked.checked = false; };
      form.onsubmit = act(async (event) => {
        event.preventDefault();
        const value = diff.value;
        if (!/^diff --git a\/.+ b\/.+\r?$/m.test(value) || !/^--- .+$/m.test(value) || !/^\+\+\+ .+$/m.test(value) || !/^@@ .+ @@/m.test(value)) {
          throw new Error('Unified diff cần có các dòng diff --git, ---, +++ và @@.');
        }
        const button = $('#drive-review-submit'), result = $('#drive-review-result');
        button.disabled = true;
        try {
          const response = await api('/hq/api/drive/review', { ticketId: ticket.value, diff: value });
          if (!/^R-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(response.id || '')) throw new Error('Máy chủ không trả về mã rà soát hợp lệ. Hãy kiểm tra trạng thái trước khi gửi lại.');
          result.textContent = `Đã gửi ${response.id} · duyet/${response.id}.md. Trả lời tại hoi/${response.id}.md.`;
          if (diff.value === value) { diff.value = ''; checked.checked = false; }
        } finally { button.disabled = false; }
      });
      $('#drive-status').onclick = act(async (event) => {
        const button = event.target.closest('[data-drive-open]');
        if (!button) return;
        button.disabled = true;
        try { await api('/hq/api/drive/open', {}); toast('Đã mở thư mục Drive'); }
        finally { if (button.isConnected) button.disabled = false; }
      });
      $('#lookup-pending').onclick = act(async (event) => {
        const button = event.target.closest('button');
        const box = button?.closest('[data-lookup]');
        if (!box) return;
        const id = box.dataset.lookup, l = pending().find((x) => x.id === id);
        if ('copy' in button.dataset && l) {
          await navigator.clipboard.writeText(promptFor(l));
          toast('Đã sao chép câu hỏi');
        }
        if ('skip' in button.dataset && confirm(`Bỏ qua ${id}? Agent sẽ tự xử lý bằng thông tin hiện có.`)) {
          await api('/hq/api/lookups/cancel', { id });
          toast('Đã bỏ qua');
          await sync();
        }
        if ('send' in button.dataset) {
          const file = $('[data-image]', box)?.files?.[0];
          if (file && file.size > 12_000_000) throw new Error('Ảnh tối đa 12 MB');
          button.disabled = true;
          try {
            await api('/hq/api/lookups/answer', { id, text: $('[data-answer]', box).value, image: file ? await readFile(file) : '' });
          } finally { button.disabled = false; }
          toast(`Đã gửi kết quả cho ${agentName(l?.by)}`);
          await sync();
        }
      });
    },
    leave() { clearInterval(driveTimer); },
    update() {
      void updateDrive();
      const allowed = Array.isArray(S.settings?.driveBridge?.projectIds) ? S.settings.driveBridge.projectIds : [];
      const tickets = (S.tickets || []).filter((t) => allowed.includes(t.projectId));
      const signatureTickets = JSON.stringify(tickets.map((t) => [t.id, t.title]));
      if (signatureTickets !== ticketSignature) {
        ticketSignature = signatureTickets;
        const select = $('#drive-review-ticket'), previous = select.value;
        select.innerHTML = `<option value="">Chọn ticket</option>${tickets.map((t) => `<option value="${esc(t.id)}">${esc(t.id)} · ${esc(t.title)}</option>`).join('')}`;
        select.value = tickets.some((t) => t.id === previous) ? previous : '';
        if (previous && !select.value) $('#drive-review-confirm').checked = false;
      }
      const d = S.desk || {};
      put($('#desk-status'), d.hasKey && d.mode !== 'manual'
        ? `${icon('check')} Gemini API đang bật${d.textModel ? ` · tra cứu: <span class="mono">${esc(d.textModel)}</span>` : ''}${d.imageModel ? ` · ảnh: <span class="mono">${esc(d.imageModel)}</span>` : ''}. Chỉ khi API lỗi hoặc hết quota yêu cầu mới vào đây.`
        : `${icon('pending')} ${d.hasKey ? 'Đang dùng chế độ chuyển tay.' : 'Chưa có Gemini API key.'} Mọi yêu cầu sẽ chờ bạn ở đây. <a href="#settings">Nhập key</a> để Hypexus tự trả lời.`);
      const list = pending();
      const signature = list.map((l) => l.id).join(',');
      // Giữ nguyên nội dung đang gõ: chỉ dựng lại khi danh sách yêu cầu thay đổi
      if (signature !== shown) {
        shown = signature;
        $('#lookup-pending').innerHTML = list.map(card).join('') || '<p class="faint">Không có yêu cầu nào đang chờ.</p>';
      }
      put($('#lookup-history'), history());
    },
  };
}

export const pendingLookups = () => (S.lookups || []).filter((l) => l.status === 'pending');
