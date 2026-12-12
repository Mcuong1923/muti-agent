// CI do server điều khiển: gom merge, quét toàn bộ diff và chỉ push ref CI đã cho phép.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { hasOAuthCredential, redact } from '../redact.mjs';

const BRANCH = 'hq/integration';
const SHA = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const SECRET = /AIza[\w-]{20,}|sk-[\w-]{16,}|gh[opsu]_[\w]{16,}|-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|AKIA[A-Z0-9]{16}/;
// Hai dòng fixture T-105 cũ chỉ chứa marker PEM, không có khóa. Chúng vẫn có
// trong lịch sử: chỉ miễn đúng nội dung dòng này, không miễn file/thư mục test.
const INERT_FIXTURE_LINES = new Set([
  '49fc402e038e7e86f0efdf8d77a77cfc4099bac7705ffda0b27bdbe30d5964f0',
  'b333ea4ae198d089651eba5cd650290fb1fa606cb1c713af8e6845dc67649dee',
]);

// Các fixture tổng hợp đã xuất hiện trong lịch sử trước khi chuyển sang sinh
// khi chạy. Chỉ nhận đúng dòng trong hunk của tệp đã duyệt. Hai mẫu T-184
// chỉ hợp lệ ở phía bị xóa, không cho phép đưa trở lại.
const OLD_TEST_LINES = new Map([
  ['test/hq-drive-filter.test.mjs', new Set([
    '3cbc9702561377ef67e3a46e398bea4aeaffdc59febacc5ea52259c0e65dd4fa',
    '68254887f35f43bce791d59fe48f15d2cbeda2bbbffd61b7e083b2e640e17f01',
    'cd1ebab9c1efe617c732d316c8e781040269baa726d81fb9dcebde8dfe83518b',
    'd4280f18155aa02ccfd5ec2a430bb5fcab2dc38a4c4f888a1765c63bdad5919f',
    'e9ee07241d91e70c546a7da19d108a72179cfb64a71b9f0423a2e727e54af0b4',
  ])],
  ['tests/unit/redact.test.mjs', new Set([
    '68519818e393c3fe689c4fbcfe5cdd2e54473203da883306397f7029ae2506cb',
    'daa1d3f9fe55243bcca99bd15bd57d812a31d78f0efad551ee314429487e09ca',
  ])],
]);

export function allowedCIRef(branch) {
  return branch === BRANCH || /^hq\/ci\/[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(branch) &&
    !branch.includes('..') && !branch.includes('//') && !branch.endsWith('/') && !branch.endsWith('.lock');
}

export function scanCIDiff(files, diff) {
  const blocked = files.some((file) => /(^|\/)data(\/|$)|(^|\/)\.env(?:[./]|$)/i.test(file.replaceAll('\\', '/')));
  const digest = value => createHash('sha256').update(value).digest('hex');
  const paths = new Set(files);
  let file = '', hunk = false;
  const content = String(diff).split(/\r?\n/).filter((line) => {
    if (line.startsWith('diff --git ') || line.startsWith('commit ')) {
      const match = /^diff --git a\/(\S+) b\/\1$/.exec(line);
      file = match && paths.has(match[1]) && OLD_TEST_LINES.has(match[1]) ? match[1] : '';
      hunk = false;
    } else if (file && line.startsWith('@@ ')) hunk = true;
    if (!SECRET.test(line)) return true;
    if (INERT_FIXTURE_LINES.has(digest(line))) return false;
    if (!/^[+ -]/.test(line)) return true;
    const hash = digest(line.slice(1));
    if (INERT_FIXTURE_LINES.has(hash)) return false;
    if (!hunk || (file === 'tests/unit/redact.test.mjs' && line[0] !== '-')) return true;
    return !OLD_TEST_LINES.get(file).has(hash);
  }).join('\n');
  // Không đưa dòng chứa bí mật vào log/tin nhắn.
  return blocked ? 'Diff có đường dẫn data/ hoặc .env' : SECRET.test(content) || hasOAuthCredential(content) ? 'Diff có dấu hiệu bí mật' : '';
}

function runCommand(file, args, { cwd, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { cwd, encoding: 'utf8', timeout: 120_000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, out, stderr) => {
      // Lỗi git/gh có thể chứa remote hoặc dòng log có bí mật: không truyền nguyên văn ra ngoài.
      if (err) reject(new Error(`${file}: lệnh CI thất bại (${typeof err.code === 'number' ? err.code : 'không chạy được'})`));
      else resolve({ out, err: stderr, code: 0 });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
  });
}

function githubRepo(url) {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url.trim());
  return match?.[1] || '';
}
function safeLog(text) {
  return redact(String(text).replace(/AIza[\w-]+|sk-[\w-]+|gh[opsu]_[\w]+|AKIA[A-Z0-9]+/g, '[đã ẩn]')
    .replace(/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g, '[đã ẩn khóa riêng]'));
}

