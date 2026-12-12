import assert from 'node:assert/strict';
import fs from 'node:fs';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createCI, allowedCIRef, scanCIDiff } from '../server/hq/ci.mjs';

const head = 'a'.repeat(40), base = 'b'.repeat(40);
const pemMarker = (type = '') => ['-----BEGIN', type, 'PRIVATE KEY-----'].filter(Boolean).join(' ');
async function until(check) {
  for (let i = 0; i < 300; i++) { if (check()) return; await delay(5); }
  assert.fail('Quá hạn đợi CI giả');
}
function fixture(t, options = {}) {
  const p = { id: 'p', repoPath: '/fake/repo', workMode: 'worktree', ...options.project };
  const parent = { id: 'T-1' }, ticket = { id: 'T-2', projectId: 'p', parentId: parent.id, assignee: 'dev', merged: true };
  const calls = [], notes = [], alerts = [], created = [];
  const store = { db: { projects: [p], tickets: options.tickets || [], settings: options.settings || {} }, project: () => p, ticket: () => parent, save() {} };
  let remoteReads = 0;
  const run = async (file, args, opts) => {
    calls.push({ file, args, ...opts });
    const override = await options.run?.(file, args, opts);
    if (override !== undefined) return override;
    if (options.fail?.(file, args)) throw new Error('Không đọc được dữ liệu giả');
    let out = '';
    if (file === 'git') {
      if (args[0] === 'remote') { remoteReads++; out = options.url ?? 'git@github.com:owner/repo.git'; }
      if (args[0] === 'rev-parse') out = head;
      if (args[0] === 'ls-remote') out = options.firstPush ? '' : `${base}\trefs/heads/hq/integration`;
      if (args[0] === 'hash-object') out = base;
      if (args[0] === 'diff') out = args.includes('--name-only') ? options.files ?? 'server/a.mjs\0' : options.diff ?? '+safe';
      if (args[0] === 'log') out = args.includes('--name-only') ? options.historyFiles ?? '' : options.history ?? '+safe history';
    } else if (file === 'gh') {
      const info = { databaseId: 42, status: 'completed', conclusion: options.conclusion || 'success', headSha: head, url: 'https://github.com/owner/repo/actions/runs/42' };
      if (args[1] === 'list') out = JSON.stringify(options.list ?? [info]);
      else if (args.includes('--log-failed')) out = options.logs || 'error: Windows build failed';
      else out = JSON.stringify(info);
    }
    return { out, code: 0 };
  };
  const ci = createCI({ store, run, debounceMs: options.debounceMs ?? 15, pollMs: 5,
    note: (...a) => { notes.push(a); options.note?.(...a); }, notifyCommander: (...a) => alerts.push(a), createTicket: (a) => created.push(a) });
  t.after(() => ci.stop());
  return { ci, p, ticket, calls, notes, alerts, created, store, remoteReads: () => remoteReads };
}

test('CI chỉ cho integration và hq/ci/*; không main/force/ref lạ', () => {
  for (const ref of ['hq/integration', 'hq/ci/test-1']) assert.equal(allowedCIRef(ref), true);
  for (const ref of ['main', 'master', 'hq/ci/', 'hq/ci/../main', 'hq/ci/x//y', '+main', '--force', 'hq/ci/a.lock']) assert.equal(allowedCIRef(ref), false, ref);
});
test('workflow nhận nhánh CI, giữ ba OS và Node 20/22/24 cùng HQ minimum', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(workflow, /branches: \[main, hq\/integration, 'hq\/ci\/\*\*'\]/);
  assert.match(workflow, /os: \[ubuntu-latest, windows-latest, macos-latest\]/);
  assert.match(workflow, /node: \['20\.x', '22\.x', '24\.x'\]/);
  assert.match(workflow, /node-version: '20\.9\.0'/);
});
test('CI scanner bắt đường dẫn cấm và các dạng bí mật, không trả giá trị bí mật', () => {
  for (const file of ['data/db.json', '.env', 'config/.env.local', 'DATA/a', 'x\\data\\db']) assert.match(scanCIDiff([file], ''), /đường dẫn/);
  for (const value of ['AIza' + 'x'.repeat(35), 'sk-' + 'x'.repeat(24), ...['o', 'p', 's', 'u'].map((x) => 'gh' + x + '_' + 'x'.repeat(30)), 'AKIA' + 'A'.repeat(16), pemMarker('RSA')]) {
    const result = scanCIDiff(['src/a.js'], '+' + value);
    assert.match(result, /bí mật/); assert.equal(result.includes(value), false);
  }
  assert.equal(scanCIDiff(['server/a.mjs'], '+safe'), '');
});

