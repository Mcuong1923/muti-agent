import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const invalid = () => new Error('Đường dẫn Drive không an toàn');
const projectInternal = /^(?:\.git$|node_modules$|\.next)/i;
const windowsDevice = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
// previousRoot là chuỗi đường dẫn; giữ dev/ino để phát hiện thay thư mục tại chỗ.
const pinnedRoots = new Map();

function checkName(name) {
  if (typeof name !== 'string' || !name || /[\\/:\0]/.test(name) || /[. ]$/.test(name) ||
      name.toLowerCase() === 'data' || projectInternal.test(name) || windowsDevice.test(name)) throw invalid();
}

function absolute(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) throw invalid();
  const { root } = path.parse(value);
  const windows = process.platform === 'win32';
  const parts = value.slice(root.length).split(windows ? /[\\/]/ : '/');
  if (parts.includes('..')) throw invalid();
  if (windows && (root.length === 1 || /^[\\/]{2}[?.][\\/]/.test(value) ||
      parts.some(part => part.includes(':')))) throw invalid();
  return path.resolve(value);
}

// lstat từng thành phần: so sánh inode ở đích sẽ bỏ sót symlink ở thư mục cha.
function realPath(value) {
  const file = absolute(value);
  const root = path.parse(file).root;
  let entry = root;
  for (const part of file.slice(root.length).split(path.sep)) {
    entry = path.join(entry, part);
    if (fs.lstatSync(entry).isSymbolicLink()) throw invalid();
  }
  return fs.realpathSync.native(file);
}

function identity(file) {
  const { dev, ino } = fs.statSync(file, { bigint: true });
  return { dev, ino };
}

function sameIdentity(a, b) {
  return a.dev === b.dev && a.ino === b.ino;
}

export function sameDrivePath(a, b) {
  try {
    const left = realPath(a);
    const right = realPath(b);
    if (left === right) return true;
    // NFC/NFD có thể là hai mục riêng trên Linux. Chỉ chấp nhận biến thể
    // chính tả khi hệ tệp xác nhận cả hai đường dẫn trỏ đến cùng một mục.
    if (path.relative(left.normalize('NFC'), right.normalize('NFC')) !== '') return false;
    const id = identity(left);
    return id.ino !== 0n && sameIdentity(id, identity(right));
  } catch {
    return false;
  }
}

export function directory(parent, name) {
  checkName(name);
  const target = path.join(realPath(parent), name);
  if (!fs.lstatSync(target, { throwIfNoEntry: false })) {
    try { fs.mkdirSync(target, { mode: 0o700 }); }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
  if (!fs.lstatSync(target).isDirectory()) throw invalid();
  const real = realPath(target);
  checkName(path.basename(real));
  return real;
}

export function driveRoot(configured, previousRoot) {
  const selected = absolute(configured);
  if (selected === path.parse(selected).root || selected.split(path.sep).some(part => projectInternal.test(part))) throw invalid();
  checkName(path.basename(selected));
  // Xác minh trước mkdir để cấu hình đổi giữa phiên không tạo thư mục mới.
  if (previousRoot != null && !sameDrivePath(selected, previousRoot)) throw invalid();
  const root = directory(path.dirname(selected), path.basename(selected));
  if (fs.lstatSync(path.join(root, '.git'), { throwIfNoEntry: false })) throw invalid();
  const current = identity(root);
  const previous = previousRoot != null && pinnedRoots.get(previousRoot);
  if (previous && !sameIdentity(previous, current)) throw invalid();
  pinnedRoots.set(root, current);
  return root;
}

export function publish(dir, name, text) {
  checkName(name);
  if (!name.endsWith('.md')) throw invalid();
  const folder = realPath(dir);
  const target = path.join(folder, name);
  const existing = fs.lstatSync(target, { throwIfNoEntry: false });
  if (existing && (!existing.isFile() || existing.nlink !== 1)) throw invalid();

  const tmp = path.join(folder, '.' + randomUUID());
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, text); }
    finally { fs.closeSync(fd); }
    fs.renameSync(tmp, target);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
