import { createAccounts } from './accounts.mjs';
import { ACCOUNT_KINDS } from './accounts-login.mjs';
import { readAccountUsage } from './accounts-usage.mjs';

const route = /^\/hq\/api\/accounts(?:\/(login|update))?$/;
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(id);

function validBody(action, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const keys = Object.keys(data);
  if (action === 'login') {
    return keys.every(k => k === 'kind' || k === 'id') && ACCOUNT_KINDS.includes(data.kind)
      && (!Object.hasOwn(data, 'id') || validId(data.id));
  }
  return validId(data.id) && keys.length > 1 && keys.every(k => k === 'id'
    || (k === 'enabled' && typeof data.enabled === 'boolean')
    || (k === 'maxConcurrent' && Number.isInteger(data.maxConcurrent) && data.maxConcurrent >= 1 && data.maxConcurrent <= 8));
}

// Không phân tích một phần thân yêu cầu nếu vượt giới hạn.
async function readBody(req) {
  const type = req.headers['content-type'];
  if (type && !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(type)) return null;
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= 1024) chunks.push(chunk);
  }
  if (!size || size > 1024) return null;
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
}

// Tên nhóm do CLI/Office cung cấp có thể chứa dữ liệu riêng. Giữ số liệu kể cả
// khi chưa nhận diện được tên model, không chuyển tiếp chuỗi tùy ý đến trình duyệt.
const quotaName = /^(?:session|weekly|5 giờ|Tuần|(?:gemini|claude|gpt|opus|sonnet|haiku|flash|pro|codex)(?:[ _.-]+(?:\d{1,4}|opus|sonnet|haiku|flash|pro|lite|preview|high|low|thinking|codex))*)$/i;
function publicWindow({ key, label, pct, resetsAt }, index) {
  return {
    key: quotaName.test(key) ? key : 'quota-' + (index + 1),
    label: quotaName.test(label) ? label : 'Hạn mức ' + (index + 1),
    pct, resetsAt,
  };
}

export function createAccountsApi({ dir, resolveBin, usage = () => null, getAccountOutUntil = () => 0, now = Date.now }) {
  // Một kho cho mỗi createHq, dùng chung với engine. Chỉ mở khi cần để lỗi
  // metadata không cản khởi động các phần khác của HQ.
  let accounts;
  const getAccounts = () => accounts ??= createAccounts({ dir, resolveBin, now });

  async function list() {
    const rows = await getAccounts().list();
    const options = { now: now(), resolveBin };
    // Office chỉ là nguồn dự phòng. Lỗi đọc Office không được làm thao tác
    // đăng nhập đã ghi thành công trông như thất bại và khiến UI gửi lại.
    if (rows.some(row => row.loggedIn)) {
      try { options.office = usage(); } catch { /* Vẫn đọc quota trực tiếp từ profile. */ }
    }
    const readings = await Promise.all(rows.map(row => readAccountUsage(row, options)));
    const at = now();
    return rows.map((row, index) => {
      const { id, kind, email, loggedIn, loginState, enabled, maxConcurrent } = row;
      const maskedEmail = loggedIn && email ? email[0] + '***' + email.slice(email.indexOf('@')) : '';
      const { windows, until } = readings[index];
      const mark = getAccountOutUntil(id);
      const reset = Math.max(until, Number.isFinite(mark) ? mark : 0);
      return { id, kind, maskedEmail, loggedIn, loginState, enabled, maxConcurrent, windows: windows.map(publicWindow),
        until: reset > at ? reset : 0 };
    });
  }

  async function handle(req, res, url, json) {
    const fail = (code, error) => json(res, code, { ok: false, error });
    if (req.headers['x-hq'] !== '1') return fail(403, 'Thiếu header X-HQ');
    const match = route.exec(url.pathname);
    if (!match) return fail(404, 'Không có API này');
    const action = match[1];
    if (req.method !== (action ? 'POST' : 'GET')) return fail(405, 'Phương thức không hợp lệ');
    const invalid = () => fail(400, 'Yêu cầu tài khoản không hợp lệ');
    if (url.search || (!action && (req.headers['transfer-encoding'] || Number(req.headers['content-length'])))) return invalid();
    try {
      if (action) {
        const data = await readBody(req).catch(() => null);
        if (!validBody(action, data)) return invalid();
        if (action === 'login') getAccounts().login(data.kind, data.id);
        else {
          const { id, ...changes } = data;
          await getAccounts().update(id, changes);
        }
      }
      return json(res, 200, { ok: true, accounts: await list() });
    } catch {
      return fail(400, 'Không thể xử lý tài khoản');
    }
  }

  return { handle, getAccounts };
}
