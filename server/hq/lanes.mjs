import fs from 'node:fs';
import path from 'node:path';
import { existingRealPath } from './git.mjs';

const fold = (s) => s.normalize('NFKC').toUpperCase().normalize('NFC');

function normalizeRoot(value, platform) {
  const raw = String(value);
  if (platform === 'win32') {
    const cleaned = raw
      .replace(/^\\\\\?\\UNC\\/i, '\\\\')
      .replace(/^\\\\\?\\(?=[A-Za-z]:[\\/])/, '');
    return fold(path.win32.resolve(cleaned));
  }
  return fold(path.posix.resolve(raw));
}

function relatedPathNames(a, b, platform) {
  const sep = platform === 'win32' ? '\\' : '/';
  const x = normalizeRoot(a, platform), y = normalizeRoot(b, platform);
  const withSep = (p) => (p.endsWith(sep) ? p : p + sep);
  return x === y || x.startsWith(withSep(y)) || y.startsWith(withSep(x));
}

export function relatedRoots(a, b, platform = process.platform, fsImpl = fs) {
  if (relatedPathNames(a, b, platform)) return true;
  // Gốc đã lưu của dự án hoặc khóa recovery có thể là junction hay tên 8.3.
  try {
    return relatedPathNames(existingRealPath(a, platform, fsImpl), existingRealPath(b, platform, fsImpl), platform);
  } catch (err) {
    // Gốc chưa tồn tại chỉ so theo tên. Nếu mất quyền đọc, giữ khóa đang có.
    return err.code !== 'ENOENT' && err.code !== 'ENOTDIR';
  }
}

export function normalizeScope(root, value = []) {
  if (!Array.isArray(value) || value.length > 64) throw new Error('Scope phải là mảng tối đa 64 đường dẫn');
  const result = new Map();
  for (const item of value) {
    if (typeof item !== 'string' || /[*?+@!]\(/.test(item) || !item.trim() || item.length > 512 ||
        /[\\:[\]{}!]/u.test(item) || [...item].some((ch) => ch.charCodeAt(0) < 32)) throw new Error('Đường dẫn scope không hợp lệ');
    const parts = item.replace(/\/$/, '').split('/');
    let dir = root;
    for (const part of parts) {
      const normalized = fold(part);
      if (!part || ['.', '..'].includes(normalized) || normalized.includes('/') || normalized.includes('\\') ||
          (part.includes('**') && part !== '**')) throw new Error('Scope cần đường dẫn tương đối hoặc glob hợp lệ');
      if (dir && !/[*?]/.test(part)) {
        dir = path.join(dir, part);
        const st = fs.lstatSync(dir, { throwIfNoEntry: false });
        if (st?.isSymbolicLink() || (st?.isFile() && st.nlink > 1)) throw new Error('Scope chứa liên kết');
      } else dir = '';
    }
    result.set(fold(item), item);
  }
  return [...result.values()];
}

// Giữ quy tắc /i của matchesGlob: ? ăn một đơn vị UTF-16, K* không khớp K.txt.
function globUpper(ch) {
  const upper = ch.toUpperCase();
  return upper.length === 1 && !(ch > '\x7f' && upper <= '\x7f') ? upper : ch;
}

export function matchesComponent(glob, name, ignoreCase = false) {
  if (!/[*?]/.test(glob)) return glob === name;
  if (ignoreCase) {
    glob = glob.replace(/./g, globUpper);
    name = name.replace(/./g, globUpper);
  }
  let i = 0, j = 0, star = -1, retry = 0;
  while (j < name.length) {
    if (glob[i] === '*') { star = i++; retry = j; }
    else if (glob[i] === '?' || glob[i] === name[j]) { i++; j++; }
    else if (star >= 0) { i = star + 1; j = ++retry; }
    else return false;
  }
  return i === glob.length || glob.slice(i) === '*';
}

const caseInsensitiveGlob = process.platform === 'darwin' || process.platform === 'win32';

// Scope thư mục bao các con. Chỉ đi từ mẫu xuống file, không dùng phép
// giao scope hai chiều của khóa làn (vốn cũng cho phép khớp thư mục cha).
export function inScope(parts, patterns) {
  return patterns.some(pattern => {
    let ends = new Set([0]);
    for (const segment of pattern.replace(/\/$/, '').split('/')) {
      if (!ends.size) return false;
      if (segment === '**') {
        for (let i = Math.min(...ends); i <= parts.length; i++) ends.add(i);
      } else {
        const next = new Set();
        for (const i of ends) {
          if (i < parts.length && matchesComponent(segment, parts[i], caseInsensitiveGlob)) next.add(i + 1);
        }
        ends = next;
      }
    }
    return ends.size > 0;
  });
}

// Giao của hai máy trạng thái. Dấu sao có một bước rỗng hoặc tiêu thụ một
// phần tử rồi lặp lại. Ở cấp đường dẫn, tiền tố cũng va chạm (file/thư mục).
function intersect(a, b, star, compatible, prefix, budget) {
  const queue = [[0, 0]], seen = new Set();
  while (queue.length) {
    if (--budget.left < 0) return true;
    const [i, j] = queue.pop();
    const key = i * (b.length + 1) + j;
    if (seen.has(key)) continue;
    seen.add(key);
    if (i === a.length && j === b.length) return true;
    if (prefix && (i === a.length || j === b.length)) return true;
    const x = a[i], y = b[j];
    if (x === star) queue.push([i + 1, j]);
    if (y === star) queue.push([i, j + 1]);
    if (x !== undefined && y !== undefined && (x === star || y === star || compatible(x, y))) {
      queue.push([i + Number(x !== star), j + Number(y !== star)]);
    }
  }
  return false;
}

export function scopesOverlap(a, b) {
  if (!a?.length || !b?.length) return true;
  const budget = { left: 20000 };
  const segments = (s) => s.replace(/\/$/, '').split('/');
  const chars = (x, y) => x === '?' || y === '?' || x === y;
  const component = (x, y) => {
    // Chuẩn hóa và gấp chữ Unicode có thể đổi số ký tự mà ? tiêu thụ (ß → SS).
    if (/[*?]/.test(x + y) && [...x, ...y].some((ch) => ch.codePointAt(0) > 127)) return true;
    return intersect([...fold(x)], [...fold(y)], '*', chars, false, budget);
  };
  return a.some((x) => b.some((y) => intersect(segments(x), segments(y), '**', component, true, budget)));
}

// Chỉ kiểm tra alias hiện hữu. Phép giao scope vẫn tính cả các đường dẫn chưa tồn tại.
export function reservationScope(root, scope) {
  let remaining = 2048;
  function safe(dir) {
    if (--remaining < 0) return false;
    const st = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!st) return true;
    if (st.isSymbolicLink() || (st.isFile() && st.nlink > 1)) return false;
    if (!st.isDirectory()) return true;
    const entries = fs.opendirSync(dir);
    try {
      let entry;
      while ((entry = entries.readSync())) if (!safe(path.join(dir, entry.name))) return false;
    } finally { entries.closeSync(); }
    return true;
  }
  for (const pattern of scope) {
    const parts = pattern.split('/');
    const wildcard = parts.findIndex((p) => /[*?]/.test(p));
    const prefix = wildcard < 0 ? parts : parts.slice(0, wildcard);
    if (!safe(path.join(root, ...prefix))) return [];
  }
  return scope;
}
