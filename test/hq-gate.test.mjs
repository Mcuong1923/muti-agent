import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pickPeer, runGate, validateTask } from '../server/hq/gate.mjs';

const base = { to: 'dev', scope: ['server/hq/**'], accept: ['node --version'] };
const node = process.execPath;

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  function write(file, text = '') {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text);
  }
  for (const file of ['test/hq-chat.test.mjs', 'test/hq.test.mjs', 'tests/unit/unrelated.test.mjs',
    'server/hq/chat.mjs', 'scripts/module-map.mjs']) write(file);
  const calls = [];
  const runner = async (argv, options) => {
    calls.push({ argv, options });
    return { code: 0, output: '' };
  };
  const gate = overrides => runGate({ ticket: base, files: ['server/hq/chat.mjs'], cwd, runner, ...overrides });
  return { cwd, write, calls, gate };
}

test('task-create chuẩn hóa accept lặp, cho phép giao trực tiếp hoặc theo skill', () => {
  assert.deepEqual(validateTask(base), { accept: base.accept, risk: 'low', skill: '' });
  for (const skill of ['ui', 'server', 'test', 'docs', 'ci']) {
    const accept = ['node --test "test/hq có dấu.test.mjs"', 'npm run lint', 'npm run build -- --webpack'];
    assert.deepEqual(validateTask({ scope: ['test'], skill, risk: 'high', accept }),
      { skill, risk: 'high', accept });
  }
  assert.deepEqual(validateTask({ ...base, accept: ' npm test ' }).accept, ['npm test']);
});

test('task-create yêu cầu scope, accept kể cả thay thế, skill khi thiếu người nhận', () => {
  for (const patch of [{ scope: [] }, { scope: ['../file'] }, { scope: ['/'] }, { scope: 'docs' },
    { accept: undefined, replaces: 'T-1' }, { accept: [] }, { accept: [true] }, { accept: [' '] },
    { to: '' }, { skill: 'lead' }, { risk: 'medium' }]) {
    assert.throws(() => validateTask({ ...base, ...patch }));
  }
});

test('từ chối shell, đối số thoát worktree và tùy chọn sửa file khi tạo vé', () => {
  for (const accept of ['node --version && npm test', 'npm test | more', 'node --test test/../x.test.mjs',
    'node --test "test/hq.test.mjs', 'node --version\\n', 'node -e 1', 'npm start',
    'npx eslint --fix', 'node --test C:\\test\\x.test.mjs', 'npm run build --other']) {
    assert.throws(() => validateTask({ ...base, accept }), /accept|ESLint|đường dẫn/);
  }
});

test('pass rủi ro thấp chạy accept, test liên quan, ESLint và module-map trong cùng worktree', async t => {
  const { cwd, gate, calls } = fixture(t);
  const result = await gate();
  assert.equal(result.ok, true, result.log);
  assert.equal(result.highRisk, false);
  assert.deepEqual(calls.map(c => c.argv), [
    [node, '--version'], [node, '--test', 'test/hq-chat.test.mjs'],
    [node, 'node_modules/eslint/bin/eslint.js', '--', 'server/hq/chat.mjs'],
    [node, 'scripts/module-map.mjs', '--check'],
  ]);
  for (const { options } of calls) {
    assert.equal(options.cwd, cwd);
    assert.ok(options.timeoutMs > 0 && options.timeoutMs <= 300_000);
    for (const key of ['HQ_RUN_PASS', 'HQ_URL', 'HQ_TICKET', 'NODE_OPTIONS', 'SSH_AUTH_SOCK']) {
      assert.equal(options.env[key], undefined);
    }
  }
});

test('fallback chạy toàn bộ test/hq*.test.mjs cả khi chỉ một file chưa ánh xạ', async t => {
  const { gate, calls } = fixture(t);
  const result = await gate({ files: ['server/hq/deleted.mjs', 'server/hq/chat.mjs'] });
  assert.equal(result.ok, true, result.log);
  assert.deepEqual(calls[1].argv, [node, '--test', 'test/hq-chat.test.mjs', 'test/hq.test.mjs']);
  assert.deepEqual(calls[2].argv.slice(3), ['server/hq/chat.mjs']);
});

