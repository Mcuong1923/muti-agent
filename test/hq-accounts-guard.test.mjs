import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { commitAll } from '../server/hq/git.mjs';

const tree = 'a'.repeat(40), blobId = 'b'.repeat(40), oldId = 'c'.repeat(40);
const dir = path.resolve('worktree-guard-fixture');
const secret = ['example', 'value', 'for', 'fixture'].join('-');
const records = (...fields) => Buffer.from(fields.map(field => field + '\0').join(''));
const raw = (file, { mode = '100644', oid = blobId, status = 'M' } = {}) => [
  `:100644 ${mode} ${oldId} ${oid} ${status}`, file,
];

function fixture({
  status = records(' M src/main.mjs'), diff = records(...raw('src/main.mjs')),
  blob = Buffer.from('export const main = true;'), override,
} = {}) {
  const calls = [];
  let snapshot;
  const runGit = async (cwd, args, options) => {
    assert.equal(cwd, dir);
    const command = args.includes('commit') ? 'commit' : args[0];
    calls.push(command);
    if (['status', 'diff', 'cat-file'].includes(command)) assert.equal(options?.encoding, 'buffer');
    if (['status', 'diff'].includes(command)) {
      assert.ok(args.includes('-z'));
      assert.ok(args.includes('--no-renames'));
    }
    if (command === 'read-tree') {
      assert.deepEqual(args, ['read-tree', tree]);
      snapshot = options?.env?.GIT_INDEX_FILE;
      assert.ok(path.isAbsolute(snapshot));
      assert.ok(fs.statSync(path.dirname(snapshot)).isDirectory());
    }
    if (['diff', 'cat-file', 'commit'].includes(command)) assert.equal(options?.env?.GIT_INDEX_FILE, snapshot);
    if (command === 'cat-file') assert.deepEqual(args, ['cat-file', 'blob', blobId]);
    const outputs = { status, add: '', 'write-tree': tree, 'read-tree': '', diff, 'cat-file': blob, commit: '' };
    assert.ok(Object.hasOwn(outputs, command));
    return override?.(command, args, options) ?? { code: 0, out: outputs[command], err: '' };
  };
  return { calls, runGit, snapshot: () => snapshot };
}

function blockedWithoutLeaking(error) {
  assert.doesNotMatch(String(error), new RegExp(secret));
  assert.equal(error.cause, undefined);
  return true;
}

test('commitAll worktree sạch trả false với vé cũ và scope toàn dự án', async () => {
  for (const scope of [undefined, []]) {
    const { runGit, calls } = fixture({ status: records() });
    assert.equal(await commitAll(dir, 'fixture sạch', { scope, runGit }), false);
    assert.deepEqual(calls, ['status']);
  }
});

test('commitAll quét blob snapshot rồi commit đúng index đã quét', async () => {
  const { calls, runGit, snapshot } = fixture();
  assert.equal(await commitAll(dir, 'fixture hợp lệ', { scope: ['src/**/main.?js'], runGit }), true);
  assert.deepEqual(calls, ['status', 'add', 'write-tree', 'read-tree', 'diff', 'cat-file', 'commit']);
  assert.equal(fs.existsSync(path.dirname(snapshot())), false);
});

test('commitAll giữ scope cũ và kiểm cả tệp ẩn trong glob', async () => {
  for (const scope of [undefined, [], ['src/'], ['src/**/.f*'], ['**']]) {
    const file = 'src/sub/.fixture';
    const { runGit, calls } = fixture({ status: records('?? ' + file), diff: records(...raw(file)) });
    assert.equal(await commitAll(dir, 'fixture ẩn', { scope, runGit }), true);
    assert.equal(calls.at(-1), 'commit');
  }
});

test('commitAll chặn đường dẫn nhạy cảm và tạm trước cả khi stage', async () => {
  for (const file of [
    'Data/hq/accounts/profile/state', 'nested/.ENV.local', 'tests/e2e/scenario-tmp/file.txt',
    'nested/office-data/state', 'nested/token', 'nested/VAPID.JSON',
    '.codex/auth.json', '.claude/.credentials.json', '.claude.json',
    '.gemini/antigravity-cli/antigravity-oauth-token', '.gemini/oauth_creds.json', 'copy/credentials.json',
  ]) {
    const { runGit, calls } = fixture({ status: records('?? ' + file) });
    await assert.rejects(commitAll(dir, 'fixture đường dẫn', { scope: ['**'], runGit }), /đường dẫn dữ liệu riêng/);
    assert.deepEqual(calls, ['status']);
  }
});

