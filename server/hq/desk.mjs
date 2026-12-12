// Bàn Tra cứu & Tạo ảnh: agent hỏi tài liệu/kiến thức hoặc xin ảnh bằng `hq ask` / `hq image`
// để khỏi tốn token của CLI lập trình.
//  1. Có Gemini API key: gọi Gemini API (tra cứu có Google Search, tạo ảnh bằng model ảnh) và trả kết quả ngay.
//  2. Chưa có key, chế độ chuyển tay hoặc API lỗi/hết quota: đưa vào hàng chờ để CEO hỏi trên Gemini/ChatGPT web
//     rồi dán kết quả về. Hypexus nhắn kết quả cho agent và mở lại ticket nếu agent đang chờ.
// Không điều khiển tự động trang web chat: việc đó vi phạm điều khoản của dịch vụ.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const API = 'https://generativelanguage.googleapis.com/v1beta';
const MAX_ANSWER = 30_000;
const IMAGE_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };

export function deskSettings(settings = {}) {
  const g = settings.gemini || {};
  return { hasKey: Boolean(g.apiKey), textModel: g.textModel || '', imageModel: g.imageModel || '', mode: g.mode === 'manual' ? 'manual' : 'auto' };
}

/** Chỉ cho ghi ảnh vào bên trong worktree của ticket */
export function insideDir(root, rel) {
  if (!root || !rel) return '';
  const target = path.resolve(root, String(rel));
  const base = path.resolve(root);
  return target.startsWith(base + path.sep) ? target : '';
}

