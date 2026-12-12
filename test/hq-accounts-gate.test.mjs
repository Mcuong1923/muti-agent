import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { format } from 'node:util';
import { randomBytes } from 'node:crypto';
import { after, before, mock, test } from 'node:test';
import { runGate } from '../server/hq/gate.mjs';
import { commitAll } from '../server/hq/git.mjs';

// Một hook bị quên tuyệt đối không được rơi về Git thật trong test T-121.
before(() => {
  mock.method(childProcess, 'execFile', () => { throw new Error('T-121 chỉ cho phép runner giả'); });
  syncBuiltinESMExports();
});
after(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
});

// Hợp đồng T-124, M-519. Không che lỗi import nếu module đã có nhưng hỏng.
const guardUrl = new URL('../server/hq/accounts-guard.mjs', import.meta.url);
const guardPresent = fs.existsSync(guardUrl);
const guard = guardPresent ? await import(guardUrl) : null;

test('guard cho qua mã nguồn T-184 với fixture chỉ sinh lúc chạy', () => {
  assert.equal(typeof guard?.guardCommitMessage, 'function');
  for (const file of ['server/redact.mjs', 'server/hq/ci.mjs', 'tests/unit/redact.test.mjs',
    'test/hq-ci.test.mjs', 'test/hq-accounts-gate.test.mjs']) {
    const source = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    let blocked = false;
    try { guard.guardCommitMessage(source); } catch { blocked = true; }
    assert.equal(blocked, false, `Fixture trong ${file} phải sạch`);
  }
});

const reasons = {
  credential: 'Commit tự động bị chặn vì phát hiện dấu hiệu thông tin đăng nhập.',
  path: 'Commit tự động bị chặn vì có đường dẫn dữ liệu riêng, tệp tạm hoặc tệp thông tin đăng nhập.',
  scope: 'Commit tự động bị chặn vì có tệp ngoài scope.',
  scan: 'Không thể xác minh an toàn các thay đổi trước commit tự động.',
};

// Chỉ sinh dữ liệu giả khi chạy; không đọc kho tài khoản hay CLI của người chạy.
const fake = label => ['T121', 'SYNTHETIC', label, 'x'.repeat(40)].join('-');
const profiles = [
  {
    kind: 'Codex',
    file: 'auth.json',
    payload: () => ({ tokens: {
      access_token: fake('codex-access'), refresh_token: fake('codex-refresh'), id_token: fake('codex-id'),
    } }),
  },
  {
    kind: 'Claude',
    file: '.credentials.json',
    payload: () => ({ claudeAiOauth: {
      accessToken: ['sk', 'ant', 'oat01', fake('claude-access')].join('-'),
      refreshToken: ['sk', 'ant', 'ort01', fake('claude-refresh')].join('-'),
    } }),
  },
  {
    kind: 'Antigravity',
    file: 'oauth_creds.json',
    payload: () => ({
      access_token: 'ya29.' + fake('agy-access'), refresh_token: '1//' + fake('agy-refresh'),
    }),
  },
];

function values(payload) {
  return Object.values(payload).flatMap(value => typeof value === 'object' ? values(value) : [value]);
}

// Assert bằng boolean để TAP không echo credential kể cả khi hồi quy thất bại.
function noCredential(output, payload) {
  assert.equal(values(payload).some(value => String(output).includes(value)), false,
    'Kết quả chứa giá trị credential tổng hợp');
}

function fixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-accounts-gate-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 10 }));
  const write = (file, text = '') => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text, { mode: 0o600 });
  };
  write('test/hq-fixture.test.mjs');
  write('scripts/module-map.mjs');
  const calls = [];
  const runner = async (argv, options) => {
    calls.push({ argv, options });
    return { code: 0, output: '' };
  };
  const gate = options => runGate({
    cwd, files: ['docs/change.md'], runner,
    ticket: { scope: ['docs/**'], accept: ['node --version'] },
    ...options,
  });
  return { cwd, write, calls, gate, runner };
}