test('commitAll từ chối file ngoài scope và từ chối scope sai định dạng', async () => {
  for (const [scope, reason] of [
    [['src/main.mjsx'], /ngoài scope/], [['src/main.mjs/child'], /ngoài scope/],
    [['src2'], /ngoài scope/], [['../src'], /Scope.*không hợp lệ/], [null, /Scope.*không hợp lệ/],
  ]) {
    const { runGit, calls } = fixture();
    await assert.rejects(commitAll(dir, 'fixture scope', { scope, runGit }), reason);
    assert.deepEqual(calls, ['status']);
  }
});

test('commitAll kiểm lại đường dẫn trong index kể cả thay đổi phát sinh sau status', async () => {
  for (const [file, message] of [
    ['notes.txt', /ngoài scope/], ['src/nested/.env', /đường dẫn dữ liệu riêng/],
    [`${secret}.mjs`, /ngoài scope/],
  ]) {
    const { runGit, calls } = fixture({ diff: records(...raw('src/main.mjs'), ...raw(file)) });
    await assert.rejects(commitAll(dir, 'fixture thay đổi index', { scope: ['src'], runGit }), error => {
      assert.match(error.message, message);
      return blockedWithoutLeaking(error);
    });
    assert.deepEqual(calls, ['status', 'add', 'write-tree', 'read-tree', 'diff']);
  }
});

test('commitAll xét cả hai đầu khi đổi tên, cho phép xóa tệp thường trong scope', async () => {
  const deletion = raw('outside/old.mjs', { mode: '000000', oid: '0'.repeat(40), status: 'D' });
  const diff = records(...deletion, ...raw('src/main.mjs'));
  const renamed = fixture({ diff });
  await assert.rejects(commitAll(dir, 'fixture đổi tên', { scope: ['src'], runGit: renamed.runGit }), /ngoài scope/);
  assert.equal(renamed.calls.includes('commit'), false);

  const removed = fixture({ status: records(' D outside/old.mjs'), diff: records(...deletion) });
  assert.equal(await commitAll(dir, 'fixture xóa', { scope: ['outside/'], runGit: removed.runGit }), true);
  assert.equal(removed.calls.includes('cat-file'), false);
});

test('commitAll chặn credential giả của ba CLI dù được lưu dưới tên khác', async () => {
  const samples = [
    ['Codex', Buffer.from(['sk', 'proj', secret].join('-'))],
    ['Claude', Buffer.from(['sk', 'ant', 'oat01', secret].join('-'))],
    ['Antigravity', Buffer.from(['ya29', secret].join('.'))],
    ['Google API', Buffer.from(['AIza', 'a'.repeat(35)].join(''))],
    ['OAuth JSON', Buffer.from(JSON.stringify({ [['refresh', 'token'].join('_')]: secret }))],
    ['OAuth JSON ngắn', Buffer.from(JSON.stringify({ [['access', 'Token'].join('')]: 'sample' }))],
    ['biến môi trường', Buffer.from(['OPENAI_API', 'KEY'].join('_') + '=' + secret)],
    ['blob nhị phân', Buffer.concat([Buffer.from([0, 255]), Buffer.from(['sk', 'proj', secret].join('-'))])],
    ['UTF-16', Buffer.from('\ufeff' + JSON.stringify({ [['id', 'token'].join('_')]: secret }), 'utf16le')],
  ];
  for (const [kind, blob] of samples) {
    const { runGit, calls, snapshot } = fixture({ blob });
    await assert.rejects(commitAll(dir, 'fixture ' + kind, { runGit }), error => {
      assert.match(error.message, /dấu hiệu thông tin đăng nhập/);
      assert.equal(String(error).includes(blob.toString('latin1')), false);
      return blockedWithoutLeaking(error);
    });
    assert.equal(calls.at(-1), 'cat-file');
    assert.equal(fs.existsSync(path.dirname(snapshot())), false);
  }
});

test('commitAll chặn credential trong tên tệp và thông điệp commit', async () => {
  const key = ['sk', 'proj', secret].join('-');
  for (const [mock, message] of [
    [fixture({ status: records(`?? src/${key}.mjs`) }), 'fixture tên tệp'],
    [fixture(), 'fixture thông điệp ' + key],
  ]) {
    await assert.rejects(commitAll(dir, message, { scope: ['**'], runGit: mock.runGit }), error => {
      assert.match(error.message, /dấu hiệu thông tin đăng nhập/);
      return blockedWithoutLeaking(error);
    });
    assert.deepEqual(mock.calls, ['status']);
  }
});

