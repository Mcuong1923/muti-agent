// Adapter cho 3 loại agent CLI: Claude Code, Codex, Antigravity (agy).
// Cách gọi headless của từng CLI lấy từ Paperclip (claude/codex) và Cezar (agy, stream-json qua stdin).
// Mỗi adapter: tìm file chạy, dựng tham số, và đọc output JSONL thành các sự kiện chung:
//   { t: 'session', id } | { t: 'text', text } | { t: 'tool', name, input } | { t: 'toolDone', name } | { t: 'result', ok, text, cost }
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { OUT_PCT } from './budget.mjs';
import { prepareCommand } from './process.mjs';
import { resolveEffort, ROLES } from './roles.mjs';
import { isQuotaError } from './watchdog.mjs';

const execFileAsync = promisify(execFile);

/** Claude Code đi kèm app Claude desktop: ~/Library/Application Support/Claude/claude-code/<version>/<hash>/claude.app */
function claudeFromDesktop(home) {
  const root = path.join(home, 'Library/Application Support/Claude/claude-code');
  let versions = [];
  try { versions = fs.readdirSync(root).filter((v) => /^\d/.test(v)); } catch { return ''; }
  versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const v of versions) {
    let hashes = [];
    try { hashes = fs.readdirSync(path.join(root, v)); } catch { continue; }
    for (const h of hashes) {
      const bin = path.join(root, v, h, 'claude.app/Contents/MacOS/claude');
      if (fs.existsSync(bin)) return bin;
    }
  }
  return '';
}

/** Các bản Codex đi kèm extension VS Code/Cursor (thường mới hơn bản trong app ChatGPT) */
function codexFromExtensions(home, exe) {
  const found = [];
  for (const root of ['.vscode/extensions', '.vscode-insiders/extensions', '.cursor/extensions', '.windsurf/extensions']) {
    const base = path.join(home, root);
    let dirs = [];
    try { dirs = fs.readdirSync(base).filter((d) => d.startsWith('openai.chatgpt-')); } catch { continue; }
    for (const d of dirs) {
      const bin = path.join(base, d, 'bin');
      let bins = [];
      try { bins = fs.readdirSync(bin); } catch { continue; }
      for (const b of bins) found.push(path.join(bin, b, exe));
    }
  }
  return found;
}

