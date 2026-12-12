import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCommand } from '../server/hq/adapters.mjs';
import { recommendations } from '../server/hq/catalog.mjs';
import { resolveEffort } from '../server/hq/roles.mjs';

const opts = { prompt: 'Thử argv', cwd: '.', sessionId: 'fixture' };

test('Danh mục công bố mức theo vai trò và chỉ gợi ý model agy đang có', () => {
  const rec = recommendations({ agy: [{ id: 'gemini-4-hydrogen-medium' }] });
  for (const [role, effort] of Object.entries({
    cto: 'medium', lead: 'medium', pm: 'low', tester: 'low', reviewer: 'medium', dev: 'high', backend: 'high',
  })) {
    assert.equal(rec[role].effort, effort, role);
    assert.equal(resolveEffort({ role, effort: '' }), effort, role);
  }
  assert.deepEqual(rec.tester.agy, ['gemini-4-hydrogen-medium']);
  assert.equal(resolveEffort({ role: 'librarian' }), '');
});

test('Argv dùng đúng cú pháp theo CLI và giữ mức được chọn cho agent', () => {
  for (const kind of ['codex', 'claude', 'agy']) {
    for (const [role, custom, expected] of [['tester', '', 'low'], ['dev', '', 'high'], ['dev', 'medium', 'medium']]) {
      const effort = resolveEffort({ role, effort: custom });
      const { args } = buildCommand({ kind, role, effort }, opts);
      if (kind === 'codex') {
        const i = args.indexOf('model_reasoning_effort="' + expected + '"');
        assert.equal(args[i - 1], '-c');
        assert.ok(!args.includes('--effort'));
      } else {
        assert.ok(args.includes('--effort'));
        assert.equal(args[args.indexOf('--effort') + 1], expected);
      }
    }
  }
});

test('Antigravity giữ model có hậu tố mức suy luận khi vị trí chọn mức khác', () => {
  for (const suffix of ['none', 'low', 'medium', 'high', 'xhigh', 'max']) {
    const model = 'fixture-' + suffix;
    const { args } = buildCommand({ kind: 'agy', role: 'dev', model, effort: 'medium' }, opts);
    assert.ok(args.includes('--model'));
    assert.equal(args[args.indexOf('--model') + 1], model);
    assert.ok(!args.includes('--effort'));
  }
});