for (const key of ['access_token', 'refresh_token', 'id_token', 'oauth_token', 'client_secret',
  'accessToken', 'refreshToken', 'idToken', 'oauthToken', 'clientSecret',
  'access-token', 'refresh-token', 'id-token', 'oauth-token', 'client-secret', 'ACCESS_TOKEN']) {
  test(`CI chặn OAuth JSON ngắn ${key}, không miễn fixture test`, () => {
    const marker = randomBytes(2).toString('hex');
    const payload = JSON.stringify({ profile: { [key]: marker } }, null, 2);
    for (const prefix of ['+', '-', ' ', '']) {
      const result = scanCIDiff(['test/oauth.test.mjs'], payload.split('\n').map(line => prefix + line).join('\n'));
      assert.equal(result === 'Diff có dấu hiệu bí mật', true, 'Phải chặn trường OAuth');
      assert.equal(result.includes(marker), false, 'Không được trả marker');
    }
  });
}

test('CI giữ đối chứng JSON sạch có metadata và tên trường OAuth', () => {
  const clean = JSON.stringify({ status: 'ready', accessTokenExpiresAt: 123,
    fields: ['access_token', 'refreshToken', 'client_secret'], access_token: '', refreshToken: null });
  assert.equal(scanCIDiff(['docs/oauth.md'], '+' + clean), '');
});

test('CI cho qua mã nguồn T-184 với fixture chỉ sinh lúc chạy', () => {
  for (const file of ['server/redact.mjs', 'server/hq/ci.mjs', 'tests/unit/redact.test.mjs',
    'test/hq-ci.test.mjs', 'test/hq-accounts-gate.test.mjs']) {
    const source = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.equal(scanCIDiff([file], source) === '', true, `Fixture trong ${file} phải sạch`);
  }
});