export function createDesk({ store, dir, sendMessage, note, kick, fetchImpl = (...a) => fetch(...a) }) {
  const db = () => store.db;
  const key = () => db().settings.gemini?.apiKey || '';
  const lookups = () => (db().lookups ||= []);
  const imagesDir = path.join(dir, 'lookups');

  async function call(route, init = {}) {
    const res = await fetchImpl(`${API}/${route}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key(), ...init.headers },
      signal: AbortSignal.timeout(init.timeout || 120_000),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(j.error?.message || `Gemini API trả lỗi ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return j;
  }

  async function listModels() {
    if (!key()) return { text: [], image: [] };
    const j = await call('models?pageSize=1000', { timeout: 15_000 });
    const all = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => ({ id: String(m.name).replace(/^models\//, ''), label: m.displayName || m.name }));
    return { text: all.filter((m) => !/image/i.test(m.id)), image: all.filter((m) => /image/i.test(m.id)) };
  }

  async function modelFor(type) {
    const g = db().settings.gemini || {};
    const chosen = type === 'image' ? g.imageModel : g.textModel;
    if (chosen) return chosen;
    const models = await listModels();
    const list = type === 'image' ? models.image : models.text;
    const found = list[0]?.id;
    if (!found) throw new Error(type === 'image' ? 'Tài khoản Gemini API chưa có model tạo ảnh' : 'Không tìm thấy model Gemini');
    return found;
  }

  async function viaApi(lookup, cwd) {
    const model = await modelFor(lookup.type);
    const contents = [{ role: 'user', parts: [{ text: lookup.question }] }];
    if (lookup.type === 'image') {
      const j = await call(`models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', body: JSON.stringify({ contents, generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } }),
      });
      const parts = j.candidates?.[0]?.content?.parts || [];
      const img = parts.find((p) => p.inlineData?.data);
      if (!img) throw new Error('Gemini không trả về ảnh');
      const file = saveImage(lookup, Buffer.from(img.inlineData.data, 'base64'), img.inlineData.mimeType, cwd);
      const caption = parts.map((p) => p.text || '').join('').trim();
      return { answer: caption.slice(0, MAX_ANSWER), image: file, model };
    }
    const j = await call(`models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', body: JSON.stringify({ contents, tools: [{ google_search: {} }] }),
    });
    const candidate = j.candidates?.[0];
    const text = (candidate?.content?.parts || []).map((p) => p.text || '').join('').trim();
    if (!text) throw new Error('Gemini không trả lời');
    const sources = [...new Map((candidate?.groundingMetadata?.groundingChunks || [])
      .filter((c) => c.web?.uri).map((c) => [c.web.uri, c.web.title || c.web.uri])).entries()].slice(0, 8);
    const withSources = sources.length ? `${text}\n\nNguồn:\n${sources.map(([uri, title]) => `- ${title}: ${uri}`).join('\n')}` : text;
    return { answer: withSources.slice(0, MAX_ANSWER), model };
  }

  function saveImage(lookup, buffer, mime, cwd) {
    const ext = IMAGE_TYPES[mime] || '.png';
    const project = store.project?.(lookup.projectId);
    if (lookup.direct || project?.workMode === 'direct') {
      if (lookup.out) throw new Error('Ảnh direct phải lưu ngoài thư mục dự án. Bỏ --out.');
      const tmp = fs.realpathSync(os.tmpdir());
      const root = fs.realpathSync(project.repoPath);
      if (tmp === root || tmp.startsWith(root + path.sep)) throw new Error('Thư mục tạm nằm trong dự án');
      const file = path.join(fs.mkdtempSync(path.join(tmp, 'hq-image-')), lookup.id + ext);
      fs.writeFileSync(file, buffer, { flag: 'wx', mode: 0o600 });
      return file;
    }
    let file = insideDir(cwd, lookup.out);
    if (file && !path.extname(file)) file += ext;
    if (!file) file = path.join(imagesDir, `${lookup.id}${ext}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buffer);
    return file;
  }

  function finish(lookup, result, via) {
    Object.assign(lookup, { status: 'done', via, answer: result.answer || '', image: result.image || '', model: result.model || '', doneAt: Date.now() });
    if (lookups().length > 500) db().lookups = lookups().slice(-500);
    store.save();
  }

  const reply = (lookup) => lookup.type === 'image'
    ? `Ảnh ${lookup.id} đã lưu tại: ${lookup.image}${lookup.answer ? `\nGhi chú: ${lookup.answer}` : ''}`
    : `Kết quả tra cứu ${lookup.id}:\n${lookup.answer}`;

  /** Lệnh hq ask / hq image của agent */
  async function ask({ type, question, out, agent, ticket, project }) {
    const text = String(question || '').trim();
    if (!text) throw new Error(type === 'image' ? 'Thiếu mô tả ảnh' : 'Thiếu câu hỏi');
    if (text.length > 8000) throw new Error('Câu hỏi tối đa 8.000 ký tự');
    if (type === 'image' && project.workMode === 'direct' && out) throw new Error('Ảnh direct lưu ngoài dự án. Bỏ --out.');
    const lookup = {
      direct: project.workMode === 'direct',
      id: `L-${store.next('lookup')}`, type: type === 'image' ? 'image' : 'research', question: text,
      out: type === 'image' && out ? String(out).slice(0, 300) : '', by: agent.id, ticketId: ticket.id, projectId: project.id,
      status: 'pending', via: '', answer: '', image: '', model: '', reason: '', at: Date.now(), doneAt: 0,
    };
    lookups().push(lookup);
    store.save();
    const g = db().settings.gemini || {};
    if (key() && g.mode !== 'manual') {
      try {
        finish(lookup, await viaApi(lookup, ticket.worktree), 'api');
        return reply(lookup);
      } catch (err) {
        lookup.reason = err.status === 429 ? 'Gemini API hết quota' : `Gemini API lỗi: ${err.message}`;
      }
    } else lookup.reason = key() ? 'Chế độ chuyển tay' : 'Chưa có Gemini API key';
    store.save();
    return `Đã chuyển yêu cầu ${lookup.id} cho CEO tra qua web chat (${lookup.reason}). Kết quả sẽ được nhắn cho bạn.
Làm tiếp phần việc không cần kết quả này. Nếu bắt buộc phải chờ, gọi: hq block "chờ kết quả ${lookup.id}"`;
  }

  /** CEO dán kết quả tra cứu hoặc tải ảnh lên */
  function answer({ id, text, image }) {
    const lookup = lookups().find((l) => l.id === id);
    if (!lookup) throw new Error('Không có yêu cầu này');
    if (lookup.status !== 'pending') throw new Error('Yêu cầu đã được xử lý');
    const ticket = store.ticket(lookup.ticketId);
    const result = { answer: String(text || '').trim().slice(0, MAX_ANSWER) };
    if (lookup.type === 'image') {
      const m = /^data:(image\/[\w+.-]+);base64,(.+)$/s.exec(String(image || ''));
      if (!m || !IMAGE_TYPES[m[1]]) throw new Error('Chọn ảnh PNG, JPG, WebP hoặc GIF');
      result.image = saveImage(lookup, Buffer.from(m[2], 'base64'), m[1], ticket?.worktree && fs.existsSync(ticket.worktree) ? ticket.worktree : '');
    } else if (!result.answer) throw new Error('Dán kết quả tra cứu');
    finish(lookup, result, 'manual');
    if (ticket && ticket.assignee === lookup.by && ticket.status === 'blocked') {
      ticket.status = 'todo';
      note(ticket, 'commander', `Đã có kết quả ${lookup.id}, tiếp tục ticket`);
    }
    sendMessage({ from: 'commander', to: lookup.by, subject: `Kết quả ${lookup.id}`, body: reply(lookup), act: 'inform', ticketId: lookup.ticketId, projectId: lookup.projectId });
    store.save();
    kick();
    return lookup;
  }

  function cancel({ id, reason }) {
    const lookup = lookups().find((l) => l.id === id);
    if (!lookup || lookup.status !== 'pending') throw new Error('Không có yêu cầu đang chờ này');
    Object.assign(lookup, { status: 'cancelled', doneAt: Date.now() });
    const why = String(reason || '').trim().slice(0, 1000);
    sendMessage({ from: 'commander', to: lookup.by, subject: `Hủy ${lookup.id}`, body: `CEO không tra cứu ${lookup.id}${why ? `: ${why}` : ''}. Tự xử lý bằng thông tin hiện có.`, act: 'inform', ticketId: lookup.ticketId, projectId: lookup.projectId });
    const ticket = store.ticket(lookup.ticketId);
    if (ticket && ticket.assignee === lookup.by && ticket.status === 'blocked') ticket.status = 'todo';
    store.save();
    kick();
    return lookup;
  }

  return { ask, answer, cancel, listModels };
}
