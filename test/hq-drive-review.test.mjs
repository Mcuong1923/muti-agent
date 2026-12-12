import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createHq } from '../server/hq/api.mjs';
import { createDriveBridge } from '../server/hq/drive.mjs';
import { createStore } from '../server/hq/store.mjs';
import { isolateHqFixtures, linkDirectory } from './hq-fixture.mjs';

isolateHqFixtures();

const diff = ['diff --git a/example.txt b/example.txt', '--- a/example.txt', '+++ b/example.txt',
  '@@ -1,2 +1,3 @@', '-before', '+after', ' ```', '+   ', ''].join('\n');
const runPass = 'drive-fixture-run-pass';
const apiKey = 'drive-fixture-gemini-key';

function fixture(t) {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hq-drive-review-')));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  return { tmp, root: path.join(tmp, 'Drive của tôi'.normalize('NFD'), 'Hypexus-Bridge') };
}

function configure(db, root) {
  fs.mkdirSync(path.dirname(root));
  Object.assign(db.settings, { driveBridge: { enabled: true, path: root, projectIds: ['a', 'b'] },
    ctoAgentId: 'cto', gemini: { apiKey } });
  if (!db.agents.some((a) => a.id === 'cto')) db.agents.push({ id: 'cto', name: 'CTO thử nghiệm', role: 'cto', kind: 'codex' });
  db.projects.push(...['a', 'b', 'c'].map((id) => ({ id, name: `Dự án ${id}`, repoPath: path.join(path.dirname(path.dirname(root)), 'repo-' + id) })));
  for (const [i, projectId] of ['a', 'c'].entries()) {
    db.tickets.push({ id: `T-${++db.seq.ticket}`, projectId, title: `Vé gốc ${i}`, status: 'done' });
  }
  db.runs.push({ id: 'R-1', pass: runPass });
}

function scanTwice(bridge) { bridge.scan(); bridge.scan(); }

test('API nhận đúng POST, lọc diff và xuất Markdown nguyên văn trong dự án đã cấp quyền', async (t) => {
  const { tmp, root } = fixture(t);
  const hq = createHq({ dataDir: path.join(tmp, 'store'), port: 0, isLoopback: () => true });
  const { db } = hq.store;
  try {
    configure(db, root);
    hq.store.save();
    const request = (payload, { method = 'POST', headers = { 'x-hq': '1' }, query = '' } = {}) => new Promise((resolve) => {
      const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(payload))]), { method, headers });
      const res = { writeHead(code) { this.code = code; return this; }, end(body) { resolve([this.code, JSON.parse(body)]); } };
      hq.handle(req, res, new URL('/hq/api/drive/review' + query, 'http://localhost'));
    });
    const payload = { ticketId: 'T-1', diff };
    assert.equal((await request(payload, { headers: {} }))[0], 403);
    assert.equal((await request(payload, { method: 'GET' }))[0], 404);
    assert.equal((await request(payload, { method: 'PUT' }))[0], 400);
    assert.equal((await request(payload, { query: '?projectId=b' }))[0], 400);
    for (const invalid of [null, {}, { ...payload, path: tmp }, { ...payload, ticketId: 1 },
      { ...payload, ticketId: 'T-2' }, { ...payload, ticketId: 'T-999' }, { ...payload, diff: '+văn bản' },
      { ...payload, diff: diff.replaceAll('example.txt', 'data/example.txt') },
      ...[apiKey, runPass, 'Mã PIN: 123456'].map((value) => ({ ...payload, diff: diff.replace('+after', '+' + value) }))]) {
      const [status, error] = await request(invalid);
      assert.equal(status, 400);
      assert.equal(error.ok, false);
      assert.doesNotMatch(error.error, new RegExp([apiKey, runPass, '123456'].join('|')));
    }
    const outbox = path.join(root, 'a', 'duyet');
    assert.deepEqual(fs.readdirSync(outbox), []);
    assert.deepEqual(fs.readdirSync(path.join(root, 'b', 'duyet')), []);
    assert.equal(fs.existsSync(path.join(root, 'c')), false);
    const [status, message] = await request(payload);
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(message), ['ok', 'id']);
    assert.equal(message.ok, true);
    assert.match(message.id, /^R-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
    const outgoing = path.join(outbox, message.id + '.md');
    const published = fs.readFileSync(outgoing, 'utf8');
    assert.match(published, /T-1/);
    assert.ok(published.includes('````diff\n' + diff + '````\n'));
    const second = (await request({ ...payload, diff: diff.replace('after', 'again') }))[1];
    assert.notEqual(second.id, message.id);
    assert.equal(fs.readFileSync(outgoing, 'utf8'), published);

    const inbox = path.join(root, 'a', 'hoi');
    const file = message.id + '.md';
    fs.writeFileSync(path.join(inbox, file), '# Kiểm tra lại\n```sh\necho Chỉ là nội dung Markdown\n```');
    fs.writeFileSync(path.join(inbox, 'phan-hoi-kich-thuoc-2.md'), '# Điều chỉnh\nPhản hồi cho CTO.');
    fs.writeFileSync(path.join(inbox, 'phan-hoi-KHONG_HOP_LE.md'), '# Bỏ qua');
    const otherInbox = path.join(root, 'b', 'hoi');
    fs.writeFileSync(path.join(otherInbox, file), '# Mã của dự án a');
    fs.writeFileSync(path.join(otherInbox, 'R-00000000-0000-4000-8000-000000000000.md'), '# Mã không có yêu cầu');
    hq.engine.drive.scan();
    assert.equal(db.tickets.length, 2);
    hq.engine.drive.scan();
    const imported = db.tickets.slice(2);
    assert.equal(imported.length, 2);
    assert.ok(imported.every((row) => row.assignee === 'cto' && row.projectId === 'a' && row.status === 'blocked'));
    const review = imported.find((row) => row.title.includes('T-1'));
    assert.match(review.body, /Ticket gốc T-1/);
    assert.match(review.body, /echo Chỉ là nội dung Markdown/);
    assert.equal(db.settings.autoRun, true);
    assert.equal(db.runs.length, 1);
    assert.ok(fs.existsSync(path.join(otherInbox, file)));
    assert.ok(fs.existsSync(path.join(inbox, 'phan-hoi-KHONG_HOP_LE.md')));
    assert.deepEqual(fs.readdirSync(path.join(inbox, 'da-giao')).sort(), [file, 'phan-hoi-kich-thuoc-2.md'].sort());
    assert.equal(fs.readFileSync(outgoing, 'utf8'), published);
  } finally {
    await hq.engine.shutdown();
    db.settings.driveBridge = null;
    hq.store.save();
    hq.store.flush();
  }
});

