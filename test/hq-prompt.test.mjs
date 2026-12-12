import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPrompt } from '../server/hq/prompt.mjs';
import { ROLES, defaultPerms } from '../server/hq/roles.mjs';

// Fixture B3 cố định, không dùng dữ liệu hoặc đường dẫn máy đang chạy.
export function promptFixture(role) {
  const agents = Object.keys(ROLES).map(id => ({ id, role: id, name: ROLES[id].label, kind: 'codex', perms: defaultPerms(id) }));
  const project = { id: 'P-1', name: 'Văn phòng', teamId: 'team', workMode: 'direct', objective: 'Ổn định điều phối.' };
  const positions = agents.filter(a => a.role !== 'cto').map(a => ({ role: a.role, title: a.name, agentId: a.id }));
  const ticket = { id: 'T-2', projectId: project.id, title: 'Kiểm tra bàn giao', dependsOn: ['T-1'], assignee: role };
  const tickets = [{ id: 'T-1', projectId: project.id, status: 'done', merged: true, title: 'Chuẩn bị', result: 'Đã kiểm tra', assignee: 'dev' }, ticket];
  const db = { agents, teams: [{ id: 'team', name: 'Đội kỹ thuật', positions }], settings: {}, tickets };
  const store = { db, ticket: id => tickets.find(t => t.id === id), agent: id => agents.find(a => a.id === id) };
  return { store, project, ticket, agent: agents.find(a => a.id === role), mode: 'work', cwd: '/fixture/hq', hqBin: '/fixture/bin/hq', inbox: [], budget: 'Codex sẵn sàng' };
}

// Số gốc trước B5. B3 so từng vai trò với bảng này, dùng nguyên fixture phía trên.
const baseline = {
  cto: 5901, lead: 5905, pm: 5512, ba: 4233, designer: 4388, researcher: 4225,
  dev: 4384, frontend: 4386, backend: 4366, data: 4359, tester: 4214, reviewer: 4366,
  devops: 4389, sre: 4351, security: 4019, librarian: 3912,
};

test('B3 đo String.length của buildPrompt trên cùng fixture cho từng vai trò', t => {
  const sizes = Object.fromEntries(Object.keys(ROLES).map(role => [role, buildPrompt(promptFixture(role)).length]));
  assert.deepEqual(Object.keys(sizes).sort(), Object.keys(baseline).sort());
  for (const [role, after] of Object.entries(sizes)) {
    const before = baseline[role];
    assert.ok(after <= before * 0.7, `${role}: ${before} → ${after}`);
    t.diagnostic(`${role} | ${before} | ${after} | ${(100 * (1 - after / before)).toFixed(1)}%`);
  }
});

test('QA kế thừa manifest theo phụ thuộc cùng dự án và mở rộng khi cần', () => {
  const ctx = promptFixture('tester');
  const input = ctx.store.ticket('T-1');
  input.evidence = { files: ['src/view.js'], hooks: ['render'], impact: 'Trang chính', path: 'qa/report', sha256: 'a'.repeat(64) };
  const prompt = buildPrompt(ctx);
  for (const term of ['src/view.js', 'render', 'Trang chính', 'qa/report', input.evidence.sha256, 'delta', 'smoke', 'baseline cũ', 'vùng dùng chung']) assert.ok(prompt.includes(term));
  input.status = 'cancelled';
  assert.match(buildPrompt(ctx), /thiếu bằng chứng/);
  input.status = 'done';
  input.projectId = 'other';
  assert.doesNotMatch(buildPrompt(ctx), /qa\/report|Chuẩn bị/);
  ctx.ticket.evidence = { ...input.evidence, path: 'qa/review' };
  const review = buildPrompt({ ...ctx, mode: 'review' });
  assert.match(review, /qa\/review/);
  assert.match(review, /Đối chiếu tĩnh/);
  assert.doesNotMatch(review, /chạy một bộ smoke trước/);
});

test('B3 giữ nguyên chỉ đạo, phạm vi, an toàn, quyền và hướng dẫn riêng từng vai trò', () => {
  for (const role of Object.keys(ROLES)) {
    const ctx = promptFixture(role);
    ctx.project.requirements = 'Yêu cầu CEO\n' + 'ràng buộc '.repeat(100);
    ctx.agent.instructions = 'Chỉ dẫn riêng';
    ctx.ticket.body = 'Nghiệm thu\n' + 'đầu ra '.repeat(100);
    ctx.ticket.scope = ['src/view.js', 'test/view.js'];
    const text = buildPrompt(ctx);
    for (const required of [ctx.project.objective, ctx.project.requirements, ctx.agent.instructions, ctx.ticket.body,
      ctx.ticket.scope.join(', '), ctx.cwd, 'KHÔNG chạy git commit', 'Không tạo alias', 'Quyền của bạn', 'hq task show']) {
      assert.ok(text.includes(required), role);
    }
    assert.equal(text.includes(ctx.budget), Boolean(ROLES[role].commandPriority));
    assert.equal(text.includes('route – form – hook – tiêu chí'), role === 'ba');
    if (ROLES[role].readOnly) assert.match(text, /Không thực thi mã dự án, gửi dữ liệu ra ngoài, quét mạng/);
    else assert.match(text, /production phải có lệnh rõ ràng từ commander/);
  }
  const review = buildPrompt({ ...promptFixture('cto'), mode: 'review' });
  assert.doesNotMatch(review, /Ngân sách token/);
  assert.match(review, /tạo ticket không/);
  assert.match(review, /hq review reject/);
});

test('Prompt quy trình v2 hướng dẫn đúng Lead, Dev, QA và vé rủi ro cao', () => {
  const lead = buildPrompt(promptFixture('lead'));
  assert.match(lead, /--scope/);
  assert.match(lead, /--accept/);
  assert.match(lead, /không tạo vé thiếu accept/);
  assert.match(lead, /--skill ui\|server\|test\|docs\|ci/);
  assert.match(lead, /--risk high/);
  assert.match(lead, /cổng tự động duyệt vé con/);
  assert.match(lead, /hq ci status/);

  const devCtx = promptFixture('dev');
  devCtx.ticket.accept = ['node --test test/hq-cli.test.mjs', 'npx eslint bin/hq.mjs'];
  devCtx.ticket.risk = 'high';
  const dev = buildPrompt(devCtx);
  assert.match(dev, /Chạy đủ lệnh --accept/);
  assert.match(dev, /node --test test\/hq-cli\.test\.mjs/);
  assert.match(dev, /npx eslint bin\/hq\.mjs/);
  assert.match(dev, /Mức rủi ro: cao/);

  const qa = buildPrompt(promptFixture('tester'));
  assert.match(qa, /hq verify e2e --shard i\/n/);
  assert.match(qa, /25 phút/);
  assert.match(qa, /hq ci status/);

  const highRiskReviewCtx = promptFixture('reviewer');
  highRiskReviewCtx.ticket.risk = 'high';
  const highRiskReview = buildPrompt({ ...highRiskReviewCtx, mode: 'review' });
  assert.match(highRiskReview, /Vé rủi ro cao/);
});
