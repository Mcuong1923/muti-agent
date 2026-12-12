import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { directory, driveRoot, publish, sameDrivePath } from '../server/hq/drive-path.mjs';
import { linkDirectory } from './hq-fixture.mjs';

function temp(t) {
  const folder = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hq-drive-path-')));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  return folder;
}

test('tạo cầu nối dưới ancestor data có dấu và khoảng trắng, xuất và cập nhật Markdown', t => {
  const parent = path.join(temp(t), 'data', 'Drive của tôi');
  fs.mkdirSync(parent, { recursive: true });
  const selected = path.join(parent, 'Hypexus-Bridge');
  const root = driveRoot(selected, null);
  assert.equal(root, fs.realpathSync.native(selected));
  assert.equal(driveRoot(selected + path.sep, root), root);
  const project = directory(root, 'Dự án');
  assert.equal(directory(root, 'Dự án'), project);
  const inbox = directory(project, 'hoi');
  publish(inbox, 'L-1.md', 'Câu hỏi');
  publish(inbox, 'L-1.md', 'Cập nhật');
  assert.deepEqual(fs.readdirSync(inbox), ['L-1.md']);
  assert.equal(fs.readFileSync(path.join(inbox, 'L-1.md'), 'utf8'), 'Cập nhật');
});

test('NFC/NFD được đối chiếu với inode của thư mục và tệp trên hệ tệp hiện tại', t => {
  const parent = temp(t);
  const first = path.join(parent, 'Dự án'.normalize('NFD'));
  const second = path.join(parent, 'Dự án'.normalize('NFC'));
  const root = driveRoot(first);
  const shared = fs.existsSync(second);
  if (!shared) fs.mkdirSync(second);
  const id = file => fs.statSync(file, { bigint: true }).ino;
  assert.equal(id(first) === id(second), shared);
  assert.equal(sameDrivePath(first, second), shared);
  if (shared) assert.ok(sameDrivePath(driveRoot(second, root), root));
  else assert.throws(() => driveRoot(second, root));

  const name = 'Phản hồi.md';
  const a = path.join(first, name.normalize('NFD'));
  const b = path.join(second, name.normalize('NFC'));
  // Ghi theo tên ở dạng phân rã; readdir/realpath có thể trả dạng Unicode khác.
  publish(first, path.basename(a), 'Một');
  if (!shared) publish(second, path.basename(b), 'Hai');
  assert.equal(sameDrivePath(fs.realpathSync.native(a), a), true);
  assert.equal(sameDrivePath(a, b), shared);
  assert.equal(fs.readFileSync(b, 'utf8'), shared ? 'Một' : 'Hai');
});

test('từ chối đổi root, mất root hoặc thay inode ngay cả khi giữ nguyên tên', t => {
  const parent = temp(t);
  const root = driveRoot(path.join(parent, 'Hypexus-Bridge'));
  const other = path.join(parent, 'khác');
  assert.throws(() => driveRoot(other, root));
  assert.equal(fs.existsSync(other), false);
  fs.mkdirSync(other);
  assert.throws(() => driveRoot(other, root));
  fs.renameSync(root, path.join(parent, 'cũ'));
  assert.throws(() => driveRoot(root, root));
  assert.equal(fs.existsSync(root), false);
  fs.mkdirSync(root);
  assert.throws(() => driveRoot(root, root));
  assert.equal(driveRoot(root, null), root);
});

test('chặn chọn repo, root hệ tệp và tên bị loại trừ ở root hoặc project trước khi tạo', t => {
  const parent = temp(t);
  for (const name of ['.git', 'data', 'DATA', 'node_modules', '.next', '.Next-cache']) {
    const selected = path.join(parent, name);
    assert.throws(() => driveRoot(selected));
    assert.throws(() => directory(parent, name));
    assert.equal(fs.existsSync(selected), false);
  }
  for (const name of ['.git', 'node_modules', '.next-build']) {
    const internal = path.join(parent, name);
    fs.mkdirSync(internal);
    assert.throws(() => driveRoot(path.join(internal, 'Hypexus-Bridge')));
    assert.deepEqual(fs.readdirSync(internal), []);
  }
  const repo = path.join(parent, 'repo');
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, '.git'), 'gitdir: ../fixture');
  assert.throws(() => driveRoot(repo));
  assert.throws(() => driveRoot(path.parse(parent).root));
  assert.throws(() => driveRoot('Hypexus-Bridge'));
});

