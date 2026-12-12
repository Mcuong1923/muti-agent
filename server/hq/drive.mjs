// Trao đổi thủ công với CEO. Chỉ đọc các trường văn bản của HQ và hai hộp thư Markdown.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { redact } from '../redact.mjs';
import { companyCto, openTickets } from './organization.mjs';

export function driveSettings(value = { enabled: false, path: '' }) {
  if (typeof value?.enabled !== 'boolean' || typeof value.path !== 'string' ||
      value.path.includes('\0') || (value.enabled && !path.isAbsolute(value.path.trim()))) {
    throw new Error('Cầu nối Drive cần trạng thái bật/tắt và đường dẫn tuyệt đối khi bật');
  }
  return { enabled: value.enabled, path: value.path.trim() };
}

const hash = (text) => createHash('sha256').update(text).digest('hex');
const archive = { 'tra-loi': 'da-xu-ly', 'ke-hoach': 'da-giao' };
const invalid = () => new Error('Đường dẫn Drive không an toàn');
function directory(parent, name) {
  if (!name || name === '.' || name === '..' || path.basename(name) !== name) throw invalid();
  const target = path.join(parent, name);
  if (fs.realpathSync(parent) !== parent) throw invalid();
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!stat) fs.mkdirSync(target);
  if ((stat && !stat.isDirectory()) || fs.realpathSync(target) !== target) throw invalid();
  return target;
}

function publish(dir, name, text) {
  const target = path.join(dir, name);
  if (fs.realpathSync(dir) !== dir || fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) throw invalid();
  const tmp = path.join(dir, '.' + randomUUID());
  fs.writeFileSync(tmp, text, { flag: 'wx', mode: 0o600 });
  try { fs.renameSync(tmp, target); } finally { fs.rmSync(tmp, { force: true }); }
}

