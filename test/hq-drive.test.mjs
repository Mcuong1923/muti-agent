import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createDriveBridge } from '../server/hq/drive.mjs';
import { createStore } from '../server/hq/store.mjs';
import { createHq } from '../server/hq/api.mjs';
import { isolateHqFixtures, linkDirectory, writeAgent } from './hq-fixture.mjs';

isolateHqFixtures();

function linkOutsideFile(target, link) {
  if (process.platform !== 'win32') {
    fs.symlinkSync(target, link);
    return;
  }
  try {
    fs.symlinkSync(path.resolve(target), link, 'file');
  } catch (err) {
    if (err?.code !== 'EPERM') throw err;
    fs.linkSync(target, link);
  }
}

function unlinkDirectoryLink(link) {
  if (process.platform === 'win32') fs.rmdirSync(link);
  else fs.unlinkSync(link);
}

function temp() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hq-drive-')));
}

function fixture(t) {
  const tmp = temp();
  const store = createStore(path.join(tmp, 'store'));
  const root = path.join(tmp, 'drive');
  const { db } = store;
  const secret = 'cle-configuree-pour-test';
  Object.assign(db.settings, { gemini: { apiKey: secret }, driveBridge: { enabled: true, path: root } });
  db.projects.push({ id: 'a', name: 'Projet A', objective: 'Mục tiêu ' + secret, requirements: 'Thủ công' }, { id: 'b', name: 'Projet B' });
  db.agents.push({ id: 'cto', role: 'cto' });
  db.tickets.push({ id: 'T-1', projectId: 'a', title: 'Cập nhật', status: 'todo', plan: { text: 'Kế hoạch A' } });
  db.messages.push({ projectId: 'a', subject: 'Báo cáo A', body: 'Đã chạy test' });
  db.lookups.push({ id: 'L-1', projectId: 'a', type: 'research', status: 'pending',
    question: ['Hỏi tài liệu', secret, 'OPENAI_API_KEY=hidden', '```js', 'sensitiveCode()', '```', 'node_modules/example'].join('\n') },
  { id: 'L-2', projectId: 'a', type: 'image', status: 'pending' });
  const answers = [], tickets = [], opened = [];
  const options = { store, desk: { answer: (args) => {
    answers.push(args);
    db.lookups.find((q) => q.id === args.id).status = 'done';
  } }, createTicket: (args) => tickets.push(args), launch: (...args) => opened.push(args) };
  const bridge = createDriveBridge(options);
  const enable = (enabled) => { db.settings.driveBridge.enabled = enabled; store.save(); };
  t.after(() => { enable(false); store.flush(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });
  return { tmp, root, store, db, secret, options, bridge, enable, answers, tickets, opened };
}

test('xuất đúng dự án, lọc câu hỏi và brief, giữ cập nhật cuối sau 10 giây, tắt dừng I/O', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1000 });
  const { root, store, db, bridge, secret, enable, opened } = fixture(t);
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const first = read('a/brief.md');
  for (const term of ['Mục tiêu', 'Thủ công', 'Kế hoạch A', 'T-1', 'Báo cáo A', 'Đã chạy test']) assert.ok(first.includes(term));
  assert.ok(!first.includes(secret));
  const question = read('a/hoi/L-1.md');
  assert.match(question, /Hỏi tài liệu/);
  assert.match(question, /tra-loi\/L-1.md/);
  for (const term of [secret, 'hidden', 'sensitiveCode', 'node_modules']) assert.ok(!question.includes(term));
  assert.doesNotMatch(read('b/brief.md'), /Kế hoạch A|T-1|Báo cáo A/);
  assert.deepEqual(fs.readdirSync(path.join(root, 'b/hoi')), []);
  db.messages[0].body = 'Bản hai'; store.save();
  t.mock.timers.tick(9000);
  db.messages[0].body = 'Bản cuối'; store.save();
  assert.equal(read('a/brief.md'), first);
  t.mock.timers.tick(1000);
  assert.match(read('a/brief.md'), /Bản cuối/);
  const plan = path.join(root, 'a/ke-hoach/test.md');
  fs.writeFileSync(plan, 'Kế hoạch đồng bộ');
  t.mock.timers.tick(20000);
  assert.equal(bridge.status().pendingFiles, 1);
  assert.ok(fs.existsSync(plan));
  t.mock.timers.tick(30000);
  assert.equal(bridge.status().pendingFiles, 0);
  assert.ok(fs.existsSync(path.join(root, 'a/ke-hoach/da-giao/test.md')));
  await bridge.open();
  assert.deepEqual(opened[0][1], [root]);
  store.save(); enable(false);
  fs.renameSync(root, root + '-cu');
  t.mock.timers.tick(60000);
  bridge.scan();
  await assert.rejects(bridge.open(), /đang tắt/);
  assert.equal(fs.existsSync(root), false);
  enable(true);
  assert.match(read('a/brief.md'), /Bản cuối/);
});