test('chỉ nhận một thành phần tên và chỉ xuất tệp Markdown', t => {
  const parent = temp(t);
  const root = driveRoot(path.join(parent, 'Hypexus-Bridge'));
  for (const name of ['', '.', '..', 'a/b.md', 'a\\b.md', '../ngoài.md', 'C:tệp.md', 'lỗi\0.md']) {
    assert.throws(() => directory(root, name));
    assert.throws(() => publish(root, name, 'x'));
  }
  for (const name of ['khóa.txt', 'NUL.md', 'hộp.md.']) {
    assert.throws(() => publish(root, name, 'x'));
  }
  assert.deepEqual(fs.readdirSync(root), []);
  assert.deepEqual(fs.readdirSync(parent), ['Hypexus-Bridge']);
});

test('chặn symlink và junction ở root, ancestor, project và thư mục xuất', t => {
  const parent = temp(t);
  const root = driveRoot(path.join(parent, 'Hypexus-Bridge'));
  const outside = path.join(parent, 'ngoài');
  const alias = path.join(root, 'alias');
  fs.mkdirSync(outside);
  linkDirectory(outside, alias);
  const file = path.join(outside, 'brief.md');
  fs.writeFileSync(file, 'Gốc');
  assert.throws(() => driveRoot(alias));
  assert.throws(() => driveRoot(path.join(alias, 'con')));
  assert.throws(() => directory(root, 'alias'));
  assert.throws(() => directory(alias, 'hoi'));
  assert.throws(() => publish(alias, 'brief.md', 'mới'));
  assert.equal(sameDrivePath(file, path.join(alias, 'brief.md')), false);
  assert.equal(sameDrivePath(alias, alias), false);
  assert.equal(sameDrivePath(alias, outside), false);
  assert.deepEqual(fs.readdirSync(outside), ['brief.md']);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Gốc');
});

test('từ chối đích xuất là liên kết, thư mục hoặc tệp có hardlink', t => {
  const parent = temp(t);
  const root = driveRoot(path.join(parent, 'Hypexus-Bridge'));
  const outside = path.join(parent, 'gốc.md');
  const target = path.join(root, 'brief.md');
  fs.writeFileSync(outside, 'Gốc');
  fs.linkSync(outside, target);
  assert.throws(() => publish(root, 'brief.md', 'mới'));
  fs.unlinkSync(target);
  if (process.platform !== 'win32') {
    fs.symlinkSync(outside, target);
    assert.throws(() => publish(root, 'brief.md', 'mới'));
    assert.equal(sameDrivePath(outside, target), false);
    fs.unlinkSync(target);
    fs.symlinkSync(path.join(parent, 'chưa có'), target);
    assert.throws(() => publish(root, 'brief.md', 'mới'));
    fs.unlinkSync(target);
  }
  fs.mkdirSync(target);
  assert.throws(() => publish(root, 'brief.md', 'mới'));
  assert.deepEqual(fs.readdirSync(root), ['brief.md']);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'Gốc');
});

test('lỗi ghi bỏ tệp tạm và giữ bản Markdown trước đó', t => {
  const root = driveRoot(path.join(temp(t), 'Hypexus-Bridge'));
  publish(root, 'brief.md', 'Bản trước');
  assert.throws(() => publish(root, 'brief.md', {}));
  assert.deepEqual(fs.readdirSync(root), ['brief.md']);
  assert.equal(fs.readFileSync(path.join(root, 'brief.md'), 'utf8'), 'Bản trước');
});
