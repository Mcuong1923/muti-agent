import { $, api, esc } from './ui.js';

export function bindMetrics() {
  let request = 0;
  const load = async () => {
      const current = ++request;
      const result = $('#metrics-result');
      const params = new URLSearchParams();
      for (const [id, key] of [['metrics-project', 'projectId'], ['metrics-parent', 'parentId']]) if ($('#' + id).value) params.set(key, $('#' + id).value);
      for (const [id, key] of [['metrics-from', 'from'], ['metrics-to', 'to']]) if ($('#' + id).value) params.set(key, String(new Date($('#' + id).value).getTime()));
      result.textContent = 'Đang tải hiệu suất…';
      try {
        const m = await api(`/hq/api/metrics?${params}`);
        if (!result.isConnected || current !== request) return;
        const minutes = (ms) => (ms / 60000).toLocaleString('vi-VN', { maximumFractionDigits: 1 });
        const number = (n) => n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
        result.innerHTML = `<div class="grid2"><p>Ghế bận trung bình: <b>${number(m.averageBusySeats)}</b></p><p>Hệ số song song: <b>${number(m.parallelism)}</b></p><p>Chờ review trung bình: <b>${minutes(m.averageReviewWaitMs)} phút</b> (${m.reviewCount} ticket)</p><p>Tỉ lệ trả lại: <b>${number(m.rejectRate * 100)}%</b> (${m.rejectedTickets}/${m.ticketCount} ticket)</p><p>Thời gian cổng trung bình: <b>${minutes(m.averageGateMs)} phút</b> (${m.gateCount} lần)</p><p>Thời gian theo vai trò: ${Object.entries(m.roleMs).map(([role, ms]) => `${esc(role)}: <b>${minutes(ms)} phút</b>`).join(' · ') || 'chưa có dữ liệu'}</p></div>`;
      } catch (e) { if (result.isConnected && current === request) result.textContent = `Không tải được hiệu suất: ${e.message}`; }
    };
    $('#metrics-load').onclick = load;
    load();
}

export function ciOptions(value) {
  return `<option value="auto" ${value == null ? 'selected' : ''}>Tự động theo origin GitHub</option><option value="on" ${value === true ? 'selected' : ''}>Bật</option><option value="off" ${value === false ? 'selected' : ''}>Tắt</option>`;
}