test('glob accept mở rộng thành argv cả khi tên chứa khoảng trắng, không chạy lặp', async t => {
  const { write, gate, calls } = fixture(t);
  write('test/hq có dấu.test.mjs');
  const result = await gate({ ticket: { ...base, accept: ['node --test "test/hq có*.test.mjs"'] } });
  assert.equal(result.ok, true, result.log);
  assert.deepEqual(calls[0].argv, [node, '--test', 'test/hq có dấu.test.mjs']);
  calls.length = 0;
  await gate({ ticket: { ...base, accept: ['node --test test/hq-chat.test.mjs'] } });
  assert.equal(calls.filter(c => c.argv[1] === '--test').length, 1);
});

test('accept kiểm tra nội dung tệp trực tiếp và giới hạn đường dẫn, kích thước, regex', async t => {
  const { cwd, write, gate, calls } = fixture(t);
  write('docs/tài liệu.md', 'Mở đầu\n## Đề xuất\n');
  write('docs/rỗng.md');
  write('docs/lớn.md', 'x'.repeat(2 * 1024 * 1024 + 1));
  fs.symlinkSync(path.join(cwd, 'docs/tài liệu.md'), path.join(cwd, 'docs/link.md'));
  const run = accept => gate({ ticket: { ...base, accept } });
  for (const accept of ["test -s 'docs/tài liệu.md'", "grep -q '^## Đề xuất' 'docs/tài liệu.md'",
    "grep -q 'xuất$|khác' 'docs/tài liệu.md'"]) {
    validateTask({ ...base, accept });
    const result = await run(accept);
    assert.equal(result.ok, true, result.log);
  }
  assert.ok(calls.every(({ argv }) => argv[0] !== 'test' && argv[0] !== 'grep'));
  for (const accept of ["test -s 'docs/rỗng.md'", "grep -q 'không khớp' 'docs/tài liệu.md'",
    "test -s 'docs/lớn.md'", "grep -q x 'docs/lớn.md'", 'test -s docs/link.md',
    'grep -q x docs/link.md', 'test -s docs/missing.md']) {
    assert.equal((await run(accept)).ok, false, accept);
  }
  for (const accept of ['test -s ../secret', 'test -s /tmp/secret', 'grep -q x ../secret',
    'grep -q x /tmp/secret', "grep -q '[' docs/a", `grep -q '${'x'.repeat(201)}' docs/a`]) {
    assert.throws(() => validateTask({ ...base, accept }));
    assert.equal((await run(accept)).ok, false, accept);
  }
});

test('khi thiếu fs.globSync, glob ** và ? mở rộng đúng với test và ESLint', async t => {
  if (fs.globSync) {
    const nativeGlob = fs.globSync;
    fs.globSync = undefined;
    t.after(() => { fs.globSync = nativeGlob; });
  }
  const { write, gate, calls } = fixture(t);
  for (const file of ['test/a1.test.mjs', 'test/sub/deep/a2.test.mjs',
    'test/sub/a10.test.mjs', 'test/.hidden/a3.test.mjs']) write(file);
  const run = accept => gate({ ticket: { ...base, accept } });
  const result = await run('node --test test/**/a?.test.mjs');
  assert.equal(result.ok, true, result.log);
  assert.deepEqual(calls[0].argv.slice(2).sort(), ['test/a1.test.mjs', 'test/sub/deep/a2.test.mjs']);
  calls.length = 0;
  const lint = await run('npx eslint test/**/a[12]*.mjs');
  assert.equal(lint.ok, true, lint.log);
  assert.deepEqual(calls[0].argv.slice(3).sort(), [
    'test/a1.test.mjs', 'test/sub/a10.test.mjs', 'test/sub/deep/a2.test.mjs',
  ]);
  calls.length = 0;
  const missing = await run('node --test test/**/b?.test.mjs');
  assert.equal(missing.ok, false);
  assert.match(missing.log, /Không tìm thấy tệp/);
  assert.equal(calls.length, 0);
});

