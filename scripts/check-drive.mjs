#!/usr/bin/env node
// Chỉ kiểm mirror được chỉ định; không đăng nhập Drive, gọi HQ hay chạy agent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createDriveBridge } from '../server/hq/drive.mjs';
import { createStore } from '../server/hq/store.mjs';

const sourceRoot = fileURLToPath(new URL('..', import.meta.url));
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const inside = (parent, child) => {
  const rel = path.relative(parent, child);
  return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
};

export function parseArgs(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return null;
  if (args.length !== 2 || args[0] !== '--path' || !path.isAbsolute(args[1]) || args[1].includes('\0')) {
    throw new Error('Dùng: node scripts/check-drive.mjs --path "<đường dẫn tuyệt đối tới Hypexus-Bridge đã có>"');
  }
  return args[1];
}

function existingRoot(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) throw new Error('Cần đường dẫn tuyệt đối');
  // Bỏ dấu phân cách cuối để lstat không theo liên kết thư mục trên POSIX.
  if (fs.lstatSync(path.resolve(value)).isSymbolicLink()) throw new Error('Không dùng gốc Drive là liên kết tượng trưng');
  // realpath lấy đúng cách viết NFC/NFD của volume, không tự sửa hoặc chọn tài khoản.
  const root = fs.realpathSync(value);
  if (!fs.statSync(root).isDirectory() || path.basename(root).normalize('NFC') !== 'Hypexus-Bridge') {
    throw new Error('Chỉ dùng thư mục Hypexus-Bridge riêng đã có');
  }
  if (inside(fs.realpathSync(sourceRoot), root)) throw new Error('Thư mục kiểm phải ở ngoài repository');
  if (inside(root, fs.realpathSync(os.tmpdir()))) throw new Error('Store tạm phải ở ngoài Drive');
  return root;
}