const secretLabel = /(?:api[_ -]?key|password|passwd|secret|token|authorization|bearer|credential|mật khẩu|mã\s+pin)s?\b\s*["']?\s*[:= ]|\bpin\b["']?\s*(?:[:=]|\d)/i;
const sqlLine = /\b(?:select\s+\S|(?:insert|replace|merge)\s+into\b|delete\s+from\b|update\s+\S+\s+set\b|(?:create|alter|drop|truncate)\s+(?:table|view|index|database|schema)\b)/i;
const credential = /AIza[\w-]{12,}|sk-[\w-]{12,}|gh[pousr]_[\w]+|github_pat_|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]+|eyJ[\w-]+\.eyJ[\w-]+|:\/\/[^\s/@]+:[^\s/@]+@/;
const sourceLine = /(?:^|\s)(?:const|let|var|function|import|export|class|def|return)\s|=>|\b\w+(?:\.\w+)*\([^)]*\)\s*[;{]?\s*$|^\s{4}|[{};]\s*$|<\/?[a-z]+[\s>]|^\s*(?:diff --git|@@|[+-]{3} )/i;

function summary(value, secrets) {
  let text = String(value ?? '');
  for (const secret of secrets) text = text.replaceAll(secret, '[đã ẩn]');
  return text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '')
    .replace(/(`{3,}|~{3,})[\s\S]*?(?:\1|$)/g, '').replace(/`[^`\n]*`/g, '')
    .split(/\r?\n/).filter((line) => !/node_modules/i.test(line) && !secretLabel.test(line) &&
      !credential.test(line) && !sourceLine.test(line) && !sqlLine.test(line))
    .map((line) => redact(line.trim())).filter(Boolean).join(' ').slice(0, 1200);
}

function brief(db, project, clean) {
  const tickets = db.tickets.filter((t) => t.projectId === project.id);
  const reports = db.messages.filter((m) => m.projectId === project.id).slice(-8);
  const section = (title, rows) => ['## ' + title, ...rows.filter(Boolean), ''].join('\n');
  return [
    '# ' + clean(project.name),
    section('Mục tiêu', [clean(project.objective)]),
    section('Yêu cầu', [clean(project.requirements)]),
    section('Kế hoạch đã lưu', tickets.filter((t) => t.plan?.text).slice(-10).map((t) => clean(t.id + ' ' + t.plan.text))),
    section('Ticket mở', openTickets(db, project.id).map((t) => clean([t.id, t.status, t.title].join(' ')))),
    section('Báo cáo gần đây', [...tickets.filter((t) => t.result).sort((a, b) => a.updatedAt - b.updatedAt).slice(-5).map((t) => clean(t.result)),
      ...reports.map((m) => [clean(m.subject), clean(m.body)].filter(Boolean).join(' — '))]),
  ].join('\n');
}

export function createDriveBridge({ store, desk, createTicket, launch = promisify(execFile) }) {
  const db = store.db;
  const published = new Map();
  let samples = new Map();
  let config, root, interval, timer, lastExport, lastSyncAt, pendingFiles, exportError, scanError;

  function base() {
    const configured = path.resolve(config.path);
    const parent = fs.realpathSync(path.dirname(configured));
    if (root && root !== path.join(parent, path.basename(configured))) throw invalid();
    return root = directory(parent, path.basename(configured));
  }

  function exportFiles() {
    timer = null;
    lastExport = Date.now();
    const secrets = [db.settings.gemini?.apiKey, ...db.runs.map((r) => r.pass)].filter(Boolean);
    const clean = (s) => summary(s, secrets);
    exportError = '';
    try {
      const parent = base();
      for (const project of db.projects) {
        try {
          const dir = directory(parent, project.id);
          const questions = directory(dir, 'hoi');
          for (const kind of Object.keys(archive)) directory(dir, kind);
          const write = (folder, name, text) => {
            const file = path.join(folder, name);
            const digest = hash(text);
            if (published.get(file) !== digest) {
              publish(folder, name, text);
              published.set(file, digest);
            }
          };
          write(dir, 'brief.md', brief(db, project, clean));
          for (const q of db.lookups || []) {
            if (q.projectId === project.id && q.status === 'pending' && /^L-\d+$/.test(q.id)) {
              const instruction = q.type === 'image' ? 'Trả ảnh cho yêu cầu này tại trang Tra cứu của HQ.' :
                'Lưu câu trả lời dạng văn bản vào tra-loi/' + q.id + '.md của dự án này.';
              write(questions, q.id + '.md', '# Tra cứu ' + q.id + '\n\n' + clean(q.question) +
                '\n\n' + instruction + '\n');
            }
          }
        } catch (err) { exportError = err.message; }
      }
      if (!exportError) lastSyncAt = Date.now();
    } catch (err) { exportError = err.message; }
  }

  function importFile(project, dir, kind, name, next) {
    const file = path.join(dir, name);
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.nlink !== 1 || fs.realpathSync(file) !== file) throw invalid();
    const stamp = (s) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join('/');
    next.set(file, stamp(info));
    if (!info.size || samples.get(file) !== stamp(info)) return false;
    const limit = kind === 'ke-hoach' ? 20000 : 30000;
    if (info.size > 4 * limit) throw new Error('Tệp Drive quá dài');
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    let raw;
    try {
      if (stamp(fs.fstatSync(fd)) !== stamp(info)) return false;
      const bytes = Buffer.alloc(info.size);
      if (fs.readSync(fd, bytes) !== bytes.length || stamp(fs.fstatSync(fd)) !== stamp(info)) return false;
      raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } finally { fs.closeSync(fd); }
    const text = raw.trim();
    if (!text) return false;
    if (text.length > limit || text.includes('\0')) throw new Error('Nội dung Drive không hợp lệ hoặc quá dài');
    const receipt = hash(JSON.stringify([project.id, kind, name, raw]));
    const receipts = db.driveReceipts ||= {};
    if (!receipts[receipt]) {
      if (kind === 'tra-loi') {
        const id = name.slice(0, -3);
        if (!/^L-\d+$/.test(id) || !db.lookups.some((q) => q.id === id && q.projectId === project.id && q.type === 'research' && q.status === 'pending')) {
          throw new Error('Không có yêu cầu tra cứu đang chờ trong dự án');
        }
        desk.answer({ id, text });
      } else {
        const cto = companyCto(db);
        if (!cto) throw new Error('Chưa có CTO đang bật cho dự án');
        createTicket({ projectId: project.id, title: text.split('\n', 1)[0].replace(/^#+\s*/, '') || name,
          body: text, createdBy: 'commander', assignee: cto.id });
      }
      receipts[receipt] = true;
    }
    // Chốt cả nghiệp vụ lẫn biên nhận trong cùng một bản DB trước khi di chuyển tệp.
    store.flush();
    const dest = directory(dir, archive[kind]);
    if (fs.realpathSync(dest) !== dest || fs.realpathSync(file) !== file || stamp(fs.lstatSync(file)) !== stamp(info)) return false;
    let target = path.join(dest, name);
    if (fs.lstatSync(target, { throwIfNoEntry: false })) target = path.join(dest, randomUUID() + '.md');
    fs.renameSync(file, target);
    next.delete(file);
    return true;
  }

  function scan() {
    if (!config.enabled) return;
    const next = new Map();
    pendingFiles = 0;
    scanError = '';
    try {
      const parent = base();
      for (const project of db.projects) {
        for (const kind of Object.keys(archive)) {
          try {
            const dir = directory(directory(parent, project.id), kind);
            for (const name of fs.readdirSync(dir)) {
              if (name.startsWith('.') || !name.endsWith('.md')) continue;
              pendingFiles++;
              try { if (importFile(project, dir, kind, name, next)) pendingFiles--; }
              catch (err) { scanError = err.message; }
            }
          } catch (err) { scanError = err.message; }
        }
      }
      if (!scanError) lastSyncAt = Date.now();
    } catch (err) { scanError = err.message; }
    samples = next;
  }

  function update() {
    const current = driveSettings(db.settings.driveBridge);
    if (config?.enabled !== current.enabled || config?.path !== current.path) {
      clearTimeout(timer);
      clearInterval(interval);
      config = current;
      timer = root = lastSyncAt = null;
      pendingFiles = 0;
      exportError = scanError = '';
      samples.clear();
      published.clear();
      if (config.enabled) {
        exportFiles();
        interval = setInterval(() => { scan(); if (exportError && !timer) exportFiles(); }, 30000).unref();
      }
    } else if (config.enabled && !timer) {
      timer = setTimeout(exportFiles, Math.max(0, lastExport + 10000 - Date.now())).unref();
    }
  }
  update();
  store.on('change', update);
  return {
    scan,
    status: () => ({ ok: true, ...config, lastSyncAt, pendingFiles, error: scanError || exportError }),
    async open() {
      if (!config.enabled) throw new Error('Cầu nối Drive đang tắt');
      const command = { darwin: 'open', win32: 'explorer.exe', linux: 'xdg-open' }[process.platform];
      if (!command) throw new Error('Hệ điều hành chưa hỗ trợ mở thư mục');
      await launch(command, [base()]);
    },
  };
}
