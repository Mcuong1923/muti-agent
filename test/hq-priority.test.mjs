import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createHq } from '../server/hq/api.mjs';
import { isolateHqTests } from './fake-agent.mjs';

isolateHqTests();

test('Một chỗ trống: việc ưu tiên 10 chạy trước việc thường đã xếp hàng', async (t) => {
  const dir = fs.mkdtempSync(path.resolve('hq-priority-'));
  const repo = path.join(dir, 'repo'), fake = path.join(dir, 'fake.cjs');
  fs.mkdirSync(repo);
  fs.writeFileSync(fake, `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
if (process.argv[2] === 'models') process.exit(0);
const cwd = fs.realpathSync('.');
const root = process.env.FAKE_HQ_ROOT;
const rel = root && path.relative(fs.realpathSync(root), cwd);
if (!rel || rel.split(path.sep)[0] === '..' || path.isAbsolute(rel) || !/^T-\\d+$/.test(process.env.HQ_TICKET || '')) {
  process.exit(1);
}
process.stdin.resume();
process.stdin.on('end', () => {
  fs.appendFileSync('order', \`\${process.env.HQ_TICKET}\\n\`);
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Đã xong' } }));
});
`, { mode: 0o755 });
  const { engine, store } = createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  Object.assign(store.db.settings, { autoRun: false, maxConcurrent: 1, bins: { codex: fake, agy: fake, claude: fake } });
  t.after(() => { store.db.settings.autoRun = false; store.flush(); fs.rmSync(dir, { recursive: true, force: true }); });
  store.db.projects.push({ id: 'p', repoPath: repo, workMode: 'direct' });
  const add = (priority) => engine.createTicket({ projectId: 'p', assignee: 'codex', title: 'Kiểm tra thứ tự', priority });
  const normal = add(0), urgent = add(10);
  store.db.settings.autoRun = true;
  engine.kick();
  for (let i = 0; i < 200 && (normal.status !== 'done' || normal.lock); i++) await delay(25);
  assert.deepEqual(fs.readFileSync(path.join(repo, 'order'), 'utf8').trim().split('\n'), [urgent.id, normal.id]);
  assert.deepEqual([urgent.status, normal.status], ['done', 'done']);
});