test('CI chỉ nhận đúng dòng T-147 ở hunk của tệp kiểm thử cũ', () => {
  const file = 'test/hq-drive-filter.test.mjs';
  const sample = "  assert.equal(summary('Một phần công khai\\n" + pemMarker() + "\\nNỘI DUNG'), 'Một phần công khai');";
  const patch = (name, diff) => `diff --git a/${name} b/${name}\n@@ -1 +1 @@\n${diff}`;
  for (const prefix of ['+', '-', ' ']) assert.equal(scanCIDiff([file], patch(file, prefix + sample)), '');
  const clean = patch(file, '+' + sample);
  for (const changed of ['+' + sample, clean + ' ', clean + '\n+' + pemMarker(),
    patch('other.mjs', '+' + sample), clean + '\n' + patch('other.mjs', '+' + sample),
    clean + '\ncommit ' + head + '\n ' + sample]) {
    assert.match(scanCIDiff([file, 'other.mjs'], changed), /bí mật/);
  }
  assert.match(scanCIDiff([], clean), /bí mật/);
  assert.match(scanCIDiff([file, 'data/x'], clean), /đường dẫn/);
  assert.equal(scanCIDiff([file], fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8')), '');
});

test('CI chỉ nhận đúng dòng bị xóa của T-184, vẫn từ chối thêm lại', () => {
  const file = 'tests/unit/redact.test.mjs';
  const sample = "  assert.match(redact('git clone https://" + 'gh' + 'p_' + 'ABCDEFGHIJ' + '1234567890' + "@github.com/x/y'), /•••/);";
  const patch = `diff --git a/${file} b/${file}\n@@ -1 +1 @@\n`;
  assert.equal(scanCIDiff([file], patch + '-' + sample), '');
  for (const line of ['+' + sample, ' ' + sample, '-' + sample + ' ']) {
    assert.match(scanCIDiff([file], patch + line), /bí mật/);
  }
});

test('CI chặn OAuth JSON ngắn qua runner giả và che log vé sửa', async t => {
  const marker = randomBytes(6).toString('hex');
  const payload = JSON.stringify({ access_token: marker, refreshToken: marker, client_secret: marker });
  const blocked = fixture(t, { diff: '+' + payload });
  blocked.ci.merged(blocked.ticket);
  await until(() => blocked.ci.status('p').state === 'blocked');
  assert.equal(blocked.calls.some(call => call.args.includes('push')), false);
  assert.equal(JSON.stringify([blocked.notes, blocked.alerts, blocked.ci.status('p')]).includes(marker), false,
    'Trạng thái và thông báo không được chứa marker');

  const failed = fixture(t, { conclusion: 'failure', logs: 'error: ' + payload + '\nerror: build failed' });
  failed.ci.merged(failed.ticket);
  await until(() => failed.created.length > 0);
  assert.equal(JSON.stringify([failed.created, failed.notes, failed.alerts]).includes(marker), false,
    'Vé sửa và thông báo không được chứa marker');
  assert.ok(failed.created[0].body.includes('build failed'));
});
test('CI gom merge, mặc định bật GitHub, quét lịch sử trước push đúng snapshot, gh xanh ghi cha', async (t) => {
  const f = fixture(t);
  assert.deepEqual(f.ci.merged(f.ticket), { queued: true });
  f.ci.merged({ ...f.ticket, id: 'T-3' });
  assert.equal(f.calls.length, 0);
  await until(() => f.ci.status('p').state === 'success');
  const pushes = f.calls.filter((x) => x.args.includes('push'));
  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0].args, ['-c', 'push.followTags=false', 'push', '--no-follow-tags', 'origin', `${head}:refs/heads/hq/integration`]);
  const scanAt = f.calls.findIndex((x) => x.args.includes('--patch'));
  assert.ok(scanAt >= 0 && scanAt < f.calls.indexOf(pushes[0]));
  assert.equal(f.ci.status('p').ticket, 'T-3');
  assert.ok(f.notes.some(([ticket, , text]) => ticket.id === 'T-1' && text.includes('CI xanh')));
  assert.ok(f.calls.some((x) => x.file === 'gh' && x.args.includes('--commit') && x.args.includes(head)));
});
for (const [label, options] of [
  ['tắt setting', { settings: { ciAutoPush: false } }],
  ['dự án tắt', { project: { ciAutoPush: false } }],
  ['direct', { project: { workMode: 'direct' } }],
  ['remote khác', { url: 'git@gitlab.com:owner/repo.git' }],
  ['remote giả host', { url: 'https://github.com.evil/owner/repo' }],
  ['nhiều pushurl', { url: 'git@github.com:a/b.git\ngit@github.com:c/d.git' }],
]) test(`CI không push khi ${label}`, async (t) => {
  const f = fixture(t, options);
  f.ci.merged(f.ticket);
  await delay(35);
  assert.equal(f.calls.some((x) => x.args.includes('push')), false);
});
for (const [label, options] of [
  ['file data', { files: 'data/db.json\0' }],
  ['file env trung gian', { historyFiles: '.env.local\0' }],
  ['token diff', { diff: '+sk-' + 'x'.repeat(32) }],
  ['token commit trung gian', { history: '+ghp_' + 'x'.repeat(32) }],
  ['không đọc diff', { fail: (file, args) => file === 'git' && args[0] === 'diff' }],
  ['không đọc lịch sử', { fail: (file, args) => file === 'git' && args[0] === 'log' }],
]) test(`CI chặn ${label}, báo commander và không lộ token`, async (t) => {
  const f = fixture(t, options);
  f.ci.merged(f.ticket);
  await until(() => f.ci.status('p').state === 'blocked');
  assert.equal(f.calls.some((x) => x.args.includes('push')), false);
  assert.equal(f.alerts.length, 1);
  assert.equal(JSON.stringify([f.alerts, f.notes, f.ci.status('p')]).includes('x'.repeat(32)), false);
});
test('CI quét toàn lịch sử khi nhánh origin chưa tồn tại', async (t) => {
  const f = fixture(t, { firstPush: true }); f.ci.merged(f.ticket);
  await until(() => f.ci.status('p').state === 'success');
  assert.ok(f.calls.some((x) => x.args[0] === 'hash-object' && x.input === ''));
  assert.ok(f.calls.some((x) => x.args[0] === 'log' && x.args.includes(head) && !x.args.includes(`${base}..${head}`)));
});
test('CI đỏ giao theo skill ci, scope mặc định không dùng ** và log lỗi được ẩn bí mật', async (t) => {
  const f = fixture(t, { conclusion: 'failure', logs: 'error: sk-' + 'x'.repeat(32) + '\nerror: ' + pemMarker() + '\nkey material\n' + pemMarker().replace('BEGIN', 'END') });
  f.ci.merged(f.ticket);
  await until(() => f.created.length > 0);
  assert.equal(f.created[0].assignee, undefined); assert.equal(f.created[0].skill, 'ci');
  assert.deepEqual(f.created[0].scope, ['test/', '.github/']);
  assert.equal(f.created[0].scope.includes('**'), false);
  assert.equal(f.created[0].body.includes('x'.repeat(32)), false);
  assert.equal(f.created[0].body.includes('key material'), false);
  assert.equal(f.created[0].parentId, 'T-1');
  await delay(25); assert.equal(f.created.length, 1);
});
test('CI đỏ lấy scope từ tệp test lỗi trong log, bỏ qua dòng đạt và node_modules', async (t) => {
  const logs = [
    'ubuntu-latest\tRun npm test\t2026-12-13T00:00:00.000Z ✔ test/passing.test.mjs',
    '    at file:///home/runner/work/hq/hq/node_modules/pkg/test/ignored.test.mjs:1:1',
    '    at TestContext.<anonymous> (file:///home/runner/work/hq/hq/test/hq-ci.test.mjs:123:45)',
    '    at D:\\a\\hq\\hq\\tests\\unit\\redact.test.mjs:10:5',
    '  1) [chromium] › tests/e2e/hq-accounts.spec.ts:15:3 › login',
  ].join('\n');
  const f = fixture(t, { conclusion: 'failure', logs });
  f.ci.merged(f.ticket);
  await until(() => f.created.length > 0);
  assert.deepEqual(f.created[0].scope, [
    'test/hq-ci.test.mjs',
    'tests/unit/redact.test.mjs',
    'tests/e2e/hq-accounts.spec.ts',
  ]);
  assert.equal(f.created[0].scope.includes('**'), false);
});
test('CI đỏ ưu tiên location/stack ca lỗi TAP sau 20 dòng # Subtest kèm ok', async (t) => {
  const passing = Array.from({ length: 20 }, (_, i) => [
    `# Subtest: test/pass-${i + 1}.test.mjs`,
    `ok ${i + 1} - test/pass-${i + 1}.test.mjs`,
    '  ---',
    `  location: '/home/runner/work/hq/hq/test/pass-${i + 1}.test.mjs:1:1'`,
    '  duration_ms: 5.1',
    '  ...',
  ].join('\n'));
  const failing = [
    '# Subtest: test/target-fail.test.mjs',
    'not ok 21 - test/target-fail.test.mjs',
    '  ---',
    '  duration_ms: 12.4',
    "  location: '/home/runner/work/hq/hq/test/target-fail.test.mjs:18:1'",
    "  failureType: 'testCodeFailure'",
    "  error: 'AssertionError: expected true'",
    '  stack: |-',
    '    TestContext.<anonymous> (file:///home/runner/work/hq/hq/test/target-fail.test.mjs:20:5)',
    '  ...',
  ].join('\n');
  const f = fixture(t, { conclusion: 'failure', logs: ['TAP version 13', ...passing, failing].join('\n') });
  f.ci.merged(f.ticket);
  await until(() => f.created.length > 0);
  assert.deepEqual(f.created[0].scope, ['test/target-fail.test.mjs']);
});
test('CI đỏ loại dòng thông tin/lệnh và dùng scope mặc định khi ca TAP lỗi không có location/stack', async (t) => {
  const logs = [
    'TAP version 13',
    '> node --test test/cmd.test.mjs',
    '# loaded test/a.test.mjs',
    'ok 1 - test/a.test.mjs',
    '  ---',
    '  duration_ms: 2.3',
    '  ...',
    'not ok 2 - builds the office',
  ].join('\n');
  const f = fixture(t, { conclusion: 'failure', logs });
  f.ci.merged(f.ticket);
  await until(() => f.created.length > 0);
  assert.deepEqual(f.created[0].scope, ['test/', '.github/']);
});
for (const [label, existing] of [
  ['cùng SHA', { id: 'T-90', projectId: 'p', status: 'todo', title: 'Kiểm tra bản build', body: `Lỗi ở SHA ${head}` }],
  ['CI run ID kèm SHA 7 ký tự', { id: 'T-195', projectId: 'p', status: 'doing', title: 'Xử lý lỗi build', body: `CI run 42 (${head.slice(0, 7)})` }],
  ['CI run ID khớp độc lập', { id: 'T-95', projectId: 'p', status: 'todo', title: 'Theo dõi build', body: `CI run 42 (${base.slice(0, 7)})` }],
  ['SHA rút gọn 7 ký tự', { id: 'T-93', projectId: 'p', status: 'todo', title: 'Kiểm tra bản build', body: `Lỗi commit (${head.slice(0, 7)})` }],
  ['cùng URL run', { id: 'T-91', projectId: 'p', status: 'doing', title: 'Theo dõi Actions', body: 'Xem https://github.com/owner/repo/actions/runs/42' }],
  ['vé Sửa CI đang mở', { id: 'T-92', projectId: 'p', status: 'review', title: 'Sửa CI sau T-10', body: 'Run cũ khác SHA' }],
  ['vé Sửa CI có tiền tố nhãn', { id: 'T-96', projectId: 'p', status: 'todo', title: '[v4-D · S] Sửa CI sau T-10', body: 'Run cũ khác SHA' }],
]) test(`CI đỏ không tạo vé trùng khi có vé mở (${label}), chỉ thêm note`, async (t) => {
  const f = fixture(t, { conclusion: 'failure', tickets: [existing] });
  f.ci.merged(f.ticket);
  await until(() => f.ci.status('p').state === 'failure');
  await delay(20);
  assert.equal(f.created.length, 0);
  assert.ok(f.notes.some(([ticket, by, text, kind]) =>
    ticket.id === existing.id && by === 'hệ thống' && kind === 'error' && text.includes(head.slice(0, 12))));
});
test('CI đỏ so URL và ID run trọn vẹn, không khớp nhầm /runs/42 với /runs/420', async (t) => {
  const tickets = [
    { id: 'T-94', projectId: 'p', status: 'doing', title: 'Theo dõi Actions', body: `CI run 420 (${base.slice(0, 7)}) https://github.com/owner/repo/actions/runs/420` },
  ];
  const f = fixture(t, { conclusion: 'failure', tickets });
  f.ci.merged(f.ticket);
  await until(() => f.created.length > 0);
  assert.equal(f.created.length, 1);
  assert.equal(f.notes.some(([ticket]) => ticket.id === 'T-94'), false);
});
test('CI đỏ khớp trọn cụm Sửa CI có ranh giới từ, không khớp nhầm Sửa Circle', async (t) => {
  const tickets = [
    { id: 'T-97', projectId: 'p', status: 'doing', title: 'Sửa Circle trong bản đồ 3D', body: 'Chỉnh hình tròn ở phòng họp' },
  ];
  const f = fixture(t, { conclusion: 'failure', tickets });
  f.ci.merged(f.ticket);
  await until(() => f.created.length > 0);
  assert.equal(f.created.length, 1);
  assert.equal(f.notes.some(([ticket]) => ticket.id === 'T-97'), false);
});
test('CI đỏ vẫn tạo vé mới nếu vé Sửa CI cũ đã done/cancelled hoặc thuộc dự án khác', async (t) => {
  const tickets = [
    { id: 'T-80', projectId: 'p', status: 'done', title: 'Sửa CI sau T-1', body: `SHA ${head} https://github.com/owner/repo/actions/runs/42` },
    { id: 'T-81', projectId: 'p', status: 'cancelled', title: 'Sửa CI sau T-2', body: `SHA ${head}` },
    { id: 'T-82', projectId: 'other', status: 'doing', title: 'Sửa CI sau T-3', body: `SHA ${head}` },
  ];
  const f = fixture(t, { conclusion: 'failure', tickets });
  f.ci.merged(f.ticket);
  await until(() => f.created.length > 0);
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].skill, 'ci');
  assert.equal(f.created[0].assignee, undefined);
});
test('CI bỏ run SHA khác và tiếp tục chờ, stop hủy timer', async (t) => {
  const f = fixture(t, { list: [{ databaseId: 43, headSha: base, status: 'completed', conclusion: 'success' }] });
  f.ci.merged(f.ticket);
  await until(() => f.calls.some((x) => x.file === 'gh'));
  assert.equal(f.notes.some((x) => x[2].includes('CI xanh')), false);
  f.ci.stop(); const count = f.calls.length; await delay(25); assert.equal(f.calls.length, count);
});
test('CI chỉ một vòng poll mỗi dự án khi gh chậm, một vé đỏ A và vẫn nhận B xanh', async (t) => {
  const second = 'c'.repeat(40);
  let currentHead = head, release, active = 0, maxActive = 0, first = true;
  const gate = new Promise((resolve) => { release = resolve; });
  const info = (sha) => ({ databaseId: sha === head ? 1 : 2, headSha: sha, status: 'completed', conclusion: sha === head ? 'failure' : 'success', url: 'https://github.com/owner/repo/actions/runs/' + (sha === head ? 1 : 2) });
  const f = fixture(t, { debounceMs: 2, run: async (file, args) => {
    if (file === 'git' && args[0] === 'rev-parse') return { out: currentHead };
    if (file !== 'gh') return;
    active++; maxActive = Math.max(maxActive, active);
    try {
      if (args[1] === 'list') {
        const sha = args[args.indexOf('--commit') + 1];
        if (sha === head && first) { first = false; await gate; }
        return { out: JSON.stringify([info(sha)]) };
      }
      return { out: args.includes('--log-failed') ? 'error: A failed' : JSON.stringify(info(args[2] === '1' ? head : second)) };
    } finally { active--; }
  } });
  f.ci.merged(f.ticket);
  try {
    await until(() => !first);
    currentHead = second;
    f.ci.merged({ ...f.ticket, id: 'T-3' });
    await until(() => f.ci.status('p').sha === second);
    await delay(25); // Cho timer của merge B chạy trong khi gh của A vẫn bị giữ.
    release();
    await until(() => f.notes.some(([, , text]) => text.includes('CI xanh')) && f.created.length > 0);
    await delay(20);
    assert.equal(maxActive, 1);
    assert.equal(f.created.length, 1);
    assert.match(f.created[0].body, new RegExp(head));
    assert.equal(f.ci.status('p').sha, second);
    assert.equal(f.ci.status('p').state, 'success');
  } finally { release(); }
});
test('CI không tạo lại vé cùng run đỏ nếu ghi chú sau tạo vé lỗi rồi poll thử lại', async (t) => {
  let failNote = true;
  const f = fixture(t, { conclusion: 'failure', note: (_ticket, _by, text) => {
    if (text.includes('CI đỏ') && failNote) { failNote = false; throw new Error('ghi chú lỗi tạm'); }
  } });
  f.ci.merged(f.ticket);
  await until(() => f.calls.filter((c) => c.file === 'gh' && c.args[1] === 'view' && !c.args.includes('--log-failed')).length >= 2);
  await delay(20);
  assert.equal(f.created.length, 1);
  assert.equal(f.ci.status('p').state, 'failure');
});
test('CI kiểm tra lại setting trước push và bỏ ticket chưa merge', async (t) => {
  const f = fixture(t);
  assert.deepEqual(f.ci.merged({ ...f.ticket, merged: false }), { queued: false });
  f.ci.merged(f.ticket); f.store.db.settings.ciAutoPush = false;
  await delay(35); assert.equal(f.calls.length, 0);
  f.ci.stop(); assert.deepEqual(f.ci.merged(f.ticket), { queued: false });
});