test('biên nhận theo mã review sống qua lỗi archive, tải lại DB và sửa phản hồi', (t) => {
  const { tmp, root } = fixture(t);
  const store = createStore(path.join(tmp, 'store'));
  configure(store.db, root);
  const start = (s) => createDriveBridge({ store: s, desk: {}, createTicket(args) {
    const ticket = { ...args, id: `T-${s.next('ticket')}`, status: 'todo' };
    s.db.tickets.push(ticket);
    s.save();
    return ticket;
  } });
  const stop = (s) => { s.db.settings.driveBridge = null; s.save(); s.flush(); };
  const bridge = start(store);
  let fresh;
  try {
    const failedFlush = t.mock.method(store, 'flush', () => { throw new Error('Lỗi ghi DB giả lập'); });
    assert.throws(() => bridge.review({ ticketId: 'T-1', diff }), /Lỗi ghi DB giả lập/);
    assert.deepEqual(Object.keys(store.db.driveReviews), []);
    assert.deepEqual(fs.readdirSync(path.join(root, 'a', 'duyet')), []);
    failedFlush.mock.restore();
    const { id } = bridge.review({ ticketId: 'T-1', diff });
    const inbox = path.join(root, 'a', 'hoi');
    const file = path.join(inbox, id + '.md');
    const archive = path.join(inbox, 'da-giao');
    const other = path.join(tmp, 'ngoai');
    fs.mkdirSync(other);
    linkDirectory(other, archive);
    fs.writeFileSync(file, 'Nhận xét lần đầu');
    scanTwice(bridge);
    assert.equal(store.db.tickets.length, 3);
    assert.match(bridge.status().error, /Đường dẫn Drive không an toàn/);
    assert.deepEqual(fs.readdirSync(other), []);
    assert.ok(fs.existsSync(file));
    fresh = createStore(path.join(tmp, 'store'));
    const restarted = start(fresh);
    if (process.platform === 'win32') fs.rmdirSync(archive);
    else fs.unlinkSync(archive);
    fs.writeFileSync(file, 'Nhận xét đã đổi trong lúc chờ archive');
    scanTwice(restarted);
    assert.equal(fresh.db.tickets.length, 3);
    assert.equal(fresh.db.tickets.at(-1).status, 'blocked');
    assert.equal(fs.readFileSync(path.join(archive, id + '.md'), 'utf8'), 'Nhận xét đã đổi trong lúc chờ archive');
    fs.writeFileSync(file, 'Nhận xét được gửi lại');
    scanTwice(restarted);
    assert.equal(fresh.db.tickets.length, 3);
    assert.equal(restarted.status().pendingFiles, 0);
    assert.equal(fs.readdirSync(archive).length, 2);
    assert.equal(fs.readFileSync(path.join(archive, id + '.md'), 'utf8'), 'Nhận xét đã đổi trong lúc chờ archive');
  } finally {
    stop(fresh || store);
    if (fresh) { store.db.settings.driveBridge = null; store.save(); store.flush(); }
  }
});