test('M-83: loại PIN và SQL khỏi cả brief và câu hỏi, giữ văn bản thường', (t) => {
  const { root, db, enable } = fixture(t);
  enable(false);
  const content = [
    'Tìm tài liệu về tuổi thọ pin điện thoại',
    'Mã PIN: QA_ONLY_123',
    'pin=123456',
    'SELECT department FROM departments',
    'Ví dụ: select email from employees',
    'UPDATE records SET active = 1',
  ].join('\n');
  db.projects[0].objective = content;
  db.lookups[0].question = content;
  enable(true);
  for (const file of ['a/brief.md', 'a/hoi/L-1.md']) {
    const output = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(output, /tuổi thọ pin điện thoại/);
    assert.doesNotMatch(output, /QA_ONLY_123|123456|department|employees|records/i);
  }
});

test('hai lượt ổn định sau khi ghi dở, trả lời đúng research pending và giao kế hoạch cho CTO', (t) => {
  const { root, bridge, answers, tickets } = fixture(t);
  const write = (rel, text) => fs.writeFileSync(path.join(root, rel), text);
  write('a/tra-loi/L-1.md', 'Đang');
  write('b/tra-loi/L-1.md', 'Sai dự án');
  write('a/tra-loi/L-2.md', 'Sai loại');
  write('a/ke-hoach/rong.md', '');
  write('b/ke-hoach/plan.md', '# Bước một\nNội dung');
  bridge.scan();
  assert.equal(bridge.status().pendingFiles, 5);
  assert.equal(tickets.length, 0);
  write('a/tra-loi/L-1.md', 'Đã hoàn tất');
  bridge.scan();
  assert.equal(answers.length, 0);
  assert.deepEqual(tickets, [{ projectId: 'b', createdBy: 'commander', assignee: 'cto', title: 'Bước một', body: '# Bước một\nNội dung' }]);
  bridge.scan();
  assert.deepEqual(answers, [{ id: 'L-1', text: 'Đã hoàn tất' }]);
  assert.ok(fs.existsSync(path.join(root, 'a/tra-loi/da-xu-ly/L-1.md')));
  assert.ok(fs.existsSync(path.join(root, 'b/ke-hoach/da-giao/plan.md')));
  assert.equal(bridge.status().pendingFiles, 3);
  assert.ok(bridge.status().error);
  write('a/tra-loi/L-1.md', 'Đáp án khác');
  bridge.scan(); bridge.scan();
  assert.equal(answers.length, 1);
  assert.equal(bridge.status().pendingFiles, 4);
});