test('kho data được khai báo bỏ qua trong cấu hình, không đọc dữ liệu thật', () => {
  const ignore = fs.readFileSync(new URL('../.gitignore', import.meta.url), 'utf8');
  assert.ok(ignore.split(/\r?\n/).includes('data/'));
  // Đây chỉ là kiểm tra cấu hình; không chứng minh git chặn file đã được theo dõi.
});

for (const profile of profiles) {
  test(`gate che credential giả dài ${profile.kind} trong output lỗi và dừng ngay`, async t => {
    const { gate, calls, runner } = fixture(t);
    const payload = profile.payload();
    const result = await gate({ runner: async (...args) => {
      await runner(...args);
      return { code: 7, output: JSON.stringify(payload) };
    } });
    noCredential(JSON.stringify(result), payload);
    assert.equal(result.ok, false);
    assert.equal(calls.length, 1);
    assert.ok(result.log.includes('exit 7'));
  });

  test(`gate che credential giả dài ${profile.kind} trong lỗi runner`, async t => {
    const { gate } = fixture(t);
    const payload = profile.payload();
    const result = await gate({ runner: async () => { throw new Error(JSON.stringify(payload)); } });
    noCredential(JSON.stringify(result), payload);
    assert.equal(result.ok, false);
  });

  test(`gate che credential giả dài ${profile.kind} cả khi lệnh trả exit 0`, async t => {
    const { gate } = fixture(t);
    const payload = profile.payload();
    const result = await gate({ runner: async () => ({ code: 0, output: JSON.stringify(payload) }) });
    noCredential(JSON.stringify(result), payload);
    assert.equal(result.ok, true);
    assert.ok(result.log.length <= 16_384);
  });
}

for (const key of ['access_token', 'refresh_token', 'id_token', 'oauth_token', 'client_secret',
  'accessToken', 'refreshToken', 'idToken', 'oauthToken', 'clientSecret',
  'access-token', 'refresh-token', 'id-token', 'oauth-token', 'client-secret', 'ACCESS_TOKEN']) {
  test(`gate che OAuth JSON ngắn ${key} trong output thành công, lỗi và exception`, async t => {
    const { gate } = fixture(t);
    const marker = randomBytes(2).toString('hex');
    const payload = { profile: { [key]: marker }, status: 'ready' };
    for (const mode of ['success', 'failure', 'throw']) {
      const result = await gate({ runner: async () => {
        if (mode === 'throw') throw new Error(JSON.stringify(payload));
        return { code: mode === 'success' ? 0 : 7, output: JSON.stringify(payload) };
      } });
      noCredential(JSON.stringify(result), { marker });
      assert.equal(result.ok, mode === 'success');
      assert.ok(result.log.includes('ready'), 'Giữ nội dung log sạch');
    }
  });
}

test('gate giữ nguyên đối chứng log JSON sạch có metadata OAuth', async t => {
  const { gate } = fixture(t);
  const output = JSON.stringify({ accessTokenExpiresAt: 123, status: 'ready', fields: ['access_token'] });
  const result = await gate({ runner: async () => ({ code: 0, output }) });
  assert.equal(result.ok, true);
  assert.ok(result.log.includes(output));
});

