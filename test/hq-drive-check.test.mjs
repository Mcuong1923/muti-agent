import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from '../scripts/check-drive.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
let suite, runtime, script, checkDrive;
const tempKeys = ['TMPDIR', 'TMP', 'TEMP'];
const originalEnv = Object.fromEntries(tempKeys.map((key) => [key, process.env[key]]));
const digest = (value) => createHash('sha256').update(value).digest('hex');

before(async () => {
  // Bản runtime riêng giúp kiểm ranh giới ngoài repo mà chỉ ghi fixture trong worktree.
  suite = fs.realpathSync(fs.mkdtempSync(path.join(repoRoot, '.tmp-drive-check-suite-')));
  for (const key of tempKeys) process.env[key] = suite;
  runtime = path.join(suite, 'runtime');
  fs.mkdirSync(path.join(runtime, 'scripts'), { recursive: true });
  fs.cpSync(path.join(repoRoot, 'server'), path.join(runtime, 'server'), { recursive: true });
  script = path.join(runtime, 'scripts/check-drive.mjs');
  fs.copyFileSync(path.join(repoRoot, 'scripts/check-drive.mjs'), script);
  ({ checkDrive } = await import(pathToFileURL(script).href));
});

after(() => {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  if (suite) fs.rmSync(suite, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function fixture(t, form = 'NFC') {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hq-drive-check-test-')));
  const parent = path.join(tmp, 'Thư mục tiếng Việt có khoảng trắng'.normalize(form));
  const root = path.join(parent, 'Hypexus-Bridge');
  fs.mkdirSync(root, { recursive: true });
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  return { tmp, root };
}

function removeOwnStore(t, report) {
  if (!report.temporaryStore) return;
  assert.equal(path.dirname(report.temporaryStore), fs.realpathSync(os.tmpdir()));
  assert.match(path.basename(report.temporaryStore), /^hq-drive-check-/);
  t.after(() => fs.rmSync(report.temporaryStore, { recursive: true, force: true }));
}

test('CLI chỉ nhận --path tuyệt đối, không suy đoán tài khoản hoặc thư mục', () => {
  assert.equal(parseArgs(['--help']), null);
  assert.equal(parseArgs(['-h']), null);
  assert.equal(parseArgs(['--path', path.resolve('Hypexus-Bridge')]), path.resolve('Hypexus-Bridge'));
  for (const args of [[], ['--path'], ['--path', 'relative'], ['--account', '1'], ['--path', path.resolve('.'), '--force'], ['--path', path.resolve('.') + '\0']]) {
    assert.throws(() => parseArgs(args), /Dùng:/);
  }
});

for (const form of ['NFC', 'NFD']) {
  test(`fixture thật ${form}: hai lượt quét, lọc secret, giữ Markdown và không chạm project khác`, async (t) => {
    const { root } = fixture(t, form);
    const other = path.join(root, 'du-an-nguoi-dung');
    fs.mkdirSync(other);
    const sentinel = Buffer.from('Dữ liệu người dùng không được sửa\n');
    fs.writeFileSync(path.join(other, 'brief.md'), sentinel);
    fs.writeFileSync(path.join(root, 'giu-nguyen.txt'), sentinel);
    const report = await checkDrive(root);
    removeOwnStore(t, report);
    assert.equal(report.error, undefined);
    assert.match(report.projectId, /^smoke-[a-f0-9]{24}$/);
    assert.ok(report.projectId.length <= 32);
    assert.equal(report.mode, 'local-mirror');
    assert.equal(report.cloud.verified, false);
    assert.match(report.cloud.reason, /chưa xác nhận/);
    assert.ok(!report.temporaryStore.startsWith(root + path.sep));
    const db = JSON.parse(fs.readFileSync(path.join(report.temporaryStore, 'db.json'), 'utf8'));
    assert.equal(db.settings.driveBridge.enabled, false);
    assert.deepEqual(db.settings.driveBridge.projectIds, [report.projectId]);
    assert.equal(db.settings.autoRun, false);
    assert.equal(db.projects.length, 1);
    assert.equal(db.projects[0].id, report.projectId);
    for (const name of ['bridge-enabled', 'brief', 'question', 'secret-filter', 'first-scan-stable', 'answer-once', 'plan-to-cto', 'archives', 'no-duplicate', 'bridge-no-error', 'markdown-only']) {
      assert.equal(report.checks.find((item) => item.name === name)?.ok, true, name);
    }
    const hasReview = report.checks.find((item) => item.name === 'review-v2-available').ok;
    if (hasReview) {
      assert.equal(report.ok, true, JSON.stringify(report.checks));
      for (const name of ['feedback-to-cto', 'feedback-archive', 'review-secret-rejected', 'review-unified-diff-required', 'review-ticket-required',
        'review-result', 'review-markdown', 'review-first-scan-stable', 'review-to-cto', 'review-archive',
        'review-once-per-id', 'review-immutable', 'no-secret-in-markdown']) {
        assert.equal(report.checks.find((item) => item.name === name)?.ok, true, name);
      }
      assert.deepEqual(report.missingFeatures, []);
      assert.match(report.reviewId, /^R-[a-f0-9-]{36}$/i);
    } else {
      // Bridge v1 trong worktree cũ phải báo smoke thất bại rõ ràng.
      assert.equal(report.ok, false);
      assert.equal(report.checks.find((item) => item.name === 'feedback-to-cto').ok, false);
      assert.equal(report.checks.find((item) => item.name === 'feedback-archive').ok, false);
      assert.ok(report.missingFeatures.some((item) => item.includes('bridge.review')));
    }
    for (const file of report.files) {
      assert.ok(file.path.endsWith('.md'));
      const bytes = fs.readFileSync(path.join(root, report.projectId, file.path));
      assert.equal(file.sha256, digest(bytes));
      assert.equal(file.bytes, bytes.length);
      for (const secret of [db.settings.gemini.apiKey, db.runs[0].pass]) assert.ok(!bytes.toString('utf8').includes(secret));
    }
    assert.equal(report.sha256, digest(fs.readFileSync(path.join(root, report.path))));
    assert.deepEqual(fs.readFileSync(path.join(other, 'brief.md')), sentinel);
    assert.deepEqual(fs.readFileSync(path.join(root, 'giu-nguyen.txt')), sentinel);
    assert.deepEqual(fs.readdirSync(root).sort(), ['du-an-nguoi-dung', 'giu-nguyen.txt', report.projectId].sort());
    assert.deepEqual(fs.readdirSync(other), ['brief.md']);
    assert.ok(!JSON.stringify(report).includes(db.settings.gemini.apiKey));
  });
}

test('từ chối đường dẫn thiếu, thư mục thường và thư mục trong repo trước khi ghi', async (t) => {
  const { tmp } = fixture(t);
  const before = fs.readdirSync(tmp);
  const inRepo = path.join(runtime, 'Hypexus-Bridge');
  fs.mkdirSync(inRepo);
  t.after(() => fs.rmdirSync(inRepo));
  for (const root of [path.join(tmp, 'missing', 'Hypexus-Bridge'), tmp, 'Hypexus-Bridge', null, inRepo]) {
    const report = await checkDrive(root);
    assert.equal(report.ok, false);
    assert.equal(report.projectId, null);
    assert.equal(report.temporaryStore, undefined);
    assert.ok(report.error);
  }
  assert.deepEqual(fs.readdirSync(inRepo), []);
  assert.deepEqual(fs.readdirSync(tmp), before);
});

test('từ chối gốc symlink cả khi có dấu phân cách cuối trước khi tạo project hoặc store', async (t) => {
  const { tmp, root } = fixture(t);
  const aliasParent = path.join(tmp, 'Liên kết có khoảng trắng');
  fs.mkdirSync(aliasParent);
  const alias = path.join(aliasParent, 'Hypexus-Bridge');
  fs.symlinkSync(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const sentinel = Buffer.from('Giữ nguyên dữ liệu trong đích liên kết\n');
  fs.writeFileSync(path.join(root, 'giu-nguyen.md'), sentinel);
  const temporaryBefore = fs.readdirSync(os.tmpdir()).sort();
  for (const input of [alias, alias + path.sep, alias + path.sep + '.']) {
    const report = await checkDrive(input);
    assert.equal(report.ok, false);
    assert.equal(report.projectId, null);
    assert.equal(report.temporaryStore, undefined);
    assert.deepEqual(report.files, []);
    assert.ok(report.error);
  }
  assert.deepEqual(fs.readdirSync(root), ['giu-nguyen.md']);
  assert.deepEqual(fs.readFileSync(path.join(root, 'giu-nguyen.md')), sentinel);
  assert.ok(fs.lstatSync(alias).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(os.tmpdir()).sort(), temporaryBefore);
});

test('CLI xuất đúng một JSON, exit code phản ánh các bước; không có path không tạo dữ liệu', (t) => {
  const { tmp, root } = fixture(t);
  const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
  const run = (args) => spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8', timeout: 15000 });
  const missing = run([]);
  assert.equal(missing.status, 1);
  assert.equal(JSON.parse(missing.stdout).ok, false);
  assert.equal(missing.stderr, '');
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /mirror cục bộ/);
  const executed = run(['--path', root]);
  assert.equal(executed.error, undefined);
  assert.equal(executed.stderr, '');
  const report = JSON.parse(executed.stdout);
  assert.equal(executed.status, report.ok ? 0 : 1);
  assert.equal(report.error, undefined);
  assert.equal(report.cloud.verified, false);
  assert.equal(report.retained, true);
  assert.ok(fs.existsSync(path.join(root, report.path)));
});

test('store tạm nằm trong Drive bị chặn trước khi tạo project', (t) => {
  const { root } = fixture(t);
  const executed = spawnSync(process.execPath, [script, '--path', root], {
    env: { ...process.env, TMPDIR: root, TMP: root, TEMP: root }, encoding: 'utf8', timeout: 15000,
  });
  assert.equal(executed.error, undefined);
  assert.equal(executed.status, 1);
  assert.equal(executed.stderr, '');
  const report = JSON.parse(executed.stdout);
  assert.equal(report.projectId, null);
  assert.equal(report.temporaryStore, undefined);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('hai lần chạy dùng project và store riêng, giữ nguyên bằng chứng lần trước', async (t) => {
  const { root } = fixture(t);
  const first = await checkDrive(root);
  removeOwnStore(t, first);
  const before = fs.readFileSync(path.join(root, first.path));
  const second = await checkDrive(root);
  removeOwnStore(t, second);
  assert.notEqual(first.projectId, second.projectId);
  assert.notEqual(first.temporaryStore, second.temporaryStore);
  assert.deepEqual(fs.readFileSync(path.join(root, first.path)), before);
  assert.deepEqual(fs.readdirSync(root).sort(), [first.projectId, second.projectId].sort());
});
