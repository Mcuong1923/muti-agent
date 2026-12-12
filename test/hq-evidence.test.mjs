import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { isolateHqFixtures, writeAgent } from './hq-fixture.mjs';

isolateHqFixtures();

test('done qua CLI lưu manifest đúng lượt và đúng dự án, giữ CLI cũ', { timeout: 120000 }, async () => {
  const { createHq } = await import('../server/hq/api.mjs');
  const server = http.createServer((req, res) => hq.handle(req, res, new URL(req.url, 'http://localhost')));
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const hq = createHq({ dataDir: path.resolve('data'), port: server.address().port, isLoopback: () => true });
  const { store, engine } = hq;
  const manifest = { files: ['src/a.js'], hooks: ['render'], impact: 'Trang chính', path: 'qa.txt', sha256: createHash('sha256').update('smoke OK').digest('hex') };
  const agentBin = writeAgent('.', 'agent', `
    await readPrompt();
    fs.writeFileSync('ready', '');
    await waitForFile('release');
    hq('done', 'Đã kiểm tra', '--evidence', ${JSON.stringify(JSON.stringify(manifest))});
  `);
  const waitFor = async (condition, message) => {
    const deadline = Date.now() + 60_000;
    while (!condition() && Date.now() < deadline) await delay(20);
    assert.ok(condition(), message);
  };
  try {
    const repoPath = path.resolve('fixture');
    fs.mkdirSync(repoPath);
    fs.writeFileSync(path.join(repoPath, manifest.path), 'smoke OK');
    store.db.projects.push({ id: 'project', name: 'Thử', repoPath, workMode: 'direct' });
    Object.assign(store.db.settings, { bins: { codex: agentBin }, autoRun: false });
    const ticket = engine.createTicket({ projectId: 'project', assignee: 'codex', title: 'Bàn giao' });
    store.db.settings.autoRun = true;
    engine.kick();
    await waitFor(() => fs.existsSync(path.join(repoPath, 'ready')), 'Agent giả chưa sẵn sàng');
    const live = engine.live.get(ticket.lock);
    const pass = live.run.pass;
    await assert.rejects(engine.agentOp('sai', 'done', { evidence: manifest }), /Phiên hq/);
    store.db.tickets.push({ id: 'T-other', projectId: 'other', evidence: manifest });
    await assert.rejects(engine.agentOp(pass, 'task-show', { id: 'T-other' }), /Không có ticket/);
    await engine.agentOp(pass, 'done', { text: 'CLI cũ' });
    for (const invalid of [{ path: '../data/db.json' }, { sha256: 'bad' }, { hooks: 'bad' }]) {
      await assert.rejects(engine.agentOp(pass, 'done', { evidence: { ...manifest, ...invalid } }), /Manifest/);
    }
    assert.equal(live.decision.summary, 'CLI cũ');
    fs.writeFileSync(path.join(repoPath, 'release'), '');
    await waitFor(() => ticket.merged && !ticket.lock, 'Ticket chưa hoàn tất');
    assert.equal(ticket.result, 'Đã kiểm tra');
    assert.deepEqual(ticket.evidence, { ...manifest, by: 'codex', runId: live.run.id });
    await assert.rejects(engine.agentOp(pass, 'done', { evidence: manifest }), /Phiên hq/);
  } finally {
    store.db.settings.autoRun = false;
    for (const id of engine.live.keys()) engine.stopRun(id);
    await waitFor(() => !engine.live.size, 'Agent giả chưa dừng');
    store.flush();
    await new Promise(resolve => server.close(resolve));
  }
});