test('gate không truyền env tài khoản và khóa vào runner nghiệm thu', async t => {
  const { gate, calls } = fixture(t);
  const keys = ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'GEMINI_CLI_HOME', 'GOOGLE_APPLICATION_CREDENTIALS',
    'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'HQ_RUN_PASS'];
  const previous = new Map(keys.map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  for (const key of keys) process.env[key] = fake('env');
  const result = await gate();
  assert.equal(result.ok, true);
  assert.ok(calls.length > 0);
  for (const { options } of calls) {
    for (const key of keys) assert.equal(Object.hasOwn(options.env, key), false, key);
    assert.equal(Object.hasOwn(options.env, 'HOME'), false);
    assert.equal(Object.hasOwn(options.env, 'USERPROFILE'), false);
  }
});

function guardFixture(t) {
  assert.equal(typeof guard?.guardStagedCommit, 'function', 'Thiếu export guardStagedCommit theo M-519');
  return fixture(t);
}

function stagedFiles(files) {
  const calls = [], reads = [], protocolErrors = [];
  const entries = files.map((file, index) => ({ ...file, oid: (index + 1).toString(16).padStart(40, '0') }));
  const raw = entries.map(({ file, oid }) =>
    `:000000 100644 ${'0'.repeat(40)} ${oid} A\0${file}\0`).join('');
  const failProtocol = reason => {
    protocolErrors.push(reason);
    throw new Error('Runner giả sai giao thức');
  };
  const assertProtocol = () => assert.equal(protocolErrors.length, 0,
    'Runner giả sai giao thức; không được tính là guard từ chối');
  const assertRead = file => {
    const entry = entries.find(item => item.file === file);
    assert.ok(entry && reads.some(read => read.oid === entry.oid && read.text === entry.text),
      'Guard chưa đọc đúng blob cần kiểm');
  };
  const runGit = async (cwd, args, options = {}) => {
    calls.push({ cwd, args, options });
    if (options.encoding !== 'buffer') return failProtocol('binary-output');
    let out;
    if (args[0] === 'diff' && ['--cached', '--raw', '-z', '--no-renames'].every(arg => args.includes(arg))) out = raw;
    else if (args[0] === 'cat-file' && args[1] === 'blob') {
      const entry = entries.find(file => file.oid === args[2]);
      if (!entry || args.length !== 3) return failProtocol('blob-operand');
      out = entry.text;
      reads.push({ oid: entry.oid, text: out });
    } else return failProtocol('guard-command');
    return { code: 0, out: options.encoding === 'buffer' ? Buffer.from(out) : out, err: '' };
  };
  return { calls, reads, runGit, failProtocol, assertProtocol, assertRead };
}

function commitFixture(files) {
  const git = stagedFiles(files);
  const { runGit: scan, calls, failProtocol } = git;
  let snapshotIndex;
  const runGit = async (dir, args, options = {}) => {
    if (args[0] === 'diff' || args[0] === 'cat-file') {
      if (!snapshotIndex || options.env?.GIT_INDEX_FILE !== snapshotIndex) return failProtocol('scan-index');
      return scan(dir, args, options);
    }
    calls.push({ cwd: dir, args, options });
    let out = '';
    if (args[0] === 'status') {
      if (options.encoding !== 'buffer' || !args.includes('-z')) return failProtocol('status-output');
      out = files.map(({ file }) => `?? ${file}\0`).join('');
    } else if (args[0] === 'write-tree' && args.length === 1) out = 'a'.repeat(40);
    else if (args[0] === 'read-tree' && args.length === 2 && args[1] === 'a'.repeat(40)) {
      snapshotIndex = options.env?.GIT_INDEX_FILE;
      if (typeof snapshotIndex !== 'string' || !path.isAbsolute(snapshotIndex)) return failProtocol('snapshot-index');
    } else if (args.includes('commit')) {
      if (!snapshotIndex || options.env?.GIT_INDEX_FILE !== snapshotIndex) return failProtocol('commit-index');
    } else if (args.length !== 2 || args[0] !== 'add' || args[1] !== '-A') {
      return failProtocol('commit-command');
    }
    return { code: 0, out: options.encoding === 'buffer' ? Buffer.from(out) : out, err: '' };
  };
  return { ...git, runGit };
}

async function rejectedSafely(action, payload, { git, reason, files = [] }) {
  let caught;
  const output = [];
  // Không thay stdout/stderr: node:test dùng chúng để chuyển sự kiện test.
  const logs = ['log', 'info', 'warn', 'error', 'debug'].map(method =>
    mock.method(console, method, (...args) => { output.push(format(...args)); }));
  try { await action(); } catch (error) { caught = error; }
  finally { for (const log of logs) log.mock.restore(); }
  // Guard có thể bọc mọi lỗi runner thành thông báo cố định. Kiểm độc lập,
  // bên ngoài catch để lỗi fixture không thể trở thành bằng chứng chặn bí mật.
  git.assertProtocol();
  assert.ok(caught instanceof guard.CommitGuardError, 'Cần CommitGuardError do guard từ chối');
  noCredential(String(caught.stack), payload);
  noCredential(output.join(''), payload);
  assert.equal(caught.message === reason, true, 'Guard từ chối sai lý do đã được công bố');
  assert.equal(caught.cause === undefined, true, 'Lỗi guard không được giữ nguyên lỗi nhạy cảm');
  for (const file of files) git.assertRead(file);
}

test('helper không tính lỗi giao thức runner đã bị bọc thành guard từ chối', async t => {
  const { cwd } = guardFixture(t);
  const git = stagedFiles([{ file: 'docs/note.md', text: 'Ghi chú\n' }]);
  const action = async () => {
    try { await git.runGit(cwd, ['fixture-command-unknown'], { encoding: 'buffer' }); }
    catch { /* Giả lập guard bọc lỗi runner bằng thông báo an toàn. */ }
    throw new guard.CommitGuardError(reasons.credential);
  };
  await assert.rejects(() => rejectedSafely(action, {}, { git, reason: reasons.credential }),
    error => error instanceof assert.AssertionError && error.message.includes('sai giao thức'));
});

test('helper từ chối sai class, sai lý do, thiếu blob và console lộ credential', async t => {
  const { cwd } = guardFixture(t);
  for (const scenario of ['error-class', 'reason', 'unread-blob', 'console-credential']) {
    const git = stagedFiles([{ file: 'docs/note.md', text: 'Ghi chú\n' }]);
    const payload = { token: fake('helper-log') };
    const action = async () => {
      if (scenario !== 'unread-blob') {
        await git.runGit(cwd, ['cat-file', 'blob', '1'.padStart(40, '0')], { encoding: 'buffer' });
      }
      if (scenario === 'error-class') throw new Error(reasons.credential);
      if (scenario === 'console-credential') console.error(payload.token);
      throw new guard.CommitGuardError(scenario === 'reason' ? reasons.scan : reasons.credential);
    };
    const message = scenario === 'error-class' ? 'CommitGuardError' : scenario === 'reason' ? 'sai lý do'
      : scenario === 'console-credential' ? 'credential tổng hợp' : 'blob';
    await assert.rejects(() => rejectedSafely(action, payload, { git, reason: reasons.credential, files: ['docs/note.md'] }),
      error => error instanceof assert.AssertionError && error.message.includes(message));
  }
});

test('T-124 đọc blob staged sạch qua runner giả trước khi cho qua', async t => {
  const { cwd } = guardFixture(t);
  const git = stagedFiles([{ file: 'docs/note.md', text: 'Ghi chú triển khai thông thường.\n' }]);
  const { calls, runGit } = git;
  await guard.guardStagedCommit(cwd, { scope: ['docs/**'], runGit });
  git.assertProtocol();
  git.assertRead('docs/note.md');
  assert.ok(calls.some(({ args }) => args[0] === 'diff'));
  assert.ok(calls.some(({ args }) => args[0] === 'cat-file'));
  for (const call of calls) assert.equal(call.cwd, cwd);
});

test('T-124 cho phép commit sạch và quét blob trước commit qua runner giả', async t => {
  const { cwd } = guardFixture(t);
  const git = commitFixture([{ file: 'docs/note.md', text: 'Ghi chú triển khai.\n' }]);
  const { calls, runGit } = git;
  assert.equal(await commitAll(cwd, 'T-121: fixture sạch', { scope: ['docs/**'], runGit }), true);
  git.assertProtocol();
  git.assertRead('docs/note.md');
  const scanned = calls.findIndex(({ args }) => args[0] === 'cat-file');
  const committed = calls.findIndex(({ args }) => args.includes('commit'));
  assert.ok(scanned >= 0 && committed > scanned, 'Phải quét trước commit');
  assert.equal(calls.filter(({ args }) => args.includes('commit')).length, 1);
});

for (const profile of profiles) {
  test(`T-124 từ chối blob chứa credential ${profile.kind} sao chép ra docs`, async t => {
    const { cwd } = guardFixture(t);
    const payload = profile.payload();
    const git = stagedFiles([{ file: 'docs/profile-note.md', text: JSON.stringify(payload) }]);
    await rejectedSafely(() => guard.guardStagedCommit(cwd, { scope: ['docs/**'], runGit: git.runGit }), payload,
      { git, reason: reasons.credential, files: ['docs/profile-note.md'] });
  });

  test(`T-124 chặn commit chứa credential ${profile.kind} trước lệnh commit`, async t => {
    const { cwd } = guardFixture(t);
    const payload = profile.payload();
    const git = commitFixture([{ file: 'docs/profile-note.md', text: JSON.stringify(payload) }]);
    await rejectedSafely(() => commitAll(cwd, 'T-121: fixture tổng hợp', { scope: ['docs/**'], runGit: git.runGit }), payload,
      { git, reason: reasons.credential, files: ['docs/profile-note.md'] });
    assert.equal(git.calls.some(({ args }) => args.includes('commit')), false, 'Không được gọi commit khi có credential');
  });
}

for (const key of ['access_token', 'refresh_token', 'id_token', 'oauth_token', 'client_secret',
  'accessToken', 'refreshToken', 'idToken', 'oauthToken', 'clientSecret',
  'access-token', 'refresh-token', 'id-token', 'oauth-token', 'client-secret', 'ACCESS_TOKEN']) {
  test(`T-124 chặn trường ${key} có giá trị ngắn, không dựa vào độ dài token`, async t => {
    const { cwd } = guardFixture(t);
    const payload = { [key]: randomBytes(2).toString('hex') };
    const git = stagedFiles([{ file: 'docs/note.md', text: JSON.stringify(payload) }]);
    await rejectedSafely(() => guard.guardStagedCommit(cwd, { scope: ['docs/**'], runGit: git.runGit }), payload,
      { git, reason: reasons.credential, files: ['docs/note.md'] });
  });
}

test('T-124 chặn kho tài khoản và đường dẫn nhạy cảm dù scope bao toàn bộ', async t => {
  const { cwd } = guardFixture(t);
  for (const file of ['data/hq/accounts/codex/auth.json', 'data/hq/accounts/claude/.credentials.json',
    'data/hq/accounts/agy/oauth_creds.json', '.env', '.env.local', 'config/vapid.json',
    'tests/e2e/t121-tmp/note.md', 'tests/e2e/case/office-data/note.md']) {
    const git = stagedFiles([{ file, text: '{}\n' }]);
    await rejectedSafely(() => guard.guardStagedCommit(cwd, { scope: ['**'], runGit: git.runGit }), {},
      { git, reason: reasons.path });
  }
});

test('T-124 từ chối file ngoài scope và lỗi đọc blob, không echo credential', async t => {
  const { cwd } = guardFixture(t);
  const outside = stagedFiles([{ file: 'src/other.js', text: 'export default 1;\n' }]);
  await rejectedSafely(() => guard.guardStagedCommit(cwd, { scope: ['docs/**'], runGit: outside.runGit }), {},
    { git: outside, reason: reasons.scope });
  const payload = profiles[0].payload();
  const git = stagedFiles([{ file: 'docs/note.md', text: 'Ghi chú\n' }]);
  const runGit = async (...args) => {
    const result = await git.runGit(...args);
    return args[1][0] === 'cat-file' ? { code: 1, out: '', err: JSON.stringify(payload) } : result;
  };
  await rejectedSafely(() => guard.guardStagedCommit(cwd, { scope: ['docs/**'], runGit }), payload,
    { git, reason: reasons.scan, files: ['docs/note.md'] });
});
