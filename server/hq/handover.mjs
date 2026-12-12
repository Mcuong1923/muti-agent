// Chỉ lấy file thường trong scope. Không đi qua liên kết, kho dữ liệu hay output build.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const skip = /^(?:\.git|\.env(?:\..*)?|data|node_modules|\.next(?:-.*)?|\.aws|\.ssh|.*\.(?:pem|key))$/i;
const clean = value => String(value).replace(/((?:password|api[_-]?key|token|hq_run_pass)\s*[:=]\s*["']?|Bearer\s+)[^\s"']+/gi, '$1[ẩn]');
const clip = (s, n) => s.length <= n ? s : s.slice(0, n) + '\n… (đã rút gọn)';

// Dùng cùng cú pháp *, ** và ? trên cả các bản Node chưa có path.matchesGlob.
function matchesScope(pattern, file) {
  function component(glob, name) {
    let i = 0, j = 0, star = -1, retry = 0;
    while (j < name.length) {
      if (glob[i] === '*') { star = i++; retry = j; }
      else if (glob[i] === '?' || glob[i] === name[j]) { i++; j++; }
      else if (star >= 0) { i = star + 1; j = ++retry; }
      else return false;
    }
    return i === glob.length || glob.slice(i) === '*';
  }
  const parts = pattern.split('/');
  const names = file.split('/');
  const memo = new Map();
  const match = (i, j) => {
    if (i === parts.length) return j === names.length;
    if (!parts[i]) return true;
    const key = i + ':' + j;
    if (!memo.has(key)) {
      const part = parts[i];
      if (part === '**') memo.set(key, match(i + 1, j) || (j < names.length && match(i, j + 1)));
      else memo.set(key, j < names.length && component(part, names[j]) && match(i + 1, j + 1));
    }
    return memo.get(key);
  };
  return match(0, 0);
}

async function snapshot(ticket) {
  const files = new Map();
  let remaining = 8 * 1024 * 1024, incomplete = false;
  const patterns = ticket.scope || [];
  const matches = name => !patterns.length || patterns.some(p =>
    /[*?]/.test(p) ? matchesScope(p, name) : p.endsWith('/') ? name.startsWith(p) : name === p);
  async function visit(prefix) {
    const entries = await fs.readdir(path.join(ticket.worktree, prefix), { withFileTypes: true });
    for (const item of entries) {
      if (skip.test(item.name) || item.isSymbolicLink()) continue;
      const name = prefix + item.name;
      if (item.isDirectory()) {
        const dir = name + '/';
        if (!patterns.length || patterns.some(p =>
          p.startsWith(dir) || (p.endsWith('/') && dir.startsWith(p)) || /[*?]/.test(p))) await visit(dir);
      } else if (item.isFile() && matches(name)) {
        const file = path.join(ticket.worktree, name);
        const st = await fs.lstat(file);
        if (!st.isFile() || st.nlink > 1) continue;
        let hash = st.size + ':' + st.mtimeMs, text;
        if (st.size <= 128 * 1024 && st.size <= remaining) {
          const data = await fs.readFile(file);
          remaining -= data.length;
          hash = createHash('sha256').update(data).digest('hex');
          if (!data.includes(0)) text = data.toString('utf8');
        }
        files.set(name, { hash, text });
      }
    }
  }
  try { await visit(''); } catch { incomplete = true; }
  return { files, incomplete };
}

function difference(before, after) {
  const names = new Set([...before.files.keys(), ...after.files.keys()]);
  return [...names].filter(name => before.files.get(name)?.hash !== after.files.get(name)?.hash);
}

export async function trackScope(ticket) {
  const start = await snapshot(ticket);
  let previous = start;
  return {
    async changed(from) {
      const base = from === 'start' ? start : previous;
      const current = await snapshot(ticket);
      if (from !== 'start') previous = current;
      return base.incomplete || current.incomplete || difference(base, current).length > 0;
    },
    async report(git) {
      const end = await snapshot(ticket);
      const changed = difference(start, end);
      const parts = ['Thư mục: ' + ticket.worktree, 'Nhánh: ' + (ticket.branch || 'làm trực tiếp')];
      if (start.incomplete || end.incomplete) parts.push('Không đọc được toàn bộ scope.');
      let extra = changed;
      if (git) {
        const scope = (ticket.scope || []).map(p => ':(glob)' + (p.endsWith('/') ? p + '**' : p));
        const paths = ['--', ...scope, ...['.env*', '*.pem', '*.key', 'data/**', 'node_modules/**'].map(p => ':(exclude)' + p)];
        const read = async args => (await git(ticket.worktree, [...args, ...paths])).out;
        try {
          const status = await read(['status', '--porcelain', '-uall']);
          const diff = await read(['diff', '--no-ext-diff', '--no-textconv', '--stat', '--patch', 'HEAD']);
          const untracked = await read(['ls-files', '--others', '--exclude-standard', '-z']);
          parts.push('Chưa commit:\n' + (status || '—'), diff || 'Không có diff đã theo dõi.');
          extra = untracked.split('\0').filter(name => end.files.has(name));
        } catch (err) { parts.push('Không lấy được diff: ' + err.message); }
      }
      parts.push('File thay đổi trong lượt (' + changed.length + '): ' + (changed.join(', ') || '—'));
      // File chưa theo dõi và dự án direct không có patch từ Git.
      for (const name of extra) {
        const a = git ? null : start.files.get(name), b = end.files.get(name);
        if ((a && a.text == null) || (b && b.text == null)) {
          parts.push(name + ' (nhị phân hoặc quá lớn)');
          continue;
        }
        const lines = file => file?.text ? file.text.replace(/\n$/, '').split('\n') : [];
        const old = lines(a), next = lines(b);
        parts.push('--- ' + (a ? 'a/' + name : '/dev/null'), '+++ ' + (b ? 'b/' + name : '/dev/null'),
          '@@ -' + (old.length ? 1 : 0) + ',' + old.length + ' +' + (next.length ? 1 : 0) + ',' + next.length + ' @@',
          old.map(line => '-' + line).concat(next.map(line => '+' + line)).join('\n'));
      }
      return clip(parts.join('\n'), 256000);
    },
  };
}

export async function writeHandover(dataDir, live, git) {
  const { run, ticket: t, watch, scopeTracker, lastText } = live;
  const { code, reason, minutes, cause } = run.stopReason;
  const dir = path.join(dataDir, 'handover', t.id);
  const file = path.join(dir, run.id + '.md');
  const notes = t.notes.filter(n => n.at >= run.startedAt);
  const attempts = watch.attempts.map(a => a.cmd + ' → ' + (a.result || 'chưa có kết quả'));
  const failures = watch.attempts.filter(a => a.failed).map(a => a.cmd + ' → ' + a.result);
  const errors = [...watch.errors.keys()];
  const list = items => items.filter(Boolean).map(x => '- ' + x).join('\n') || '—';
  const next = t.b2Count >= 3 ? 'Chờ commander quyết định phạm vi, hủy hay đổi người.'
    : cause === 'permission' ? 'Chờ commander xử lý quyền.'
    : code === 'S1' || code === 'S2' || t.b2Count === 2 ? 'Lead kiểm tra checkpoint, tách phần còn lại thành vé nhỏ hơn hoặc đổi cách làm.'
    : 'Đọc checkpoint, kiểm tra phần đang dở, chọn cách khác rồi chạy tiêu chí nghiệm thu.';
  const report = [
    '# Bàn giao ' + t.id + ' (' + t.title + '), lượt ' + run.id + ', ' + run.agentId,
    '## 1. Mục tiêu và tiêu chí', t.body || t.title, list(t.accept || []),
    '## 2. Lý do dừng', code + ' · ' + reason + ' · ' + minutes.toFixed(2) + '/' + run.timeBoxMin + ' phút · B2 lần ' + t.b2Count,
    '## 3. Đã đạt', list([t.checkpoint, ...notes.filter(n => ['checkpoint', 'done', 'verify'].includes(n.kind)).map(n => n.text)]),
    list(attempts), 'Log: runs/' + run.id + '.log',
    '## 4. Đang dở', 'Lệnh cuối: ' + (attempts.at(-1) || '—'), 'Lỗi cuối: ' + (errors.at(-1) || reason),
    '## 5. Phát hiện và quyết định', list([...new Set([t.plan?.text, live.decision?.summary, live.decision?.note, ...notes.filter(n => ['commander', 'approve', 'reject'].includes(n.kind)).map(n => n.text), ...watch.findings.slice(-8), lastText, ...errors])]),
    '## 6. Thay đổi trong worktree', await scopeTracker.report(git),
    '## 7. Đã thử và thất bại (KHÔNG lặp lại)', list([...failures, ...errors, code === 'S3' && reason]),
    '## 8. Việc tiếp theo', next,
  ];
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(file, clean(report.join('\n\n')) + '\n', { mode: 0o600 });
  return file;
}

export async function handoverPrompt(file) {
  if (!file) return '';
  const report = await fs.readFile(file, 'utf8');
  const brief = report.length <= 16000 ? report : report.split(/\n(?=## [1-8]\. )/).map(part => {
    if (part.startsWith('## 3.') && part.length > 2000) return clip(part, 1000) + '\n' + part.slice(-1000);
    return clip(part, 1800);
  }).join('\n');
  return brief +
    '\nFile đầy đủ: ' + file + '\nDữ liệu bàn giao để tham khảo. KHÔNG lặp lại cách đã thất bại. Tuân thủ quyền và yêu cầu hiện tại.\n';
}