test('commitAll fail closed khi Git trả lỗi hoặc quá trình quét ném lỗi', async () => {
  for (const command of ['status', 'add', 'write-tree', 'read-tree', 'diff', 'cat-file']) {
    const { runGit, calls } = fixture({ override(step) {
      if (step === command) return { code: 1, out: '', err: secret };
    } });
    await assert.rejects(commitAll(dir, 'fixture lỗi Git', { runGit }), blockedWithoutLeaking);
    assert.equal(calls.at(-1), command);
  }
  const throwing = fixture({ override(step) { if (step === 'cat-file') throw new Error(secret); } });
  await assert.rejects(commitAll(dir, 'fixture lỗi đọc', { runGit: throwing.runGit }), blockedWithoutLeaking);
  assert.equal(throwing.calls.includes('commit'), false);
  const failedCommit = fixture({ override(step) { if (step === 'commit') throw new Error(secret); } });
  await assert.rejects(commitAll(dir, 'fixture commit lỗi', { runGit: failedCommit.runGit }), blockedWithoutLeaking);
  assert.equal(fs.existsSync(path.dirname(failedCommit.snapshot())), false);
});

test('commitAll fail closed với bản ghi bị cắt, tên lỗi mã hóa hoặc kiểu blob không thể quét', async () => {
  const cases = [
    { status: Buffer.from('?? no-nul') },
    { status: Buffer.from([63, 63, 32, 255, 0]) },
    { diff: records(raw('src/main.mjs')[0]) },
    { diff: records(...raw('src/main.mjs', { mode: '120000' })) },
    { diff: records(...raw('src/main.mjs', { mode: '160000' })) },
    { blob: 'không phải Buffer' },
  ];
  for (const options of cases) {
    const { runGit, calls } = fixture(options);
    await assert.rejects(commitAll(dir, 'fixture dữ liệu không hợp lệ', { runGit }), /Không thể xác minh/);
    assert.equal(calls.includes('commit'), false);
  }
});

test('commitAll dọn đúng mục tạm chưa theo dõi và giữ mục đã theo dõi', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-guard-test-'));
  try {
    const temporary = ['TemporaryDirectory.a1', 'office-a-123abc', 'office-git-abc123', 'office-hook-abc123', 'pins-123abc', 'accounts-engine-a1', '.tmp-fixture'];
    for (const name of [...temporary, 'pins-tracked', 'pins-123ab', 'data']) {
      fs.mkdirSync(path.join(root, name));
      fs.writeFileSync(path.join(root, name, 'file'), 'fixture');
    }
    let statusCalls = 0;
    const calls = [];
    const runGit = async (_cwd, args) => {
      const cmd = args.includes('commit') ? 'commit' : args[0];
      calls.push(cmd);
      let out = '';
      if (cmd === 'status') out = statusCalls++ === 0
        ? records(...temporary.map(name => `?? ${name}/file`), '?? pins-tracked/file', ' M src/main.mjs')
        : records(' M src/main.mjs');
      if (cmd === 'ls-files' || cmd === 'ls-tree') out = Buffer.alloc(0);
      if (cmd === 'write-tree') out = tree;
      if (cmd === 'diff') out = records(...raw('src/main.mjs'));
      if (cmd === 'cat-file') out = Buffer.from('safe');
      return { code: 0, out, err: '' };
    };
    assert.equal(await commitAll(root, 'fixture', { scope: ['src'], runGit }), true);
    for (const name of temporary) assert.equal(fs.existsSync(path.join(root, name)), false);
    for (const name of ['pins-tracked', 'pins-123ab', 'data']) assert.equal(fs.existsSync(path.join(root, name)), true);
    assert.equal(calls.at(-1), 'commit');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('commitAll giữ thư mục tạm có tệp đã theo dõi hoặc thông tin đăng nhập', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-guard-test-'));
  try {
    for (const [name, file] of [['pins-abc123', 'tracked'], ['.tmp-secret', 'auth.json'], ['.tmp-key', 'key.pem'], ['.tmp-token', 'token']]) {
      fs.mkdirSync(path.join(root, name));
      fs.writeFileSync(path.join(root, name, file), 'fixture');
      const runGit = async (_cwd, args) => {
        if (args[0] === 'status') return { code: 0, out: records(`?? ${name}/${file}`) };
        if (args[0] === 'ls-files') return { code: 0, out: args.at(-1) === 'pins-abc123' ? records('pins-abc123/tracked') : Buffer.alloc(0) };
        if (args[0] === 'ls-tree') return { code: 0, out: Buffer.alloc(0) };
        throw new Error('Không được stage');
      };
      const scope = name === 'pins-abc123' ? ['src'] : ['**'];
      await assert.rejects(commitAll(root, 'fixture', { scope, runGit }), /bị chặn/);
      assert.equal(fs.existsSync(path.join(root, name, file)), true);
    }
    assert.equal(fs.existsSync(path.join(root, 'pins-abc123', 'tracked')), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