function manifest(dir, prefix = '') {
  const files = [];
  for (const entry of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = path.join(prefix, entry.name);
    if (entry.isDirectory()) files.push(...manifest(dir, rel));
    else if (entry.isFile()) {
      const content = fs.readFileSync(path.join(dir, rel));
      files.push({ path: rel.split(path.sep).join('/'), bytes: content.length, sha256: sha256(content) });
    } else throw new Error('Có liên kết hoặc tệp đặc biệt trong project kiểm');
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export async function checkDrive(value) {
  const report = {
    ok: false, version: 2, mode: 'local-mirror',
    cloud: { verified: false, reason: 'Chỉ quan sát filesystem cục bộ; chưa xác nhận upload/download cloud.' },
    projectId: null, checks: [], files: [], missingFeatures: [],
    hooks: ['createDriveBridge', 'brief', 'lookup', 'answer', 'plan', 'feedback', 'review'],
    impact: 'Chỉ ghi project tổng hợp riêng trên mirror chỉ định; store riêng, không gọi HQ, đăng nhập hay chọn tài khoản.',
  };
  let bridge, store, projectDir;
  const check = (name, condition) => {
    report.checks.push({ name, ok: Boolean(condition) });
    return Boolean(condition);
  };
  try {
    const root = existingRoot(value);
    const projectId = 'smoke-' + randomBytes(12).toString('hex');
    const target = path.join(root, projectId);
    // Tạo độc quyền trước khi bridge ghi; không bao giờ tái sử dụng project đã có.
    fs.mkdirSync(target);
    projectDir = target;
    report.projectId = projectId;
    report.path = projectId + '/brief.md';
    report.root = root;
    const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hq-drive-check-')));
    if (inside(root, temporary)) throw new Error('Store tạm phải ở ngoài Drive');
    report.temporaryStore = temporary;
    report.retained = true;
    store = createStore(temporary);
    const { db } = store;
    const secret = 'gia-tri-nhay-cam-' + randomUUID();
    const runPass = 'mat-khau-phien-' + randomUUID();
    const unsafe = ['Văn bản tổng hợp an toàn', secret, runPass, 'API_KEY=khong-duoc-xuat',
      '```js', 'const privateExample = 42;', '```', 'SELECT email FROM smoke_people', 'node_modules/no-export'].join('\n');
    Object.assign(db.settings, { autoRun: false, autoMerge: false, ctoAgentId: 'smoke-cto',
      gemini: { apiKey: secret }, driveBridge: { enabled: true, path: root, projectIds: [projectId] } });
    db.projects.push({ id: projectId, name: 'Kiểm cầu nối tiếng Việt', objective: unsafe, requirements: 'Chỉ Markdown tổng hợp' });
    db.agents.push({ id: 'smoke-cto', role: 'cto', enabled: true });
    db.runs.push({ id: 'smoke-run', pass: runPass });
    db.tickets.push({ id: 'T-1', projectId, title: 'Công việc tổng hợp', status: 'todo',
      plan: { text: 'Kế hoạch tổng hợp' }, result: unsafe });
    db.messages.push({ projectId, subject: 'Báo cáo tổng hợp', body: unsafe });
    db.lookups.push({ id: 'L-1', projectId, type: 'research', status: 'pending', ticketId: 'T-1', question: unsafe });
    const answers = [], tickets = [];
    bridge = createDriveBridge({ store, desk: { answer(args) {
      answers.push(args);
      db.lookups.find((q) => q.id === args.id).status = 'done';
      store.save();
    } }, createTicket(args) {
      const ticket = { ...args, id: 'T-' + (tickets.length + 2), status: 'todo' };
      tickets.push(ticket);
      db.tickets.push(ticket);
      store.save();
      return ticket;
    }, launch() { throw new Error('Không được mở ứng dụng trong smoke'); } });
    const read = (rel) => fs.readFileSync(path.join(projectDir, rel), 'utf8');
    const write = (rel, text) => fs.writeFileSync(path.join(projectDir, rel), text, { flag: 'wx', mode: 0o600 });
    const archived = (rel, text) => fs.existsSync(path.join(projectDir, rel)) && read(rel) === text;
    check('bridge-enabled', bridge.status().enabled === true && !bridge.status().error);
    check('brief', read('brief.md').includes('Kiểm cầu nối tiếng Việt') && read('brief.md').includes('T-1'));
    check('question', read('hoi/L-1.md').includes('Văn bản tổng hợp an toàn'));
    check('secret-filter', ['brief.md', 'hoi/L-1.md'].every((rel) => {
      const text = read(rel);
      return text.includes('Văn bản tổng hợp an toàn') &&
        [secret, runPass, 'khong-duoc-xuat', 'privateExample', 'smoke_people', 'node_modules'].every((s) => !text.includes(s));
    }));
    const answer = 'Câu trả lời tổng hợp tiếng Việt';
    const plan = '# Kế hoạch tổng hợp\nKiểm bàn giao cho CTO';
    const feedback = '# Phản hồi tổng hợp\nĐề nghị CTO kiểm nội dung tổng hợp';
    write('tra-loi/L-1.md', answer);
    write('ke-hoach/ke-hoach-thu.md', plan);
    write('hoi/phan-hoi-smoke-123.md', feedback);
    bridge.scan();
    check('first-scan-stable', answers.length === 0 && tickets.length === 0);
    bridge.scan();
    check('answer-once', answers.length === 1 && answers[0].id === 'L-1' && answers[0].text === answer);
    const ctoTicket = (text) => tickets.filter((t) => t.projectId === projectId && t.assignee === 'smoke-cto' && t.body?.includes(text));
    check('plan-to-cto', ctoTicket(plan).length === 1);
    if (!check('feedback-to-cto', ctoTicket(feedback).length === 1)) report.missingFeatures.push('hoi/phan-hoi-<slug>.md → CTO');
    check('archives', archived('tra-loi/da-xu-ly/L-1.md', answer) && archived('ke-hoach/da-giao/ke-hoach-thu.md', plan));
    check('feedback-archive', archived('hoi/da-giao/phan-hoi-smoke-123.md', feedback));
    const initialTickets = tickets.length;
    bridge.scan();
    bridge.scan();
    check('no-duplicate', answers.length === 1 && tickets.length === initialTickets);
    // Contract bridge của POST /hq/api/drive/review; không gọi HTTP/HQ đang chạy.
    if (check('review-v2-available', typeof bridge.review === 'function')) {
      const diff = ['diff --git a/smoke-example.txt b/smoke-example.txt', '--- a/smoke-example.txt',
        '+++ b/smoke-example.txt', '@@ -1 +1 @@', '-before', '+after', ''].join('\n');
      const rejected = async (request) => {
        try { const result = await bridge.review(request); return result?.ok === false; }
        catch { return true; }
      };
      check('review-secret-rejected', await rejected({ ticketId: 'T-1', diff: diff.replace('+after', '+' + secret) }));
      check('review-unified-diff-required', await rejected({ ticketId: 'T-1', diff: '+after\n' }));
      check('review-ticket-required', await rejected({ ticketId: 'T-999999', diff }));
      const result = await bridge.review({ ticketId: 'T-1', diff });
      const valid = result?.ok === true && /^R-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(result.id);
      if (!check('review-result', valid)) throw new Error('Contract review không hợp lệ');
      report.reviewId = result.id;
      const requestFile = 'duyet/' + result.id + '.md';
      const requestText = read(requestFile);
      check('review-markdown', requestText.includes('T-1') && requestText.includes(diff.trim()));
      const reviewAnswer = '# Nhận xét tổng hợp\nCTO kiểm lại thay đổi của vòng tổng hợp này';
      const responseFile = 'hoi/' + result.id + '.md';
      write(responseFile, reviewAnswer);
      bridge.scan();
      check('review-first-scan-stable', tickets.length === initialTickets);
      bridge.scan();
      const imported = ctoTicket(reviewAnswer);
      check('review-to-cto', tickets.length === initialTickets + 1 && imported.length === 1 &&
        /\bT-1\b/.test(imported[0].body + ' ' + imported[0].title));
      check('review-archive', archived('hoi/da-giao/' + result.id + '.md', reviewAnswer));
      check('bridge-no-error', !bridge.status().error);
      // Cùng mã với nội dung mới cũng chỉ được tạo một vé.
      if (!fs.existsSync(path.join(projectDir, responseFile))) {
        write(responseFile, reviewAnswer + '\nBản ghi lại đã thay nội dung');
        bridge.scan(); bridge.scan();
      }
      check('review-once-per-id', tickets.length === initialTickets + 1);
      check('review-immutable', read(requestFile) === requestText);
    } else {
      report.missingFeatures.push('bridge.review({ticketId,diff}) → {ok:true,id:R-<uuid>}');
      check('bridge-no-error', !bridge.status().error);
    }
  } catch (error) {
    // Không in nội dung người dùng hoặc giá trị từ bridge vào báo cáo lỗi.
    report.error = { code: /^[A-Z_]+$/.test(error?.code || '') ? error.code : 'CHECK_FAILED',
      message: 'Không hoàn tất kiểm Drive; xem các bước kiểm và đường dẫn bằng chứng đã tạo.' };
  } finally {
    if (store) {
      try {
        store.db.settings.driveBridge.enabled = false;
        store.save();
        store.flush();
      } catch {
        report.error ||= { code: 'STORE_FLUSH_FAILED', message: 'Không lưu được store tổng hợp.' };
      }
    }
    if (projectDir) {
      try {
        report.files = manifest(projectDir);
        check('markdown-only', report.files.length > 0 && report.files.every((file) => file.path.endsWith('.md')));
        report.sha256 = report.files.find((file) => file.path === 'brief.md')?.sha256;
        check('no-secret-in-markdown', !store || report.files.every((file) => {
          const content = fs.readFileSync(path.join(projectDir, file.path), 'utf8');
          return [store.db.settings.gemini.apiKey, store.db.runs[0].pass].every((secret) => !content.includes(secret));
        }));
      } catch {
        report.error ||= { code: 'MANIFEST_FAILED', message: 'Không đọc được bằng chứng project tổng hợp.' };
      }
    }
  }
  report.ok = !report.error && report.checks.length > 0 && report.checks.every((item) => item.ok);
  return report;
}

export async function main(args = process.argv.slice(2)) {
  try {
    const target = parseArgs(args);
    if (target === null) {
      console.log('Dùng: node scripts/check-drive.mjs --path "<đường dẫn tuyệt đối tới Hypexus-Bridge đã có>"\nChỉ kiểm mirror cục bộ; giữ project Markdown và store tổng hợp để đối chiếu.');
      return 0;
    }
    const report = await checkDrive(target);
    console.log(JSON.stringify(report, null, 2));
    return report.ok ? 0 : 1;
  } catch {
    console.log(JSON.stringify({ ok: false, error: 'Cần --path tuyệt đối tới Hypexus-Bridge đã có; dùng --help để xem hướng dẫn.' }));
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
