import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createHq } from '../server/hq/api.mjs';
import { createDesk, insideDir } from '../server/hq/desk.mjs';
import { CLAUDE_MODELS, RECOMMEND, parseCodexCatalog, recommendations } from '../server/hq/catalog.mjs';

function deskFixture(t, { apiKey = '', mode = 'auto', fetchImpl } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-desk-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const worktree = path.join(dir, 'wt');
  fs.mkdirSync(worktree);
  const db = {
    seq: {}, settings: { gemini: { apiKey, mode, textModel: 'text-model', imageModel: 'image-model' } }, lookups: [],
    tickets: [{ id: 'T-1', assignee: 'dev', status: 'doing', worktree, notes: [] }],
  };
  const store = {
    db, save() {}, next(kind) { db.seq[kind] = (db.seq[kind] || 0) + 1; return db.seq[kind]; },
    ticket: (id) => db.tickets.find((x) => x.id === id),
  };
  const sent = [];
  const desk = createDesk({
    store, dir, fetchImpl, kick() {},
    sendMessage: (m) => sent.push(m),
    note: (ticket, by, text) => ticket.notes.push({ by, text }),
  });
  const ctx = { agent: { id: 'dev' }, ticket: db.tickets[0], project: { id: 'app' } };
  return { db, desk, sent, worktree, dir, ctx };
}

const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });

test('Danh mục Codex bỏ model ẩn và xếp theo ưu tiên; gợi ý chỉ giữ model có trong danh mục', () => {
  const list = parseCodexCatalog({ models: [
    { slug: 'b', display_name: 'B', priority: 2 },
    { slug: 'hidden', display_name: 'H', visibility: 'hide', priority: 0 },
    { slug: 'a', display_name: 'A', priority: 1, description: 'Mạnh nhất' },
  ] });
  assert.deepEqual(list.map((m) => m.id), ['a', 'b']);
  const rec = recommendations({ claude: CLAUDE_MODELS, codex: [{ id: 'gpt-6.2-astra' }], agy: [] });
  assert.deepEqual(rec.cto.codex, ['gpt-6.2-astra']);
  assert.deepEqual(rec.dev.claude, ['claude-opus-5-5']);
  assert.deepEqual(rec.cto.agy, []);
  assert.ok(Object.values(RECOMMEND).every((r) => r.why));
});

test('Chưa có API key: yêu cầu vào hàng chờ, CEO trả lời thì agent nhận tin và ticket đang chờ được mở lại', async (t) => {
  const { desk, sent, ctx, db } = deskFixture(t);
  const out = await desk.ask({ type: 'research', question: 'React 20 có gì mới?', ...ctx });
  assert.match(out, /L-1/);
  assert.match(out, /Chưa có Gemini API key/);
  assert.equal(db.lookups[0].status, 'pending');
  ctx.ticket.status = 'blocked';
  desk.answer({ id: 'L-1', text: 'Có Server Components mới.' });
  assert.equal(db.lookups[0].status, 'done');
  assert.equal(db.lookups[0].via, 'manual');
  assert.equal(ctx.ticket.status, 'todo');
  assert.equal(sent[0].to, 'dev');
  assert.match(sent[0].body, /Server Components/);
  assert.throws(() => desk.answer({ id: 'L-1', text: 'lần hai' }), /đã được xử lý/);
});

test('Có API key: tra cứu qua Gemini kèm nguồn; hết quota thì chuyển tay', async (t) => {
  const calls = [];
  let quota = false;
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (quota) return reply(429, { error: { message: 'quota' } });
    return reply(200, { candidates: [{ content: { parts: [{ text: 'Trả lời ngắn' }] },
      groundingMetadata: { groundingChunks: [{ web: { uri: 'https://react.dev', title: 'React' } }] } }] });
  };
  const { desk, ctx, db } = deskFixture(t, { apiKey: 'key', fetchImpl });
  const out = await desk.ask({ type: 'research', question: 'Hỏi', ...ctx });
  assert.match(out, /Trả lời ngắn/);
  assert.match(out, /https:\/\/react\.dev/);
  assert.match(calls[0].url, /models\/text-model:generateContent/);
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'key');
  assert.deepEqual(JSON.parse(calls[0].init.body).tools, [{ google_search: {} }]);
  assert.equal(db.lookups[0].via, 'api');

  quota = true;
  const queued = await desk.ask({ type: 'research', question: 'Hỏi tiếp', ...ctx });
  assert.match(queued, /hết quota/);
  assert.equal(db.lookups[1].status, 'pending');
});

test('Ảnh tạo qua API được lưu trong worktree; đường dẫn thoát ra ngoài bị bỏ qua', async (t) => {
  const png = Buffer.from('fake-png').toString('base64');
  const fetchImpl = async () => reply(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] });
  const { desk, ctx, worktree, dir } = deskFixture(t, { apiKey: 'key', fetchImpl });
  await desk.ask({ type: 'image', question: 'Logo', out: 'assets/logo', ...ctx });
  assert.equal(fs.readFileSync(path.join(worktree, 'assets/logo.png'), 'utf8'), 'fake-png');
  await desk.ask({ type: 'image', question: 'Logo 2', out: '../thoat.png', ...ctx });
  assert.ok(fs.existsSync(path.join(dir, 'lookups/L-2.png')));
  assert.equal(insideDir(worktree, '../x'), '');
  assert.equal(insideDir(worktree, '/etc/x'), '');
});

test('API key không bao giờ được gửi ra trang web và chỉ phòng ban có bàn tra cứu mới dùng hq ask', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-desk-api-'));
  const hq = createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  hq.store.db.settings.autoRun = false;
  t.after(() => { hq.store.flush(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = (route, body) => new Promise((resolve) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.headers = { 'x-hq': '1' };
    req.method = body ? 'POST' : 'GET';
    hq.handle(req, { writeHead(code) { this.code = code; return this; }, end: (data) => resolve(JSON.parse(data)) }, new URL(route, 'http://localhost'));
  });
  const saved = await call('/hq/api/settings', { gemini: { apiKey: 'bi-mat-123', mode: 'auto' } });
  assert.equal(JSON.stringify(saved).includes('bi-mat-123'), false);
  const state = await call('/hq/api/state');
  assert.equal(JSON.stringify(state).includes('bi-mat-123'), false);
  assert.equal(state.desk.hasKey, true);
  assert.ok(state.teams.every((team) => team.positions.filter((p) => p.role === 'librarian').length === 1));
  assert.ok(state.models.claude.some((m) => m.id === 'claude-fable-5-2'));
  assert.ok(state.recommend.dev);

  const [team] = hq.store.db.teams;
  const desk = team.positions.find((p) => p.role === 'librarian');
  const again = await call('/hq/api/teams/positions', { teamId: team.id, role: 'librarian', title: 'Bàn 2', kind: 'claude' });
  assert.match(again.error, /một bàn/);
  const edited = await call('/hq/api/teams/positions', { ...desk, teamId: team.id, kind: 'claude', model: 'claude-opus-5-5', effort: 'max' });
  assert.equal(edited.ok, true);
  assert.equal(desk.agentId, '');
  assert.equal(desk.effort, '');
  assert.equal(hq.store.db.agents.some((a) => a.role === 'librarian'), false);
});
