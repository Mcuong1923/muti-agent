import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { createHq } from '../server/hq/api.mjs';
import { projectRoster } from '../server/hq/organization.mjs';
import { isolateHqFixtures } from './hq-fixture.mjs';

isolateHqFixtures();

test('API commander cập nhật phụ thuộc và scope chỉ trước lượt chạy', async t => {
  const dir = fs.mkdtempSync(path.resolve('commander-api-'));
  const hq = createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  t.after(() => hq.engine.shutdown());
  hq.store.db.settings.autoRun = false;
  const project = { id: 'p', name: 'Fixture', repoPath: dir, workMode: 'direct', teamId: hq.store.db.teams[0].id };
  hq.store.db.projects.push(project);
  const assignee = projectRoster(hq.store.db, project)[0].id;
  const create = (title, parentId = null) => hq.engine.createTicket({ projectId: project.id, title, assignee, parentId });
  const target = create('Đích'), first = create('Một'), second = create('Hai');
  async function action(data, ticket = target) {
    const req = Object.assign(new PassThrough(), { method: 'POST', headers: { 'x-hq': '1', 'content-type': 'application/json' } });
    const res = { writeHead(code) { this.code = code; return this; } };
    const response = new Promise(resolve => { res.end = resolve; });
    assert.equal(hq.handle(req, res, new URL('/hq/api/tickets/action', 'http://localhost')), true);
    req.end(JSON.stringify({ id: ticket.id, ...data }));
    const body = JSON.parse(await response);
    return { code: res.code, body };
  }
  let result = await action({ op: 'depends', dependsOn: [first.id, second.id, first.id] });
  assert.equal(result.code, 200);
  assert.deepEqual(result.body.ticket.dependsOn, [first.id, second.id]);
  assert.match(target.notes.at(-1).text, /Đổi phụ thuộc/);
  result = await action({ op: 'scope', scope: ['server/**/*.mjs', 'test/*.mjs'] });
  assert.equal(result.code, 200);
  assert.deepEqual(result.body.ticket.scope, ['server/**/*.mjs', 'test/*.mjs']);
  assert.match(target.notes.at(-1).text, /Đổi scope/);
  const unchanged = JSON.stringify({ dependsOn: target.dependsOn, scope: target.scope, notes: target.notes });
  first.dependsOn = [second.id]; second.dependsOn = [target.id];
  for (const data of [
    { op: 'depends', dependsOn: [target.id] }, { op: 'depends', dependsOn: [first.id] },
    { op: 'depends', dependsOn: ['T-không-tồn-tại'] }, { op: 'depends', dependsOn: 'T-1' },
    { op: 'scope', scope: ['../ngoài'] }, { op: 'scope' },
  ]) assert.equal((await action(data)).code, 400);
  assert.equal(JSON.stringify({ dependsOn: target.dependsOn, scope: target.scope, notes: target.notes }), unchanged);
  hq.store.db.projects.push({ ...project, id: 'other' });
  const other = hq.engine.createTicket({ projectId: 'other', title: 'Khác dự án', assignee });
  assert.equal((await action({ op: 'depends', dependsOn: [other.id] })).code, 400);
  const parent = create('Cha'), child = create('Con', parent.id);
  await assert.rejects(hq.engine.commanderAction(child.id, 'depends', { dependsOn: [parent.id] }), /cấp trên/);
  const cancelled = create('Vé đã hủy');
  cancelled.status = 'cancelled';
  const replacement = hq.engine.createTicket({ projectId: project.id, title: 'Vé thay thế', assignee, replaces: cancelled.id });
  const beforeReplacement = JSON.stringify({ dependsOn: replacement.dependsOn, notes: replacement.notes });
  assert.equal((await action({ op: 'depends', dependsOn: [cancelled.id] }, replacement)).code, 400);
  assert.equal(JSON.stringify({ dependsOn: replacement.dependsOn, notes: replacement.notes }), beforeReplacement);
  const ancestor = create('Cha gián tiếp'), descendant = create('Con gián tiếp', ancestor.id), intermediary = create('Trung gian');
  intermediary.dependsOn = [ancestor.id];
  const beforeDescendant = JSON.stringify({ dependsOn: descendant.dependsOn, notes: descendant.notes });
  assert.equal((await action({ op: 'depends', dependsOn: [intermediary.id] }, descendant)).code, 400);
  assert.equal(JSON.stringify({ dependsOn: descendant.dependsOn, notes: descendant.notes }), beforeDescendant);
  target.lock = 'running';
  for (const data of [{ op: 'depends', dependsOn: [] }, { op: 'scope', scope: [] }]) assert.equal((await action(data)).code, 400);
  target.lock = null;
  hq.store.db.runs.push({ ticketId: target.id, status: 'done' });
  for (const data of [{ op: 'depends', dependsOn: [] }, { op: 'scope', scope: [] }]) assert.equal((await action(data)).code, 400);
  hq.store.db.runs = [];
  target.notes.push({ text: 'Bắt đầu làm (R-123)' });
  for (const data of [{ op: 'depends', dependsOn: [] }, { op: 'scope', scope: [] }]) assert.equal((await action(data)).code, 400);
});
