import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createHq } from '../server/hq/api.mjs';
import { isolateHqTests } from './fake-agent.mjs';

isolateHqTests();

test('Một chỗ trống: việc ưu tiên 10 chạy trước việc thường đã xếp hàng', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-priority-'));
  const repo = path.join(dir, 'repo'), fake = path.join(dir, 'fake');
  fs.mkdirSync(repo);
  fs.writeFileSync(fake, `#!/bin/sh
cat >/dev/null
echo "$HQ_TICKET" >> order
echo '{"type":"item.completed","item":{"type":"agent_message","text":"Đã xong"}}'
`, { mode: 0o700 });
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