/** "codex-cli 0.177.1" → [0,177,1,1]; bản alpha/beta xếp sau bản chính thức cùng số */
export function cliVersion(text) {
  const m = /(\d+)\.(\d+)\.(\d+)(-[\w.]+)?/.exec(String(text || ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? 0 : 1] : [0, 0, 0, 0];
}
const newer = (a, b) => { for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };

function newestBin(paths, probe) {
  let best = '', bestVersion = null;
  for (const p of new Set(paths)) {
    let version;
    try { version = cliVersion(probe(p, ['--version'])); } catch { continue; }
    if (!bestVersion || newer(version, bestVersion)) { best = p; bestVersion = version; }
  }
  return best;
}

const POSIX_CANDIDATES = {
  claude: home => [path.join(home, '.local/bin/claude'), path.join(home, '.claude/local/claude'), '/opt/homebrew/bin/claude', claudeFromDesktop(home)],
  codex: home => ['/opt/homebrew/bin/codex', '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex', '/Applications/Codex.app/Contents/Resources/codex', ...codexFromExtensions(home, 'codex')],
  agy: home => [path.join(home, '.gemini/bin/agy'), path.join(home, '.local/bin/agy'), '/opt/homebrew/bin/agy', path.join(home, '.antigravity/bin/agy')],
};

const WINDOWS_PROGRAMS = {
  claude: ['Claude', 'Claude Code', 'ClaudeCode'],
  codex: ['Codex'],
  agy: ['Antigravity', 'Antigravity CLI'],
};

function windowsCandidates(kind, home, env) {
  const npm = path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm');
  const programs = path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs');
  const dirs = [npm, ...WINDOWS_PROGRAMS[kind].flatMap(app => [path.join(programs, app), path.join(programs, app, 'bin')])];
  if (kind === 'agy') dirs.push(path.join(home, '.gemini', 'bin'), path.join(home, '.antigravity', 'bin'));
  dirs.push(path.join(home, '.local', 'bin'));
  if (kind === 'claude') dirs.push(path.join(home, '.claude', 'local'));
  const found = dirs.flatMap(dir => [path.join(dir, `${kind}.exe`), path.join(dir, `${kind}.cmd`)]);
  if (kind === 'agy') found.push(path.join(home, '.gemini', 'bin', 'agy'));
  if (kind === 'codex') found.push(...codexFromExtensions(home, 'codex.exe'));
  return found;
}

function isFile(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

export function createCliDiscovery({ platform = process.platform, env = process.env, home = os.homedir(), execSync = execFileSync } = {}) {
  const windows = platform === 'win32';
  const processOptions = { encoding: 'utf8', env, ...(windows && { windowsHide: true }) };
  const cache = new Map();
  // Model Antigravity phụ thuộc tài khoản đăng nhập, giữ danh sách trong 10 phút.
  const agyModels = { list: [], at: 0, loading: false };

  function probe(file, args) {
    const cmd = prepareCommand(file, args, { platform, env });
    return execSync(cmd.file, cmd.args, { ...processOptions, ...cmd.options, timeout: 5000 });
  }

  function onPath(kind) {
    try {
      if (!windows) {
        // PATH của shell đăng nhập (app mở từ Dock không có PATH đầy đủ).
        return [probe('/bin/zsh', ['-lc', `command -v ${kind}`]).trim()];
      }
      const where = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe');
      // Chỉ dò PATH, tránh tự động chọn tệp CLI từ thư mục làm việc.
      return probe(where, [`$PATH:${kind}`]).split(/\r?\n/).map(line => line.trim())
        .filter(file => /\.(exe|cmd)$/i.test(file));
    } catch { return []; }
  }

  function resolveBin(kind, settings = {}) {
    const custom = settings.bins?.[kind];
    if (custom) return fs.existsSync(custom) ? custom : '';
    if (!Object.hasOwn(POSIX_CANDIDATES, kind)) return '';
    const exists = windows ? isFile : fs.existsSync;
    const cached = cache.get(kind);
    if (cached !== undefined && (!cached || exists(cached))) return cached;
    const fallbacks = windows ? windowsCandidates(kind, home, env) : POSIX_CANDIDATES[kind](home);
    const candidates = [...onPath(kind), ...fallbacks].filter(file => file && exists(file));
    // Model mới cần Codex mới, nên so phiên bản thực từ mọi vị trí cài đặt.
    const found = kind === 'codex' ? newestBin(candidates, probe) : candidates[0] || '';
    cache.set(kind, found);
    return found;
  }

  function clearBinCache() {
    cache.clear();
    agyModels.at = 0;
  }

  async function refreshAgyModels(bin, onUpdate) {
    let list = [];
    try {
      const cmd = prepareCommand(bin, ['models'], { platform, env });
      const { stdout } = await execFileAsync(cmd.file, cmd.args, { ...processOptions, ...cmd.options, timeout: 30_000 });
      list = parseAgyModels(stdout);
    } catch { /* Giữ danh sách trước đó nếu CLI hoặc shim không chạy được. */ }
    agyModels.at = Date.now();
    agyModels.loading = false;
    if (list.length && JSON.stringify(list) !== JSON.stringify(agyModels.list)) {
      agyModels.list = list;
      onUpdate();
    }
  }

  function antigravityModels(settings = {}, onUpdate = () => {}) {
    const bin = resolveBin('agy', settings);
    if (bin && !agyModels.loading && Date.now() - agyModels.at > 10 * 60_000) {
      agyModels.loading = true;
      void refreshAgyModels(bin, onUpdate);
    }
    return agyModels.list;
  }

  return { resolveBin, clearBinCache, antigravityModels };
}

export const { resolveBin, clearBinCache, antigravityModels } = createCliDiscovery();

/** Đọc dòng "id<TAB>tên" của `agy models` thành danh sách gợi ý model */
export function parseAgyModels(out) {
  const seen = new Set();
  return String(out || '').split('\n').map((line) => line.trim().split('\t'))
    .filter(([id, label]) => id && label && /^[\w.:-]+$/.test(id) && !seen.has(id) && seen.add(id))
    .map(([id, label]) => ({ id, label: label.trim() }));
}

export const validSessionId = id => typeof id === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);

export const AGY_EFFORT_IN_NAME = /-(none|low|medium|high|xhigh|max)$/;

/**
 * Dựng lệnh chạy. autonomy:
 *  'full'  — bỏ qua mọi hỏi quyền (chạy trong worktree riêng nên chỉ đụng tới bản sao của ticket)
 *  'edits' — chỉ tự sửa file + gọi lệnh hq; lệnh shell khác bị chặn (Claude) / sandbox workspace-write (Codex)
 */
export function buildCommand(agent, { prompt, cwd, sessionId, resumeId, tempDir, readOnly = ROLES[agent.role]?.readOnly }) {
  const auto = agent.autonomy === 'full' ? 'full' : 'edits';   // mặc định an toàn
  const model = (agent.model || '').trim();
  const effort = resolveEffort(agent);
  if (resumeId !== undefined && !validSessionId(resumeId)) throw new Error('Mã phiên CLI không hợp lệ');
  if (agent.kind === 'claude') {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', resumeId ? '--resume' : '--session-id', resumeId || sessionId];
    if (readOnly) args.push('--permission-mode', 'plan', '--tools', 'Read,Glob,Grep', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}');
    else if (auto === 'full') args.push('--dangerously-skip-permissions');
    else args.push('--permission-mode', 'acceptEdits', '--allowedTools', 'Bash(hq:*)', 'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(ls:*)');
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    return { args, stdin: prompt, endStdin: true };
  }
  if (agent.kind === 'codex') {
    const args = ['exec', '--json', '--skip-git-repo-check', '-C', cwd];
    if (readOnly) args.push('-s', 'read-only');
    else args.push('-s', 'workspace-write', '-c', 'sandbox_workspace_write.network_access=true',
      '-c', `sandbox_workspace_write.writable_roots=${JSON.stringify(tempDir ? [tempDir] : [])}`, '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true', '-c', 'sandbox_workspace_write.exclude_slash_tmp=true');
    if (model) args.push('-m', model);
    if (effort) args.push('-c', `model_reasoning_effort=${JSON.stringify(effort)}`);
    if (resumeId) args.push('resume', resumeId);
    args.push('-');
    return { args, stdin: prompt, endStdin: true };
  }
  if (agent.kind === 'agy') {
    const args = ['--input-format', 'stream-json', '--output-format', 'stream-json'];
    if (readOnly) args.push('--mode', 'plan', '--sandbox');
    else args.push('--dangerously-skip-permissions');
    if (model) args.push('--model', model);
    // model Antigravity có mức suy luận trong tên (gemini-4-carbon-low, claude-opus-5-5-high…): thêm --effort sẽ bị CLI từ chối
    if (effort && !AGY_EFFORT_IN_NAME.test(model)) args.push('--effort', effort);
    if (resumeId) args.push('--conversation', resumeId);
    args.push('-p=');
    return { args, stdin: `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n`, endStdin: false };
  }
  throw new Error(`Loại agent không hỗ trợ: ${agent.kind}`);
}

// Đổi tên công cụ của Codex/agy về tên kiểu Claude Code để văn phòng 3D hiểu (đọc file, sửa file, chạy lệnh…)
const AGY_TOOLS = {
  run_command: 'Bash', view_file: 'Read', read_file: 'Read', view_file_outline: 'Read', view_code_item: 'Read',
  write_to_file: 'Write', replace_file_content: 'Edit', multi_replace_file_content: 'Edit', edit_file: 'Edit',
  grep_search: 'Grep', find_by_name: 'Glob', list_dir: 'Glob', read_url_content: 'WebFetch', search_web: 'WebSearch',
};
function agyInput(params = {}) {
  const p = params || {};
  const file = p.AbsolutePath || p.TargetFile || p.path || p.file_path || p.DirectoryPath || '';
  const cmd = p.CommandLine || p.command || '';
  return { ...(file ? { file_path: file } : {}), ...(cmd ? { command: cmd } : {}), ...(p.Query || p.query ? { pattern: p.Query || p.query } : {}) };
}

// Chỉ frame kết thúc chứa tổng của lượt. Các bộ đếm nested (thinking, iterations…)
// đã nằm trong tổng do CLI báo và chỉ được giữ trong raw.
export function runUsage(cli, raw = null) {
  const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  const count = (key) => Number.isSafeInteger(record?.[key]) && record[key] >= 0 ? record[key] : null;
  const input = count('input_tokens');
  const O = count('output_tokens');
  let I = null, C = null, W = null, U = null;
  if (record && Object.keys(record).length) {
    if (cli === 'codex') {
      I = input;
      C = Object.hasOwn(record, 'cached_input_tokens') ? count('cached_input_tokens') : count('cache_read_tokens');
      W = Object.hasOwn(record, 'cache_write_input_tokens') ? count('cache_write_input_tokens') : 0;
      if (I !== null && C !== null && I >= C) U = I - C;
    } else {
      U = input;
      C = count(cli === 'claude' ? 'cache_read_input_tokens' : 'cache_read_tokens');
      W = cli === 'claude' ? count('cache_creation_input_tokens') : 0;
      if (U !== null && C !== null && W !== null) I = U + C + W;
    }
  }
  const status = !record || !Object.keys(record).length ? 'missing'
    : [I, C, W, U, O].includes(null) ? 'partial' : 'complete';
  return { raw: record, status, I, C, W, U, O };
}

// Mã HTTP có thể nằm cạnh trạng thái dạng chữ, còn message chỉ ghi "Request rejected".
function cliErrorText({ error, status }, fallback) {
  const quota = [error?.code, error?.status, status].some(value => value === 429 || value === '429');
  const code = quota ? 'HTTP 429' : error?.status ?? error?.code ?? status;
  const message = error?.message || (typeof error === 'string' && error) || fallback;
  return [code, message].filter(Boolean).join(' ');
}

/** Bộ đọc output: nhận từng dòng JSON, trả mảng sự kiện chung */
export function createParser(kind) {
  const agySteps = new Map(); // step_index -> { name, text }
  const codexSeen = new Set();
  return function parse(line) {
    let f;
    try { f = JSON.parse(line); } catch { return []; }
    if (!f || typeof f !== 'object') return [];
    const payload = f.event === 'result' ? f.result : f;
    const terminal = (kind === 'codex' && f.type === 'turn.completed') ||
      (kind === 'claude' && f.type === 'result') || (kind === 'agy' && f.event === 'result');
    const out = [];
    if (terminal && payload?.usage != null) out.push({ t: 'usage', usage: runUsage(kind, payload.usage) });
    const denied = payload?.denied_actions || payload?.permission_denials;
    if (Array.isArray(denied) && denied.length) {
      const names = denied.map((item) => item?.display_name || item?.tool_name || item?.action || 'công cụ');
      return [...out, { t: 'result', ok: false, denied: true, deniedCount: denied.length, text: `CLI từ chối thao tác: ${names.join(', ')}` }];
    }
    if (kind === 'claude') {
      if (f.type === 'rate_limit_event') {
        const info = f.rate_limit_info;
        const rejected = info?.status === 'rejected';
        if (rejected || (info?.status === 'allowed_warning' && info.utilization * 100 >= OUT_PCT)) {
          const resetsAt = Number(info.resetsAt) * 1000;
          out.push({ t: 'quota', rejected, resetsAt: Number.isFinite(resetsAt) && resetsAt > 0 ? resetsAt : 0 });
        }
      }
      if (f.type === 'system' && f.subtype === 'init' && f.session_id) out.push({ t: 'session', id: f.session_id });
      if (f.type === 'assistant') {
        for (const c of f.message?.content || []) {
          if (c.type === 'text' && c.text) out.push({ t: 'text', text: c.text });
          if (c.type === 'tool_use') out.push({ t: 'tool', id: c.id, name: c.name, input: c.input || {} });
        }
      }
      if (f.type === 'user') for (const c of f.message?.content || []) if (c.type === 'tool_result') {
        const result = typeof c.content === 'string' ? c.content : JSON.stringify(c.content || '');
        out.push({ t: 'toolDone', id: c.tool_use_id, failed: !!c.is_error, result: result.slice(-500) });
      }
      if (f.type === 'result') out.push({ t: 'result', ok: !f.is_error && f.subtype === 'success', text: f.result || '', cost: f.total_cost_usd || 0 });
      return out;
    }
    if (kind === 'codex') {
      if (f.type === 'thread.started' && f.thread_id) out.push({ t: 'session', id: f.thread_id });
      const it = f.item || {};
      const toolOf = () => {
        if (it.type === 'command_execution') return { name: 'Bash', id: it.id, input: { command: it.command || '' } };
        if (it.type === 'file_change') return { name: 'Edit', input: { file_path: it.changes?.[0]?.path || '' } };
        if (it.type === 'mcp_tool_call') return { name: `mcp__${it.server || 'x'}__${it.tool || 'tool'}`, input: {} };
        if (it.type === 'web_search') return { name: 'WebSearch', input: { query: it.query || '' } };
        return null;
      };
      if (f.type === 'item.started') { const tl = toolOf(); if (tl) { codexSeen.add(it.id); out.push({ t: 'tool', ...tl }); } }
      if (f.type === 'item.completed') {
        if (it.type === 'agent_message' && it.text) out.push({ t: 'text', text: it.text });
        const tl = toolOf();
        if (tl) {
          if (!codexSeen.delete(it.id)) out.push({ t: 'tool', ...tl });
          const error = String(it.error?.message || it.aggregated_output || '').trim().slice(-500);
          const failed = it.status === 'failed' || !!it.exit_code || !!it.error;
          out.push({ t: 'toolDone', id: it.id, failed, error, result: [it.exit_code != null ? 'exit ' + it.exit_code : it.status, error].filter(Boolean).join(' · ') });
        }
      }
      if (f.type === 'turn.completed') out.push({ t: 'result', ok: true, text: '' });
      if (f.type === 'turn.failed' || f.type === 'error') {
        const text = cliErrorText(f, f.message || 'Codex lỗi');
        if (f.type === 'error' && typeof f.message === 'string' && /^Reconnecting\b/i.test(f.message) && !isQuotaError(text)) {
          out.push({ t: 'warning', text });
        } else out.push({ t: 'result', ok: false, text });
      }
      return out;
    }
    if (kind === 'agy') {
      const k = f.event, pl = f[k] || {};
      const sid = f.conversation_id || pl.conversation_id;
      if (k === 'init' && sid) out.push({ t: 'session', id: sid });
      if (k === 'step_update' && Number.isInteger(pl.step_index)) {
        const done = pl.state === 'DONE' || pl.state === 'ERROR';
        let st = agySteps.get(pl.step_index);
        if (pl.step_type === 'agent_response') {
          if (!st) { st = { text: '' }; agySteps.set(pl.step_index, st); }
          st.text += pl.text_delta || '';
          if (done) { if (st.text) out.push({ t: 'text', text: st.text }); agySteps.delete(pl.step_index); }
        } else if (pl.step_type === 'tool' || pl.step_type === 'subagent') {
          if (!st) {
            const info = pl.tool_info || {};
            const raw = pl.tool_name || info.name || 'tool';
            st = { name: pl.step_type === 'subagent' ? 'Task' : (AGY_TOOLS[raw] || raw) };
            agySteps.set(pl.step_index, st);
            out.push({ t: 'tool', name: st.name, id: pl.step_index, input: agyInput(info.parameters) });
          }
          if (done) {
            const result = String(pl.error?.message || pl.error || pl.tool_info?.result || pl.output || pl.state).slice(-500);
            out.push({ t: 'toolDone', id: pl.step_index, failed: pl.state === 'ERROR', result });
            agySteps.delete(pl.step_index);
          }
        }
      }
      if (k === 'step_update' && !out.length) out.push({ t: 'progress' });
      if (k === 'result') {
        const ok = !(pl.is_error || pl.error || (pl.status && pl.status !== 'SUCCESS'));
        const response = String(pl.response || pl.result || pl.text || '');
        out.push({ t: 'result', ok, text: ok ? response : cliErrorText(pl, response) });
      }
      return out;
    }
    return out;
  };
}
