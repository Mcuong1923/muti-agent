import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createHq } from '../server/hq/api.mjs';
import { isolateHqFixtures, writeAgent } from './hq-fixture.mjs';

isolateHqFixtures();

test('Một chỗ trống: việc ưu tiên 10 chạy trước việc thường đã xếp hàng', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('hq-priority-'));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const fake = writeAgent(dir, 'fake', `process.stdin.resume();
process.stdin.on('end', () => {
  fs.appendFileSync('order', \`\${process.env.HQ_TICKET}\\n\`);
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Đã xong' } }));
});
`);
  const { engine, store } = createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  Object.assign(store.db.settings, { autoRun: false, maxConcurrent: 1, bins: { codex: fake, agy: fake, claude: fake } });
  t.after(() => engine.shutdown());
  store.db.projects.push({ id: 'p', repoPath: repo, workMode: 'direct' });
  const add = (priority) => engine.createTicket({ projectId: 'p', assignee: 'codex', title: 'Kiểm tra thứ tự', priority });
  const normal = add(0), urgent = add(10);
  store.db.settings.autoRun = true;
  engine.kick();
  for (let i = 0; i < 400 && (normal.status !== 'done' || normal.lock); i++) await delay(25);
  assert.deepEqual(fs.readFileSync(path.join(repo, 'order'), 'utf8').trim().split('\n'), [urgent.id, normal.id]);
  assert.deepEqual([urgent.status, normal.status], ['done', 'done']);
  for (const run of store.db.runs) {
    assert.match(fs.readFileSync(path.join(engine.runsDir, `${run.id}.log`), 'utf8'), /### EXIT 0\n$/);
  }
});
