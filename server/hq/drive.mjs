// Trao đổi thủ công với CEO qua các hộp thư Markdown của dự án được phép.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { dataDir } from '../data-dir.mjs';
import { reviewDiff, summary } from './drive-filter.mjs';
import { directory, driveRoot, publish, sameDrivePath } from './drive-path.mjs';
import { driveAllowed, driveProjectIds } from './drive-projects.mjs';
import { relatedRoots } from './lanes.mjs';
import { companyCto, openTickets } from './organization.mjs';

export function driveSettings(value = { enabled: false, path: '' }) {
  if (typeof value?.enabled !== 'boolean' || typeof value.path !== 'string' ||
      value.path.includes('\0') || (value.enabled && !path.isAbsolute(value.path.trim()))) {
    throw new Error('Cầu nối Drive cần trạng thái bật/tắt và đường dẫn tuyệt đối khi bật');
  }
  return { enabled: value.enabled, path: value.path.trim(), projectIds: driveProjectIds(value.projectIds) };
}

const hash = (text) => createHash('sha256').update(text).digest('hex');
const archive = { 'tra-loi': 'da-xu-ly', 'ke-hoach': 'da-giao', hoi: 'da-giao' };
const feedbackFile = /^phan-hoi-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const reviewIdPattern = /^R-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const appRoot = fileURLToPath(new URL('../../', import.meta.url));
const invalid = () => new Error('Đường dẫn Drive không an toàn');
const stamp = (s) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join('/');
const unchanged = (file, info) => sameDrivePath(file, file) && stamp(fs.lstatSync(file)) === stamp(info);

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
    if (path.basename(path.resolve(config.path)) !== 'Hypexus-Bridge' ||
        relatedRoots(config.path, dataDir(appRoot)) ||
        db.projects.some((p) => p.repoPath && relatedRoots(config.path, p.repoPath))) throw invalid();
    return root = driveRoot(config.path, root);
  }

  const projectsAllowed = () => db.projects.filter((project) => driveAllowed(config, project.id));
  const knownSecrets = () => [db.settings.gemini?.apiKey, ...db.runs.map((r) => r.pass)]
    .filter((value) => typeof value === 'string' && value);

  function exportFiles() {
    timer = null;
    lastExport = Date.now();
    exportError = '';
    const projects = projectsAllowed();
    if (!projects.length) return;
    const secrets = knownSecrets();
    const clean = (s) => summary(s, secrets);
    try {
      const parent = base();
      for (const project of projects) {
        try {
          const dir = directory(parent, project.id);
          const questions = directory(dir, 'hoi');
          for (const kind of ['tra-loi', 'ke-hoach', 'duyet']) directory(dir, kind);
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

  function review({ ticketId, diff }) {
    if (!config.enabled) throw new Error('Cầu nối Drive đang tắt');
    const ticket = typeof ticketId === 'string' && /^T-\d+$/.test(ticketId) && store.ticket(ticketId);
    if (!ticket || !store.project(ticket.projectId) || !driveAllowed(config, ticket.projectId)) {
      throw new Error('Chọn ticket thuộc dự án được phép trao đổi qua Drive');
    }
    const patch = reviewDiff(diff, knownSecrets());
    const dir = directory(directory(base(), ticket.projectId), 'duyet');
    const requests = db.driveReviews ||= {};
    const id = 'R-' + randomUUID();
    if (Object.hasOwn(requests, id)) throw new Error('Mã yêu cầu rà soát đã tồn tại');
    // Hàng trong diff có thể chứa fence Markdown của chính tệp đang được rà soát.
    const fence = '`'.repeat(patch.match(/`+/g)?.reduce((max, run) => Math.max(max, run.length + 1), 3) ?? 3);
    const block = patch.endsWith('\n') ? patch : patch + '\n';
    const markdown = [`# Rà soát ${id}`, '', `Ticket gốc ${ticketId}.`,
      `Lưu nhận xét vào hoi/${id}.md.`, '', fence + 'diff', block + fence, ''].join('\n');
    const target = path.join(dir, id + '.md');
    requests[id] = { projectId: ticket.projectId, ticketId };
    let persisted = false;
    try {
      store.flush();
      persisted = true;
      const fd = fs.openSync(target, 'wx', 0o600);
      try {
        try { fs.writeFileSync(fd, markdown); }
        finally { fs.closeSync(fd); }
      } catch (err) { fs.unlinkSync(target); throw err; }
    } catch (err) {
      delete requests[id];
      if (persisted) store.flush();
      throw err;
    }
    lastSyncAt = Date.now();
    return { ok: true, id };
  }

  function assignCto(project, kind, name, text, request) {
    const cto = companyCto(db);
    if (!cto) throw new Error('Chưa có CTO đang bật cho dự án');
    const heading = text.split('\n', 1)[0].replace(/^#+\s*/, '') || name;
    const ticket = createTicket({ projectId: project.id, createdBy: 'commander', assignee: cto.id,
      title: request ? `Rà soát ${request.ticketId} · ${heading}` : heading,
      body: request ? `Ticket gốc ${request.ticketId} · Rà soát ${name.slice(0, -3)}\n\n${text}` : text });
    if (kind === 'hoi') {
      // createTicket hẹn lịch chạy ở tick kế tiếp; chốt trạng thái chờ duyệt ngay khi nhập.
      ticket.status = 'blocked';
      (ticket.notes ||= []).push({ kind: 'block', by: 'hệ thống', at: Date.now(),
        text: 'Nội dung Markdown từ Drive cần CEO kiểm tra và mở chặn trước khi chạy.' });
    }
  }

  function importFile(project, dir, kind, name, next) {
    const file = path.join(dir, name);
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.nlink !== 1 || !unchanged(file, info)) throw invalid();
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
    if (!unchanged(file, info)) return false;
    const id = name.slice(0, -3);
    if (kind === 'hoi' && reviewIdPattern.test(id)) {
      const request = db.driveReviews?.[id];
      if (!request || request.projectId !== project.id || store.ticket(request.ticketId)?.projectId !== project.id) {
        throw new Error('Không có yêu cầu rà soát khớp mã trong dự án');
      }
      if (!request.received) {
        assignCto(project, kind, name, text, request);
        request.received = true;
      }
    } else {
      const receipt = hash(JSON.stringify([project.id, kind, name, raw]));
      const receipts = db.driveReceipts ||= {};
      if (!receipts[receipt]) {
        if (kind === 'tra-loi') {
          if (!/^L-\d+$/.test(id) || !db.lookups.some((q) => q.id === id && q.projectId === project.id && q.type === 'research' && q.status === 'pending')) {
            throw new Error('Không có yêu cầu tra cứu đang chờ trong dự án');
          }
          desk.answer({ id, text });
        } else assignCto(project, kind, name, text);
        receipts[receipt] = true;
      }
    }
    // Chốt cả nghiệp vụ lẫn biên nhận trong cùng một bản DB trước khi di chuyển tệp.
    store.flush();
    const dest = directory(dir, archive[kind]);
    if (!sameDrivePath(dest, dest) || !unchanged(file, info)) return false;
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
      const projects = projectsAllowed();
      const parent = projects.length ? base() : null;
      for (const project of projects) {
        for (const kind of Object.keys(archive)) {
          try {
            const dir = directory(directory(parent, project.id), kind);
            for (const name of fs.readdirSync(dir)) {
              if (name.startsWith('.') || !name.endsWith('.md')) continue;
              if (kind === 'hoi' && !feedbackFile.test(name) && !reviewIdPattern.test(name.slice(0, -3))) continue;
              pendingFiles++;
              try { if (importFile(project, dir, kind, name, next)) pendingFiles--; }
              catch (err) { scanError = err.message; }
            }
          } catch (err) { scanError = err.message; }
        }
      }
      if (projects.length && !scanError) lastSyncAt = Date.now();
    } catch (err) { scanError = err.message; }
    samples = next;
  }

  function update() {
    const current = driveSettings(db.settings.driveBridge ?? undefined);
    const rootChanged = config?.enabled !== current.enabled || config?.path !== current.path;
    if (rootChanged || config?.projectIds.join(',') !== current.projectIds.join(',')) {
      clearTimeout(timer);
      clearInterval(interval);
      config = current;
      if (rootChanged) root = null;
      timer = lastSyncAt = null;
      pendingFiles = 0;
      exportError = scanError = '';
      samples.clear();
      published.clear();
      if (config.enabled && config.projectIds.length) {
        exportFiles();
        interval = setInterval(() => { scan(); if (exportError && !timer) exportFiles(); }, 30000).unref();
      }
    } else if (config.enabled && config.projectIds.length && !timer) {
      timer = setTimeout(exportFiles, Math.max(0, lastExport + 10000 - Date.now())).unref();
    }
  }
  update();
  store.on('change', update);
  return {
    scan,
    review,
    status: () => ({ ok: true, ...config, projectIds: [...config.projectIds], lastSyncAt, pendingFiles, error: scanError || exportError }),
    async open() {
      if (!config.enabled) throw new Error('Cầu nối Drive đang tắt');
      const command = { darwin: 'open', win32: 'explorer.exe', linux: 'xdg-open' }[process.platform];
      if (!command) throw new Error('Hệ điều hành chưa hỗ trợ mở thư mục');
      await launch(command, [base()]);
    },
  };
}
