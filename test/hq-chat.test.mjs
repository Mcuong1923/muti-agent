import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { createHq } from '../server/hq/api.mjs';

import { isolateHqTests } from './fake-agent.mjs';

isolateHqTests();

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-chat-'));
  const hq = createHq({ dataDir: dir, port: 0, isLoopback: () => true });
  hq.store.db.settings.autoRun = false;
  t.after(() => { hq.store.flush(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = (route, body) => new Promise((resolve) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.headers = { 'x-hq': '1' };
    req.method = body ? 'POST' : 'GET';
    hq.handle(req, { writeHead(code) { this.code = code; return this; }, end(data) { resolve({ code: this.code, ...JSON.parse(data) }); } }, new URL(route, 'http://localhost'));
  });
  return { hq, dir, call };
}

async function withProjects(t, n = 1) {
  const ctx = setup(t);
  const [team] = ctx.hq.store.db.teams;
  const projects = [];
  for (let i = 0; i < n; i++) {
    const repo = path.join(ctx.dir, `repo-${i}`);
    fs.mkdirSync(repo);
    const r = await ctx.call('/hq/api/projects', { name: `Dự án ${i + 1}`, repoPath: repo, teamId: team.id });
    assert.equal(r.code, 200, r.error);
    projects.push(r.project);
  }
  return { ...ctx, team, projects };
}

test('Có nhóm Cty Hypexus và mỗi dự án một nhóm, kèm thành viên theo vị trí', async (t) => {
  const { call, projects, hq } = await withProjects(t);
  const { channels } = await call('/hq/api/chat/channels', { seen: {} });
  assert.deepEqual(channels.map((c) => c.id), ['company', `p:${projects[0].id}`]);
  const project = channels[1];
  assert.equal(project.members[0].id, 'commander');
  assert.ok(project.members.some((m) => m.title === 'Tech Lead'));
  assert.ok(channels[0].members.some((m) => m.title === 'CTO toàn công ty'));
  assert.equal(channels[0].name, 'Cty Hypexus');
  assert.equal(channels[0].members.length, hq.store.db.agents.length + 1, 'nhóm tổng có mọi agent đã tạo và CEO');
});

test('Hỏi tiến độ: Hypexus báo cáo ngay từ dữ liệu, không tạo ticket', async (t) => {
  const { call, hq, projects } = await withProjects(t);
  const before = hq.store.db.tickets.length;
  const r = await call('/hq/api/chat/send', { channel: `p:${projects[0].id}`, text: 'Báo cáo tiến độ đi' });
  assert.equal(r.code, 200, r.error);
  assert.equal(hq.store.db.tickets.length, before);
  assert.match(r.report.body, /Báo cáo tiến độ/);
  assert.match(r.report.body, /Dự án 1/);
  const { items } = await call(`/hq/api/chat/feed?channel=p:${projects[0].id}`);
  assert.deepEqual(items.map((x) => x.kind), ['msg', 'auto']);
  assert.equal(items[1].from, 'hypexus');
});

test('Giao việc trong nhóm dự án: ticket cho CTO; việc con và kết quả hiện trong nhóm; toàn công ty chỉ thấy việc CEO giao', async (t) => {
  const { call, hq, projects } = await withProjects(t);
  const channel = `p:${projects[0].id}`;
  const r = await call('/hq/api/chat/send', { channel, text: 'Làm trang đăng nhập\nCó quên mật khẩu' });
  assert.equal(r.code, 200, r.error);
  const ticket = hq.store.ticket(r.ticket.id);
  assert.equal(ticket.assignee, hq.store.db.settings.ctoAgentId);
  assert.equal(ticket.title, 'Làm trang đăng nhập');

  // CTO giao cho Lead, Lead xong và báo cáo
  const child = hq.engine.createTicket({ projectId: projects[0].id, title: 'Thiết kế API', assignee: 'sol-lead', createdBy: ticket.assignee, parentId: ticket.id });
  child.notes.push({ at: Date.now() + 1, by: 'sol-lead', text: 'Xong lượt: API đã xong', kind: 'done' });
  ticket.notes.push({ at: Date.now() + 2, by: ticket.assignee, text: 'Xong lượt: Đăng nhập hoàn tất', kind: 'done' });

  const project = (await call(`/hq/api/chat/feed?channel=${channel}`)).items;
  const kinds = project.map((x) => `${x.kind}:${x.ticketId || ''}`);
  assert.ok(project.some((x) => x.kind === 'msg' && x.task && x.from === 'commander'), 'CEO giao việc là một bong bóng');
  assert.equal(kinds.filter((k) => k === `task:${ticket.id}`).length, 0, 'không lặp dòng "tạo ticket" của việc CEO giao');
  assert.ok(kinds.includes(`task:${child.id}`));
  assert.ok(kinds.includes(`done:${child.id}`));
  assert.ok(kinds.includes(`done:${ticket.id}`));

  const company = (await call('/hq/api/chat/feed?channel=company')).items;
  assert.ok(company.some((x) => x.kind === 'done' && x.ticketId === ticket.id && x.project === 'Dự án 1'));
  assert.equal(company.some((x) => x.ticketId === child.id), false);

  const { channels } = await call('/hq/api/chat/channels', { seen: { [channel]: 0 } });
  assert.ok(channels.find((c) => c.id === channel).unread >= 2);
});

test('Nhắn @agent gửi thẳng cho agent; toàn công ty có nhiều dự án thì phải chọn dự án để giao việc', async (t) => {
  const { call, hq, projects } = await withProjects(t, 2);
  const r = await call('/hq/api/chat/send', { channel: `p:${projects[0].id}`, text: 'Opus ơi API xong chưa?', to: 'opus-dev' });
  assert.equal(r.code, 200, r.error);
  assert.equal(r.message.to, 'opus-dev');
  assert.equal(r.message.act, 'query');
  assert.ok(hq.store.db.tickets.some((x) => x.kind === 'msg' && x.assignee === 'opus-dev'), 'agent được đánh thức để trả lời');
  assert.match((await call('/hq/api/chat/send', { channel: 'company', text: 'Làm landing page' })).error, /Chọn dự án/);
  const ok = await call('/hq/api/chat/send', { channel: 'company', text: 'Làm landing page', projectId: projects[1].id });
  assert.equal(ok.code, 200, ok.error);
  assert.equal(ok.ticket.projectId, projects[1].id);
  assert.match((await call('/hq/api/chat/send', { channel: `p:${projects[0].id}`, text: 'hi', to: 'khong-co' })).error, /không thuộc dự án/);
});

test('Lượt CTO chia việc không bị ghi là "hoàn thành"; nhận việc và báo cáo @tag đúng người giao', async (t) => {
  const { call, hq, projects } = await withProjects(t);
  const channel = `p:${projects[0].id}`;
  const { ticket } = await call('/hq/api/chat/send', { channel, text: 'Làm trang giới thiệu' });
  const root = hq.store.ticket(ticket.id), now = Date.now();
  const child = hq.engine.createTicket({ projectId: projects[0].id, title: 'Chia việc giao diện', assignee: 'sol-lead', createdBy: root.assignee, parentId: root.id });
  root.notes.push({ at: now + 1, by: root.assignee, text: 'Xong lượt: Đã giao T cho Sol', kind: 'done' }, { at: now + 2, by: 'hệ thống', text: 'Chờ 1 ticket con: x' });
  root.status = 'waiting';
  child.notes.push({ at: now + 3, by: 'sol-lead', text: 'Bắt đầu làm (R-9)' }, { at: now + 4, by: 'sol-lead', text: 'Xong lượt: xong', kind: 'done' });
  const { items } = await call(`/hq/api/chat/feed?channel=${channel}`);
  const handoff = items.find((x) => x.kind === 'done' && x.ticketId === root.id);
  assert.equal(handoff.stage, 'handoff');
  assert.equal(handoff.to, 'commander');
  const start = items.find((x) => x.kind === 'start' && x.ticketId === child.id);
  assert.equal(start.to, root.assignee, 'Sol nhận việc thì @CTO');
  assert.equal(start.first, true);
  const report = items.find((x) => x.kind === 'done' && x.ticketId === child.id);
  assert.equal(report.to, root.assignee, 'Sol báo cáo @CTO');
  const { channels } = await call('/hq/api/chat/channels', { seen: {} });
  assert.match(channels.find((c) => c.id === channel).last.text, /^Sol: báo cáo T-\d+/);
});

test('Trong nhóm dự án: giao việc phụ cho agent (gắn vào việc gốc), xem tiến độ của agent, thanh việc ghim', async (t) => {
  const { call, hq, projects } = await withProjects(t);
  const channel = `p:${projects[0].id}`;
  const { ticket: root } = await call('/hq/api/chat/send', { channel, text: 'Làm lại trang chủ', mode: 'task' });
  const sub = await call('/hq/api/chat/send', { channel, text: 'Thêm nút liên hệ ở chân trang', to: 'opus-dev', mode: 'task' });
  assert.equal(sub.code, 200, sub.error);
  assert.equal(sub.ticket.assignee, 'opus-dev');
  assert.equal(sub.ticket.parentId, root.id, 'việc phụ gắn vào việc gốc đang mở');
  assert.equal(sub.message.sub, true);

  const report = await call('/hq/api/chat/send', { channel, text: '', to: 'opus-dev', mode: 'progress' });
  assert.equal(report.code, 200, report.error);
  assert.match(report.report.body, /Tiến độ của Opus/);
  assert.match(report.report.body, /Thêm nút liên hệ/);
  assert.equal(hq.store.db.tickets.filter((x) => x.kind === 'msg').length, 0, 'xem tiến độ không đánh thức agent');

  const ask = await call('/hq/api/chat/send', { channel, text: 'Còn vướng gì không?', to: 'opus-dev', mode: 'message' });
  assert.equal(ask.message.act, 'query');

  const { channels } = await call('/hq/api/chat/channels', { seen: {} });
  const bar = channels.find((c) => c.id === channel).tasks;
  assert.equal(bar[0].id, root.id);
  assert.equal(bar[0].kids[0].id, sub.ticket.id);
  assert.equal(bar[0].total, 1);
  assert.match((await call('/hq/api/chat/send', { channel, text: 'x', mode: 'lung-tung' })).error, /Kiểu tin/);
});

test('Chat dự án hiển thị ghi chú quota và lần chuyển dự phòng', async (t) => {
  const { call, hq, projects } = await withProjects(t);
  const channel = 'p:' + projects[0].id;
  const { ticket } = await call('/hq/api/chat/send', { channel, text: 'Việc khẩn', urgent: true, mode: 'task' });
  const { ticket: child } = await call('/hq/api/chat/send', { channel, text: 'Việc con', to: 'opus-dev', mode: 'task' });
  assert.equal(child.priority, 10);
  hq.store.ticket(ticket.id).notes.push(...['quota', 'reroute'].map((kind) => ({ at: Date.now(), by: 'hệ thống', text: kind, kind })));
  const { items } = await call('/hq/api/chat/feed?channel=' + channel);
  assert.ok(items.some((x) => x.quota && x.kind === 'block'));
  assert.ok(items.some((x) => x.text === 'reroute' && x.ticketId === ticket.id));
});

test('Nhóm công ty chọn dự án duy nhất của người nhận hoặc yêu cầu chọn khi mơ hồ', async (t) => {
  const { call, hq, projects, team } = await withProjects(t, 2);
  const other = { ...team, id: 'other-team', positions: [] };
  hq.store.db.teams.push(other);
  hq.store.project(projects[1].id).teamId = other.id;
  const msg = await call('/hq/api/chat/send', { channel: 'company', mode: 'message', to: 'opus-dev', text: 'Xin báo cáo?' });
  assert.equal(msg.code, 200, msg.error);
  assert.equal(msg.message.to, 'opus-dev');
  assert.equal(msg.message.projectId, projects[0].id);
  const report = await call('/hq/api/chat/send', { channel: 'company', mode: 'progress', to: 'opus-dev', text: '' });
  assert.equal(report.code, 200, report.error);
  assert.match(report.report.body, /Tiến độ của Opus/);
  assert.equal(report.report.projectId, projects[0].id);
  assert.match((await call('/hq/api/chat/send', { channel: 'company', mode: 'message', text: 'CTO ơi?' })).error, /Chọn dự án/);
  const cto = await call('/hq/api/chat/send', { channel: 'company', mode: 'message', text: 'CTO ơi?', projectId: projects[1].id });
  assert.equal(cto.message.to, hq.store.db.settings.ctoAgentId);
  assert.match((await call('/hq/api/chat/send', { channel: 'company', mode: 'message', text: 'x', projectId: 'khong-co' })).error, /Không có dự án/);
});

test('Chào thuần lưu cả hai tin, còn yêu cầu có chữ chào hoặc tiến độ vẫn đến đúng nơi', async t => {
  const { call, hq, projects } = await withProjects(t);
  const projectId = projects[0].id, channel = 'p:' + projectId, to = 'opus-dev';
  for (const text of ['Hi!', 'Xin chào.']) {
    const { message, report } = await call('/hq/api/chat/send', { channel, text, to });
    assert.equal(message.body, text);
    assert.equal(message.read, false);
    assert.equal(report.from, 'hypexus');
  }
  const direct = await call('/hq/api/messages', { projectId, to, body: 'hello' });
  assert.ok(direct.message.replyId);
  assert.equal(hq.store.db.tickets.length, 0);
  await call('/hq/api/chat/send', { channel, text: 'Chào, còn đó không?', to });
  assert.equal(hq.store.db.tickets.at(-1).kind, 'msg');
  const work = await call('/hq/api/chat/send', { channel, text: 'Sửa bảng tiến độ', to, scope: ['board.js'] });
  assert.equal(work.ticket.kind, 'task');
  assert.deepEqual(work.ticket.scope, ['board.js']);
  const mixed = await call('/hq/api/chat/send', { channel, text: 'Báo cáo tiến độ và triển khai tìm kiếm' });
  assert.equal(mixed.ticket.body, 'Báo cáo tiến độ và triển khai tìm kiếm');
});
