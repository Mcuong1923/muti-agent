// Adapter cho 3 loại agent CLI: Claude Code, Codex, Antigravity (agy).
// Cách gọi headless của từng CLI lấy từ Paperclip (claude/codex) và Cezar (agy, stream-json qua stdin).
// Mỗi adapter: tìm file chạy, dựng tham số, và đọc output JSONL thành các sự kiện chung:
//   { t: 'session', id } | { t: 'text', text } | { t: 'tool', name, input } | { t: 'toolDone', name } | { t: 'result', ok, text, cost }
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { OUT_PCT } from './budget.mjs';
import { resolveEffort, ROLES } from './roles.mjs';

const HOME = os.homedir();

function which(name) {
  try {
    // PATH của shell đăng nhập (app mở từ Dock không có PATH đầy đủ)
    const out = execFileSync('/bin/zsh', ['-lc', `command -v ${name}`], { encoding: 'utf8', timeout: 5000 }).trim();
    return out && fs.existsSync(out) ? out : '';
  } catch { return ''; }
}

/** Claude Code đi kèm app Claude desktop: ~/Library/Application Support/Claude/claude-code/<version>/<hash>/claude.app */
function claudeFromDesktop() {
  const root = path.join(HOME, 'Library/Application Support/Claude/claude-code');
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
function codexFromExtensions() {
  const found = [];
  for (const root of ['.vscode/extensions', '.vscode-insiders/extensions', '.cursor/extensions', '.windsurf/extensions']) {
    let dirs = [];
    try { dirs = fs.readdirSync(path.join(HOME, root)).filter((d) => d.startsWith('openai.chatgpt-')); } catch { continue; }
    for (const d of dirs) {
      let bins = [];
      try { bins = fs.readdirSync(path.join(HOME, root, d, 'bin')); } catch { continue; }
      for (const b of bins) found.push(path.join(HOME, root, d, 'bin', b, 'codex'));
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

function newestBin(paths) {
  let best = '', bestVersion = null;
  for (const p of new Set(paths.filter((x) => x && fs.existsSync(x)))) {
    let version;
    try { version = cliVersion(execFileSync(p, ['--version'], { encoding: 'utf8', timeout: 5000 })); } catch { continue; }
    if (!bestVersion || newer(version, bestVersion)) { best = p; bestVersion = version; }
  }
  return best;
}

const CANDIDATES = {
  claude: () => [which('claude'), path.join(HOME, '.local/bin/claude'), path.join(HOME, '.claude/local/claude'), '/opt/homebrew/bin/claude', claudeFromDesktop()],
  // Model mới (vd. gpt-6.3-astra) cần Codex mới: chọn bản có số phiên bản cao nhất
  codex: () => [newestBin([which('codex'), '/opt/homebrew/bin/codex', '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex', '/Applications/Codex.app/Contents/Resources/codex', ...codexFromExtensions()])],
  agy: () => [which('agy'), path.join(HOME, '.gemini/bin/agy'), path.join(HOME, '.local/bin/agy'), '/opt/homebrew/bin/agy', path.join(HOME, '.antigravity/bin/agy')],
};

const cache = new Map();
export function resolveBin(kind, settings = {}) {
  const custom = settings.bins?.[kind];
  if (custom) return fs.existsSync(custom) ? custom : '';
  if (cache.has(kind) && (!cache.get(kind) || fs.existsSync(cache.get(kind)))) return cache.get(kind); // tìm lại nếu bản cũ bị gỡ
  const found = (CANDIDATES[kind]?.() || []).find((p) => p && fs.existsSync(p)) || '';
  cache.set(kind, found);
  return found;
}
export const clearBinCache = () => { cache.clear(); agyModels.at = 0; };

/** Đọc dòng "id<TAB>tên" của `agy models` thành danh sách gợi ý model */
export function parseAgyModels(out) {
  const seen = new Set();
  return String(out || '').split('\n').map((line) => line.trim().split('\t'))
    .filter(([id, label]) => id && label && /^[\w.:-]+$/.test(id) && !seen.has(id) && seen.add(id))
    .map(([id, label]) => ({ id, label: label.trim() }));
}

// Danh sách model của Antigravity phụ thuộc tài khoản đăng nhập nên hỏi CLI, giữ 10 phút.
const agyModels = { list: [], at: 0, loading: null };
export function antigravityModels(settings = {}, onUpdate = () => {}) {
  const bin = resolveBin('agy', settings);
  if (bin && !agyModels.loading && Date.now() - agyModels.at > 10 * 60_000) {
    agyModels.loading = new Promise((resolve) => {
      execFile(bin, ['models'], { encoding: 'utf8', timeout: 30_000 }, (err, stdout) => {
        const list = err ? [] : parseAgyModels(stdout);
        agyModels.at = Date.now();
        agyModels.loading = null;
        if (list.length && JSON.stringify(list) !== JSON.stringify(agyModels.list)) {
          agyModels.list = list;
          onUpdate();
        }
        resolve();
      });
    });
  }
  return agyModels.list;
}

export const validSessionId = id => typeof id === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);

export const AGY_EFFORT_IN_NAME = /-(none|low|medium|high|xhigh|max)$/;

/**
 * Dựng lệnh chạy. autonomy:
 *  'full'  — bỏ qua mọi hỏi quyền (chạy trong worktree riêng nên chỉ đụng tới bản sao của ticket)
 *  'edits' — chỉ tự sửa file + gọi lệnh hq; lệnh shell khác bị chặn (Claude) / sandbox workspace-write (Codex)
 */
export function buildCommand(agent, { prompt, cwd, sessionId, resumeId, readOnly = ROLES[agent.role]?.readOnly }) {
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
      '-c', 'sandbox_workspace_write.writable_roots=[]', '-c', 'sandbox_workspace_write.exclude_tmpdir_env_var=true', '-c', 'sandbox_workspace_write.exclude_slash_tmp=true');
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
      return [...out, { t: 'result', ok: false, denied: true, text: `CLI từ chối thao tác: ${names.join(', ')}` }];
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
          if (c.type === 'tool_use') out.push({ t: 'tool', name: c.name, input: c.input || {} });
        }
      }
      if (f.type === 'user') for (const c of f.message?.content || []) if (c.type === 'tool_result') out.push({ t: 'toolDone' });
      if (f.type === 'result') out.push({ t: 'result', ok: !f.is_error && f.subtype === 'success', text: f.result || '', cost: f.total_cost_usd || 0 });
      return out;
    }
    if (kind === 'codex') {
      if (f.type === 'thread.started' && f.thread_id) out.push({ t: 'session', id: f.thread_id });
      const it = f.item || {};
      const toolOf = () => {
        if (it.type === 'command_execution') return { name: 'Bash', input: { command: it.command || '' } };
        if (it.type === 'file_change') return { name: 'Edit', input: { file_path: it.changes?.[0]?.path || '' } };
        if (it.type === 'mcp_tool_call') return { name: `mcp__${it.server || 'x'}__${it.tool || 'tool'}`, input: {} };
        if (it.type === 'web_search') return { name: 'WebSearch', input: { query: it.query || '' } };
        return null;
      };
      if (f.type === 'item.started') { const tl = toolOf(); if (tl) { codexSeen.add(it.id); out.push({ t: 'tool', ...tl }); } }
      if (f.type === 'item.completed') {
        if (it.type === 'agent_message' && it.text) out.push({ t: 'text', text: it.text });
        const tl = toolOf();
        if (tl) { if (!codexSeen.has(it.id)) out.push({ t: 'tool', ...tl }); out.push({ t: 'toolDone' }); }
      }
      if (f.type === 'turn.completed') out.push({ t: 'result', ok: true, text: '' });
      if (f.type === 'turn.failed' || f.type === 'error') out.push({ t: 'result', ok: false, text: f.error?.message || f.message || 'Codex lỗi' });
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
            out.push({ t: 'tool', name: st.name, input: agyInput(info.parameters) });
          }
          if (done) { out.push({ t: 'toolDone' }); agySteps.delete(pl.step_index); }
        }
      }
      if (k === 'result') out.push({ t: 'result', ok: !(pl.is_error || pl.error || (pl.status && pl.status !== 'SUCCESS')), text: String(pl.error?.message || pl.error || pl.response || pl.result || pl.text || '') });
      return out;
    }
    return out;
  };
}