// Nguyên văn hai dòng fixture trước R-175, ghép marker lúc chạy để test mới tự quét được.
const legacyFixture = [
  "  for (const value of ['AIza' + 'x'.repeat(35), 'sk-' + 'x'.repeat(24), ...['o', 'p', 's', 'u'].map((x) => 'gh' + x + '_' + 'x'.repeat(30)), 'AKIA' + 'A'.repeat(16), '" + pemMarker('RSA') + "']) {",
  "  const f = fixture(t, { conclusion: 'failure', logs: 'error: sk-' + 'x'.repeat(32) + '\\nerror: " + pemMarker() + "\\nkey material\\n" + pemMarker().replace('BEGIN', 'END') + "' });",
].join('\n');
for (const field of ['diff', 'history']) {
  test(`CI chấp nhận test hiện hành và fixture PEM cũ trong ${field}`, async (t) => {
    const source = fs.readFileSync(new URL('./hq-ci.test.mjs', import.meta.url), 'utf8');
    const f = fixture(t, { [field]: [source, legacyFixture].map((s) => s.split('\n').map((l) => '+' + l).join('\n')).join('\n'), files: 'test/hq-ci.test.mjs\0', historyFiles: 'test/hq-ci.test.mjs\0' });
    f.ci.merged(f.ticket);
    await until(() => f.ci.status('p').state === 'success');
    assert.equal(f.calls.filter((x) => x.args.includes('push')).length, 1);
    assert.equal(f.alerts.length, 0);
    assert.equal(scanCIDiff([], legacyFixture), '');
  });
  test(`CI vẫn chặn khóa thật trong test và commit trung gian ở ${field}`, async (t) => {
    const key = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    const f = fixture(t, { [field]: legacyFixture + '\n' + key, files: 'test/other.test.mjs\0', historyFiles: 'test/other.test.mjs\0' });
    f.ci.merged(f.ticket);
    await until(() => f.ci.status('p').state === 'blocked');
    assert.equal(f.calls.some((x) => x.args.includes('push')), false);
    assert.equal(f.alerts.length, 1);
    assert.equal(JSON.stringify([f.alerts, f.notes]).includes(key), false);
    assert.match(scanCIDiff([], legacyFixture.split('\n')[0] + ' sk-' + 'x'.repeat(32)), /bí mật/);
  });
}