test('biên nhận bền qua lỗi lưu trữ và khởi tạo lại, chặn liên kết ngoài Drive', (t) => {
  const { tmp, root, bridge, store, tickets, options } = fixture(t);
  const dir = path.join(root, 'a/ke-hoach');
  const outside = path.join(tmp, 'ngoai');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(dir, 'plan.md'), 'Kế hoạch');
  fs.writeFileSync(path.join(outside, 'secret.md'), 'Ngoài dự án');
  linkOutsideFile(path.join(outside, 'secret.md'), path.join(dir, 'link.md'));
  linkDirectory(outside, path.join(dir, 'da-giao'));
  bridge.scan(); bridge.scan();
  assert.equal(tickets.length, 1);
  assert.equal(bridge.status().pendingFiles, 2);
  assert.deepEqual(fs.readdirSync(outside), ['secret.md']);
  const fresh = createStore(path.join(tmp, 'store'));
  const restarted = createDriveBridge({ ...options, store: fresh });
  unlinkDirectoryLink(path.join(dir, 'da-giao'));
  restarted.scan(); restarted.scan();
  assert.equal(tickets.length, 1);
  assert.ok(fs.existsSync(path.join(dir, 'da-giao/plan.md')));
  fresh.db.settings.driveBridge.enabled = false; fresh.save(); fresh.flush();
  store.db.projects.push({ id: '../ngoai' }, { id: 'link' });
  linkDirectory(outside, path.join(root, 'link'));
  bridge.scan();
  assert.deepEqual(fs.readdirSync(outside), ['secret.md']);
});

test('API cấu hình, trạng thái mặc định và từ chối đường dẫn client khi mở', async () => {
  const tmp = temp();
  const hq = createHq({ dataDir: tmp, port: 0, isLoopback: () => true });
  const disabled = writeAgent(tmp, 'disabled', 'process.exitCode = 1;');
  hq.store.db.settings.bins = { codex: disabled, agy: disabled, claude: disabled };
  const api = (route, payload) => new Promise((resolve) => {
    const req = Readable.from(payload ? [Buffer.from(JSON.stringify(payload))] : []);
    Object.assign(req, { method: payload ? 'POST' : 'GET', headers: { 'x-hq': '1' } });
    const res = { writeHead(code) { this.code = code; return this; }, end(text) { resolve([this.code, JSON.parse(text)]); } };
    hq.handle(req, res, new URL('/hq/api/' + route, 'http://localhost'));
  });
  try {
    assert.deepEqual((await api('drive/status'))[1], { ok: true, enabled: false, path: '', lastSyncAt: null, pendingFiles: 0, error: '' });
    assert.deepEqual((await api('state'))[1].settings.driveBridge, { enabled: false, path: '' });
    assert.equal((await api('drive/open', {}))[0], 400);
    for (const driveBridge of [null, {}, { enabled: true, path: 'relative' }, { enabled: 1, path: tmp }]) {
      assert.equal((await api('settings', { driveBridge }))[0], 400);
    }
    const driveBridge = { enabled: true, path: path.join(tmp, 'drive') };
    assert.deepEqual((await api('settings', { driveBridge }))[1].settings.driveBridge, driveBridge);
    assert.deepEqual((await api('state'))[1].settings.driveBridge, driveBridge);
    assert.equal((await api('drive/open', { path: tmp }))[0], 400);
    assert.equal((await api('drive/status'))[1].enabled, true);
    const { db } = hq.store;
    db.settings.autoRun = false;
    db.projects.push({ id: 'du-an', repoPath: tmp, teamId: db.teams[0].id });
    const cto = db.settings.ctoAgentId;
    const ticket = hq.engine.createTicket({ projectId: 'du-an', title: 'Chờ tra cứu', assignee: cto });
    ticket.status = 'blocked';
    db.lookups.push({ id: 'L-10', type: 'research', status: 'pending', by: cto, ticketId: ticket.id, projectId: 'du-an' });
    hq.engine.drive.scan();
    const dir = path.join(driveBridge.path, 'du-an');
    fs.writeFileSync(path.join(dir, 'tra-loi', 'L-10.md'), 'Trả lời thủ công');
    fs.writeFileSync(path.join(dir, 'ke-hoach', 'moi.md'), 'Kế hoạch nhập');
    hq.engine.drive.scan(); hq.engine.drive.scan();
    assert.equal(db.lookups[0].answer, 'Trả lời thủ công');
    assert.equal(ticket.status, 'todo');
    assert.ok(db.messages.some((m) => m.to === cto && m.ticketId === ticket.id));
    const imported = db.tickets.find((row) => row.title === 'Kế hoạch nhập');
    assert.equal(imported.assignee, cto);
    assert.equal(imported.createdBy, 'commander');
  } finally {
    await api('settings', { autoRun: false, driveBridge: { enabled: false, path: '' } });
    hq.store.flush();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