const CI_TEST_FILE = /(?:^|[\s/\\('"`[\]])((?:tests?|__tests__)(?:[\\/][A-Za-z0-9._-]+)+\.(?:[cm]?[jt]sx?))(?=$|[:)\s'"`\]\r\n,])/g;
function extractTestFilesFromLine(line) {
  const files = [];
  CI_TEST_FILE.lastIndex = 0;
  for (let m; (m = CI_TEST_FILE.exec(line));) {
    const before = line.slice(0, m.index + 1);
    if (/(?:^|[\s/\\('"`[\]])node_modules[\\/][^)\s'"`\]\r\n]*$/i.test(before)) continue;
    const rel = m[1].replaceAll('\\', '/');
    const parts = rel.split('/');
    if (parts.some((seg) => !seg || seg === '.' || seg === '..' || seg.includes('**'))) continue;
    files.push(rel);
  }
  return files;
}
function extractCITestScope(logs) {
  const priority = new Set();
  let tapState = 'none';
  let lastSubtestFiles = [];
  for (const line of String(logs || '').split(/\r?\n/)) {
    const raw = line.includes('\t') ? line.slice(line.lastIndexOf('\t') + 1) : line;
    const trimmed = raw.trim().replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+/, '');
    if (!trimmed) continue;
    if (/^(?:✔|✓|PASS\b)/.test(trimmed)) { lastSubtestFiles = []; continue; }
    if (/^ok\s+\d+\b/.test(trimmed)) { tapState = 'ok'; lastSubtestFiles = []; continue; }
    if (/^not ok\s+\d+\b/.test(trimmed)) {
      tapState = 'fail';
      for (const f of lastSubtestFiles) priority.add(f);
      lastSubtestFiles = [];
      for (const f of extractTestFilesFromLine(trimmed)) priority.add(f);
      continue;
    }
    if (/^#\s*Subtest:/i.test(trimmed)) {
      tapState = 'none';
      lastSubtestFiles = extractTestFilesFromLine(trimmed);
      continue;
    }
    if (trimmed === '...') { tapState = 'none'; lastSubtestFiles = []; continue; }
    if (tapState === 'ok') continue;
    if (/^(?:#|[$>+]\s|Run\s|(?:node|npm|npx|pnpm|yarn)\s)/i.test(trimmed)) continue;
    const isFailureLine = tapState === 'fail' ||
      /^(?:at\s+|location:\s*|test at\s+|✖|×|✗|FAIL\b|\d+\)\s)/i.test(trimmed) ||
      trimmed.includes('›');
    if (!isFailureLine) continue;
    for (const f of extractTestFilesFromLine(trimmed)) priority.add(f);
  }
  return priority.size ? [...priority].slice(0, 20) : ['test/', '.github/'];
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function hasSha(text, sha) {
  const full = String(sha || '').trim().toLowerCase();
  if (!full) return false;
  for (const m of text.matchAll(/(?<![a-z0-9])([a-f0-9]{7,64})(?![a-z0-9])/gi)) {
    const token = m[1].toLowerCase();
    if (token === full || (token.length <= full.length && full.startsWith(token))) return true;
  }
  return false;
}
function hasRunUrl(text, runUrl) {
  const url = String(runUrl || '').trim().replace(/\/+$/, '');
  if (!url) return false;
  return new RegExp(`(?<![A-Za-z0-9_/-])${escapeRegExp(url)}(?![A-Za-z0-9_-])`).test(text);
}
function hasRunId(text, runId, runUrl) {
  const id = String(runId ?? '').trim() || /\/actions\/runs\/(\d+)(?![0-9])/.exec(String(runUrl || ''))?.[1] || '';
  if (!/^\d+$/.test(id)) return false;
  return new RegExp(`(?:\\bci\\s+run\\s+#?|\\/actions\\/runs\\/)${id}(?![0-9])`, 'i').test(text);
}
const FIX_CI_TITLE = /(?<![\p{L}\p{N}_])sửa\s+ci(?![\p{L}\p{N}_])/iu;
function findOpenCITicket(store, projectId, sha, runUrl, runId) {
  const open = (store.db?.tickets || []).filter(
    (t) => t && t.projectId === projectId && t.status !== 'done' && t.status !== 'cancelled',
  );
  const textOf = (t) => `${t.title || ''}\n${t.body || ''}`;
  return open.find((t) => {
    const text = textOf(t);
    return hasSha(text, sha) || hasRunUrl(text, runUrl) || hasRunId(text, runId, runUrl);
  }) || open.find((t) => FIX_CI_TITLE.test(String(t.title || '').normalize('NFC'))) || null;
}

export function createCI({ store, note = () => {}, notifyCommander = () => {}, createTicket = () => {},
  run = runCommand, debounceMs = 180_000, pollMs = 15_000 } = {}) {
  const jobs = new Map();
  let stopped = false;
  const projectOf = (id) => store.project?.(id) || store.db.projects.find((p) => p.id === id);
  const enabled = (p) => store.db.settings.ciAutoPush !== false && p.ciAutoPush !== false && p.workMode !== 'direct';
  const save = (p, patch) => { p.ci = { ...p.ci, ...patch, updatedAt: new Date().toISOString() }; store.save(); };
  const command = async (p, file, args, input) => {
    const result = await run(file, args, { cwd: p.repoPath, input });
    if (result?.code && result.code !== 0) throw new Error(`${file}: lệnh CI thất bại (${result.code})`);
    return String(typeof result === 'string' ? result : result?.out ?? '').trimEnd();
  };
  const timer = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; };
  const inform = (t, text, kind = 'info') => { if (t) note(t, 'hệ thống', text, kind); store.save(); };
  function jobFor(id) {
    if (!jobs.has(id)) jobs.set(id, { timer: null, poll: null, polling: false, running: false, pending: [], watches: new Map(), failedRuns: new Set() });
    return jobs.get(id);
  }
  function schedulePoll(p, job) {
    if (!stopped && !job.poll && !job.polling && job.watches.size) job.poll = timer(() => poll(p, job), pollMs);
  }
  async function poll(p, job) {
    job.poll = null;
    if (stopped || job.polling) return;
    job.polling = true;
    try { await pollRuns(p, job); }
    finally { job.polling = false; schedulePoll(p, job); }
  }
  async function pollRuns(p, job) {
    for (const [sha, watch] of job.watches) {
      try {
        const list = JSON.parse(await command(p, 'gh', ['run', 'list', '--repo', watch.repo, '--branch', BRANCH,
          '--commit', sha, '--workflow', 'ci.yml', '--limit', '20', '--json', 'databaseId,status,conclusion,headSha,url']));
        if (stopped) return;
        if (!Array.isArray(list)) throw new Error('Kết quả GitHub không hợp lệ');
        const current = list.filter((r) => r.headSha === sha).sort((a, b) => b.databaseId - a.databaseId)[0];
        if (!current) { if (p.ci?.sha === sha) save(p, { state: 'waiting' }); continue; }
        if (p.ci?.sha === sha) save(p, { state: current.status === 'completed' ? current.conclusion : 'running', runId: current.databaseId, url: current.url });
        if (current.status !== 'completed') continue;
        // Lấy kết quả bằng view để xác nhận run (không suy ra xanh từ một job trong matrix).
        const view = JSON.parse(await command(p, 'gh', ['run', 'view', String(current.databaseId), '--repo', watch.repo,
          '--json', 'status,conclusion,headSha,url']));
        if (stopped) return;
        if (view.headSha !== sha || view.status !== 'completed') continue;
        if (view.conclusion === 'success') {
          const parent = watch.ticket.parentId && store.ticket?.(watch.ticket.parentId);
          inform(parent || watch.ticket, `CI xanh: ${sha.slice(0, 12)} ${view.url || current.url || ''}`);
        } else if (view.conclusion === 'failure' || view.conclusion === 'timed_out' || view.conclusion === 'startup_failure') {
          const runKey = `${watch.repo}\0${current.databaseId}`;
          if (!job.failedRuns.has(runKey)) {
            let logs = 'Không đọc được log lỗi';
            try { logs = safeLog(await command(p, 'gh', ['run', 'view', String(current.databaseId), '--repo', watch.repo, '--log-failed'])); } catch { /* vé sửa vẫn có bằng chứng run */ }
            const summary = (logs.split(/\r?\n/).filter((line) => /error|fail|not ok|exception|×/i.test(line)).slice(-30).join('\n') || logs.slice(-3000)).slice(0, 6000);
            const runUrl = view.url || current.url || '';
            const existing = findOpenCITicket(store, p.id, sha, runUrl, current.databaseId);
            if (existing) {
              inform(existing, `CI đỏ trên ${BRANCH}, SHA ${sha.slice(0, 12)} (sau ${watch.ticket.id})${runUrl ? ` ${runUrl}` : ''}\n${summary}`, 'error');
              job.failedRuns.add(runKey);
            } else {
              await createTicket({ projectId: p.id, title: `Sửa CI sau ${watch.ticket.id}`, createdBy: 'hệ thống',
                skill: 'ci', parentId: watch.ticket.parentId || null,
                scope: extractCITestScope(logs), accept: ['node --test test/*.test.mjs tests/unit/*.test.mjs', 'npx eslint .'],
                body: `CI đỏ trên ${BRANCH}, SHA ${sha}.\n${runUrl}\n\n${summary}` });
              // Đánh dấu ngay sau khi tạo thành công, trước các ghi chú có thể lỗi và khiến poll thử lại.
              job.failedRuns.add(runKey);
              inform(watch.ticket, `CI đỏ: đã tạo vé sửa cho bản ${sha.slice(0, 12)}`, 'error');
            }
          }
        } else inform(watch.ticket, `CI kết thúc: ${view.conclusion}; chưa xác nhận xanh.`, 'warning');
        if (p.ci?.sha === sha) save(p, { state: view.conclusion });
        job.watches.delete(sha);
      } catch {
        if (p.ci?.sha === sha) save(p, { state: 'monitor-error', error: 'Không đọc được GitHub Actions; sẽ thử lại' });
      }
    }
  }
  async function push(p, job) {
    job.timer = null;
    if (stopped || job.running) return;
    const batch = job.pending.splice(0), ticket = batch.at(-1);
    if (!ticket) return;
    if (!enabled(p)) { save(p, { state: 'disabled' }); return; }
    job.running = true;
    try {
      const urls = (await command(p, 'git', ['remote', 'get-url', '--push', '--all', 'origin'])).split(/\r?\n/);
      const repo = urls.length === 1 && githubRepo(urls[0]);
      if (!repo) { save(p, { state: 'disabled', error: 'Cần một remote push origin GitHub' }); return; }
      const sha = await command(p, 'git', ['rev-parse', '--verify', `refs/heads/${BRANCH}`]);
      if (!SHA.test(sha) || !allowedCIRef(BRANCH)) throw new Error('Ref CI không hợp lệ');
      const remote = await command(p, 'git', ['ls-remote', 'origin', `refs/heads/${BRANCH}`]);
      const base = remote ? remote.split(/\s+/)[0] : await command(p, 'git', ['hash-object', '-t', 'tree', '--stdin'], '');
      if (!SHA.test(base)) throw new Error('Không xác định được bản origin để quét');
      const files = (await command(p, 'git', ['diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z', base, sha, '--'])).split('\0').filter(Boolean);
      const diff = await command(p, 'git', ['diff', '--no-ext-diff', '--no-textconv', '--binary', base, sha, '--']);
      // Quét từng commit được đẩy: bí mật có thể đã bị xóa khỏi diff cuối nhưng vẫn còn trong lịch sử.
      const range = remote ? `${base}..${sha}` : sha;
      const historyFiles = (await command(p, 'git', ['log', '--format=', '--name-only', '--diff-merges=first-parent', '-z', range, '--'])).split(/[\0\r\n]/).filter(Boolean);
      const history = await command(p, 'git', ['log', '--format=medium', '--patch', '--diff-merges=first-parent', '--no-ext-diff', '--no-textconv', '--binary', range, '--']);
      const reason = scanCIDiff([...files, ...historyFiles], diff + '\n' + history);
      if (reason) throw new Error(reason);
      if (stopped || !enabled(p)) { save(p, { state: 'disabled' }); return; }
      // Push đúng SHA đã quét, không ref động, không force, không main, không tùy chọn từ ticket.
      await command(p, 'git', ['-c', 'push.followTags=false', 'push', '--no-follow-tags', 'origin', `${sha}:refs/heads/${BRANCH}`]);
      save(p, { state: 'waiting', sha, ticket: ticket.id, branch: BRANCH, error: '' });
      job.watches.set(sha, { ticket, repo });
      if (!job.poll) schedulePoll(p, job);
      inform(ticket, `Server đã push CI ${BRANCH} (${sha.slice(0, 12)}), chờ GitHub Actions`);
    } catch (err) {
      const reason = ['Diff có đường dẫn data/ hoặc .env', 'Diff có dấu hiệu bí mật', 'Ref CI không hợp lệ', 'Không xác định được bản origin để quét'].includes(err.message) ? err.message : 'Không thể quét hoặc push CI; đã chặn';
      save(p, { state: 'blocked', error: reason });
      inform(ticket, `Chặn CI: ${reason}`, 'error');
      notifyCommander(ticket, `Chặn CI của ${p.name || p.id}: ${reason}`);
    } finally {
      job.running = false;
      if (!stopped && job.pending.length && !job.timer) job.timer = timer(() => push(p, job), debounceMs);
    }
  }
  return {
    merged(ticket) {
      const p = projectOf(ticket.projectId);
      if (stopped || !p || !ticket.merged || !p.repoPath || p.workMode === 'direct') return { queued: false };
      if (!enabled(p)) { save(p, { state: 'disabled' }); return { queued: false }; }
      const job = jobFor(p.id);
      job.pending.push(ticket);
      save(p, { state: 'queued', ticket: ticket.id, sha: '', runId: null, url: '', error: '' });
      // Cửa sổ cố định: nhiều merge liên tục không hoãn push vô hạn.
      if (!job.timer && !job.running) job.timer = timer(() => push(p, job), debounceMs);
      return { queued: true };
    },
    status(projectId) {
      const p = projectOf(projectId);
      return p ? { projectId, branch: BRANCH, autoPush: enabled(p), state: 'idle', ...p.ci } : null;
    },
    stop() { stopped = true; for (const job of jobs.values()) { clearTimeout(job.timer); clearTimeout(job.poll); } },
  };
}