test('mọi bước lỗi đều dừng cổng, trả log cho tác giả', async t => {
  const { gate } = fixture(t);
  for (let fail = 1; fail <= 4; fail++) {
    let runs = 0;
    const result = await gate({ runner: async () => ++runs === fail
      ? { code: 7, output: 'chi tiết lỗi' } : { code: 0 } });
    assert.equal(runs, fail);
    assert.equal(result.ok, false);
    assert.match(result.log, /chi tiết lỗi/);
    assert.match(result.log, /exit 7/);
  }
  assert.equal((await gate({ runner: async () => { throw new Error('ENOENT'); } })).ok, false);
});

test('risk xét cả file xóa và cờ high, không dùng tên file từ evidence thay cho diff', async t => {
  const { gate } = fixture(t);
  const ticket = { ...base, scope: ['**'], evidence: { files: ['README.md'] } };
  for (const file of ['server/hq/engine.mjs', 'server/hq/git.mjs', 'server/hq/api.mjs',
    'server/hq/organization.mjs', '.github/workflows/ci.yml', 'src/auth/login.ts',
    'config/secrets.json', '.env.local', 'server/index.mjs', 'server/vault.mjs']) {
    const result = await gate({ ticket, files: [file] });
    assert.equal(result.ok, true, result.log);
    assert.equal(result.highRisk, true, file);
  }
  assert.equal((await gate({ ticket: { ...base, risk: 'high' } })).highRisk, true);
});

test('scope xử lý glob nhiều cấp, từ chối đường dẫn cha, file ngoài phạm vi và diff thiếu', async t => {
  const { gate, calls } = fixture(t);
  const ticket = { ...base, scope: ['src/**/a?.js', 'docs/'] };
  for (const file of ['src/ab.js', 'src/deep/a1.js', 'docs/sub/file']) {
    assert.equal((await gate({ ticket, files: [file] })).ok, true);
  }
  const unicode = { ...base, scope: ['src/K*', 'docs/?.md'] };
  assert.equal((await gate({ ticket: unicode, files: ['docs/İ.md'] })).ok, true);
  assert.equal((await gate({ ticket: unicode, files: ['src/K.txt'] })).ok, false);
  calls.length = 0;
  for (const files of [['src/deep/a10.js'], ['src'], ['doc/s'], ['docs2/file'], ['/docs/f'],
    ['docs/../f'], ['C:/docs/f'], ['docs\\..\\f'], null]) {
    assert.equal((await gate({ ticket, files })).ok, false);
  }
  assert.equal(calls.length, 0);
});

test('chặn liên kết trong scope glob và file được chỉ định trong accept trước khi chạy', async t => {
  const { cwd, calls, gate } = fixture(t);
  fs.symlinkSync(path.join(cwd, 'server/hq'), path.join(cwd, 'alias'),
    process.platform === 'win32' ? 'junction' : 'dir');
  fs.linkSync(path.join(cwd, 'test/hq.test.mjs'), path.join(cwd, 'test/alias.test.mjs'));
  const ticket = { ...base, scope: ['**'] };
  assert.match((await gate({ ticket, files: ['alias/chat.mjs'] })).log, /liên kết/);
  assert.match((await gate({ ticket: { ...ticket, accept: 'node --test test/alias.test.mjs' } })).log, /liên kết/);
  assert.equal(calls.length, 0);
});

test('peer khác tác giả và Lead, ưu tiên khác CLI rồi thứ tự ứng viên rảnh', () => {
  const author = { id: 'dev', role: 'dev', kind: 'codex' };
  const same = { ...author, id: 'dev2' };
  const other = { id: 'qa', role: 'tester', kind: 'agy' };
  const excluded = [author, { ...other, id: 'boss', role: 'cto' }, { ...other, id: 'lead', role: 'lead' }];
  assert.equal(pickPeer([...excluded, same, other], author), other);
  assert.equal(pickPeer([...excluded, same], author), same);
  assert.equal(pickPeer(excluded, author), null);
  assert.equal(pickPeer([], author), null);
});
