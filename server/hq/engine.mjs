// Bộ máy điều phối: nhận ticket, khóa (atomic checkout kiểu Paperclip), tạo worktree (kiểu Cezar), chạy agent,
// chuyển trạng thái (làm → review → gộp → xong), đánh thức người giao việc khi việc con xong, và chuyển tin nhắn
// giữa các agent (hộp thư kiểu Munder Difflin, có giới hạn số lần qua lại để không bị vòng lặp).
//
// Trạng thái ticket: todo → doing → (waiting: chờ việc con) → review → done   ·   blocked: cần commander   ·   cancelled
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { prepareCommand, prependPath, writeHqShim } from './process.mjs';
import { inspectWindowsJob, spawnWindowsJob, windowsJobLifecycle } from './windows.mjs';
import { createParser, buildCommand, resolveBin, runUsage, validSessionId } from './adapters.mjs';
import { buildPrompt, INBOX_BATCH, inboxPreview, oneLine } from './prompt.mjs';
import { ROLES, DEPARTMENTS, KINDS, resolveEffort, canAssign, defaultPerms } from './roles.mjs';
import { LIBRARIAN_POSITION, canDelegate, companyCto, ticketPlans, effectiveTicket, pureGreeting, implementationRequest, deskOf, teamOf, projectRoster, standardPositions } from './organization.mjs';
import { MODEL_ALIASES } from './catalog.mjs';
import { createDriveBridge } from './drive.mjs';
import { createDesk } from './desk.mjs';
import { normalizeUsage, quotaPool, isOut, kindOrder, TIGHT_PCT, pickBackup, budgetBrief, projectKinds, accountBudgets, accountReset, profileLimits } from './budget.mjs';
import { readAccountUsage } from './accounts-usage.mjs';
import { guardCommitMessage } from './accounts-guard.mjs';
import { backgroundVerify } from './verify-background.mjs';
import { reserveVerify, releaseVerify } from './verify.mjs';
import { normalizeScope, reservationScope, scopesOverlap, relatedRoots } from './lanes.mjs';
import { timeBox, ticketLimits, monitorRun, isQuotaError } from './watchdog.mjs';
import { trackScope, writeHandover, handoverPrompt } from './handover.mjs';
import { poolOrder, STEAL_AFTER_MS, validSkill } from './pool.mjs';
import * as git from './git.mjs';

const OPEN = new Set(['todo', 'doing', 'waiting', 'review', 'blocked']);
const CONFIG_ERROR = /invalid model selection|(?:unknown|unsupported|invalid|unrecognized|unexpected) (?:option|argument|flag|model|effort)\b|--(?:model|effort)\b.*conflicts with/i;
const RESOLVED = new Set(['done', 'cancelled']);
const MAX_HOPS = 6;
const PEER_ROLES = new Set(['dev', 'frontend', 'backend', 'data', 'devops', 'sre', 'tester', 'reviewer', 'security']);

const AGY_RESET_PATTERN = /\bresets in\s+(?:(\d{1,3})d\s*)?(?:(\d{1,4})h\s*)?(?:(\d{1,2})m\s*)?(?:(\d{1,2})s)?(?=[.!,\s]|$)/i;
const EMAIL_PATTERN = /(?<![A-Za-z0-9_%*+-])[A-Za-z0-9_%*+-][A-Za-z0-9._%*+-]{0,63}(?:@|%40)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{2,59})\b/gi;
const LABELED_EMAIL_PATTERN = /(\b[\w-]*email["']?\s*[:=]\s*["']?)[^\s"',}<>&;)\]]*@[^\s"',}<>&;)\]]+/gi;

function resetSignal(text) {
  const match = AGY_RESET_PATTERN.exec(text || '');
  return match?.slice(1).some(Boolean) ? match[0].trim() : '';
}

function maskEmails(value) {
  return String(value)
    .replace(LABELED_EMAIL_PATTERN, '$1[ẩn]')
    .replace(EMAIL_PATTERN, '[ẩn]');
}

// Giữ mã lỗi và thời điểm reset để watchdog vẫn nhận ra 429 nếu chẩn đoán kèm credential hoặc email.
function safeAccountText(value) {
  const text = maskEmails(String(value).replace(/\bBearer\s+[^\s"']+/gi, 'Bearer [ẩn]')
    .replace(/(\b(?:[\w-]*api[_-]?key|(?:access|refresh|id|oauth)[_-]?token|client[_-]?secret|password|token)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[ẩn]'));
  try { guardCommitMessage(text); return text; }
  catch {
    if (!isQuotaError(text)) return '[đã ẩn thông tin đăng nhập]';
    const reset = resetSignal(text);
    return reset ? `HTTP 429 · ${reset} · [đã ẩn thông tin đăng nhập]` : 'HTTP 429 · [đã ẩn thông tin đăng nhập]';
  }
}

function safeAccountRecord(record) {
  return JSON.parse(JSON.stringify(record, (key, value) => {
    if (/^(?:(?:access|refresh|id|oauth)?[_-]?token|(?:client[_-]?)?secret|.*api[_-]?key|authorization|password|cookie|hq_run_pass|(?:[\w-]*[_-])?email)$/i.test(key)) return '[ẩn]';
    return typeof value === 'string' ? safeAccountText(value) : value;
  }));
}

// Chờ hết dòng trước khi lọc vì tên khóa và giá trị có thể nằm ở hai chunk khác nhau.
function accountLines(consume, sanitize = safeAccountText) {
  let pending = '', truncated = false;
  return chunk => {
    const parts = String(chunk).split('\n');
    for (const [i, part] of parts.entries()) {
      const room = 64 * 1024 - pending.length;
      pending += part.slice(0, room);
      truncated ||= part.length > room;
      if (i === parts.length - 1) break;
      const line = pending.replace(/\r$/, '');
      if (line) {
        const reset = resetSignal(line);
        consume(truncated
          ? (isQuotaError(line) ? (reset ? `HTTP 429 · ${reset}` : 'HTTP 429') : '[Đã lược bỏ dòng quá dài]')
          : sanitize(line));
      }
      pending = '';
      truncated = false;
    }
  };
}

// Manifest do agent khai báo. QA đối chiếu hash trước khi kế thừa kết quả.
function parseEvidence(value) {
  const shortText = (s, limit) => typeof s === 'string' && s.trim().length > 0 && s.length <= limit && !/[\x00-\x1f\x7f]/u.test(s);
  const localPath = s => shortText(s, 256) && !s.includes('\\') && !s.includes(':') && s.split('/').every(part => part && part !== '.' && part !== '..');
  const list = (items, check) => Array.isArray(items) && items.length <= 32 && items.every(check);
  if (!value || !list(value.files, localPath) || !list(value.hooks, hook => shortText(hook, 128))
    || !(value.files.length || value.hooks.length) || !shortText(value.impact, 512)
    || !localPath(value.path) || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(value.sha256)) {
    throw new Error('Manifest cần files, hooks, impact, đường dẫn bằng chứng tương đối và SHA-256 hợp lệ');
  }
  return { files: [...value.files], hooks: [...value.hooks], impact: value.impact, path: value.path, sha256: value.sha256.toLowerCase() };
}

function runIntent(ticket, role, mode) {
  if (mode === 'review') return 'review';
  if (ticket.intent) return ticket.intent;
  if (ticket.kind === 'msg') return 'message';
  if (['cto', 'lead', 'pm'].includes(role)) return 'coordination';
  if (role === 'tester') return 'qa';
  if (role === 'security') return 'review';
  if (['dev', 'frontend', 'backend'].includes(role)) return 'code';
  return role || 'task';
}

function groupExists(pid, platform = process.platform) {
  if (!pid) return false;
  try { process.kill(platform === 'win32' ? pid : -pid, 0); return true; }
  catch (err) { return err.code !== 'ESRCH'; }
}

async function drainGroup(pid) {
  if (!groupExists(pid)) return;
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    if (!groupExists(pid)) return;
    try { process.kill(-pid, signal); } catch { /* nhóm đã thoát */ }
    for (let i = 0; i < 50 && groupExists(pid); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  while (groupExists(pid)) await new Promise((resolve) => setTimeout(resolve, 500));
}

export function createEngine({ store, dataDir, port, emitHook = () => {}, log = console, usage = () => null,
  getAccounts, accountUsage = readAccountUsage,
  watchdog = {}, gitOps: G = git, platform = process.platform, windows = { spawn: spawnWindowsJob, inspect: inspectWindowsJob },
  now = Date.now, workflow = {} }) {
  // Hạn mức các CLI dùng đồng hồ Office và giới hạn theo nhóm model của các profile HQ.
  const outMarks = {};
  const db = () => store.db;
  let profiles = new Map();
  function officeUsage() {
    try { return usage(); } catch { return null; }
  }
  const budget = () => {
    const limits = normalizeUsage(officeUsage(), now());
    for (const [pool, accounts] of profiles) {
      Object.assign(limits[pool], profileLimits(accounts, db().accountOutUntil, now()));
    }
    if (profiles.has('agy:gemini')) {
      const pools = [limits['agy:gemini'], limits['agy:claude']];
      Object.assign(limits.agy, {
        profiled: true, account: '', known: pools.some(p => p.known), unavailable: pools.every(p => p.unavailable),
        until: Math.min(...pools.map(p => p.until)), pct: null, resetsAt: null,
        windows: pools.filter(p => p.pct !== null).map(({ label, pct, resetsAt }) => ({ label, pct, resetsAt })),
      });
    }
    return limits;
  };

  async function refreshAccounts() {
    const rows = await getAccounts().list();
    const at = now();
    const office = rows.length ? officeUsage() : null;
    const options = { now: at, office, resolveBin: kind => resolveBin(kind, db().settings) };
    const accounts = await Promise.all(rows.map(async row => {
      const reading = row.enabled && row.loggedIn ? await accountUsage(row, options) : null;
      return accountBudgets(row, reading, at);
    }));
    const groups = new Map();
    for (const account of accounts.flat().sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101))) {
      if (!groups.has(account.pool)) groups.set(account.pool, []);
      groups.get(account.pool).push(account);
    }
    profiles = groups;
  }

  // agy có thể chỉ thông báo thời gian tương đối trong dòng lỗi của CLI.
  function agyReset(reason, at) {
    const match = AGY_RESET_PATTERN.exec(reason || '');
    if (!match) return;
    const [days, hours, minutes, seconds] = match.slice(1).map(n => Number(n || 0));
    const delta = ((days * 24 + hours) * 60 + minutes) * 60 + seconds;
    if (delta > 0 && delta <= 31 * 86400) return at + delta * 1000;
  }

  function markQuota(L, resetsAt, reason) {
    const { account, agent } = L;
    const at = now();
    const marks = account ? db().accountOutUntil ??= {} : outMarks;
    const key = account?.markKey ?? quotaPool(agent);
    const known = account ? accountReset(account, marks) : Math.max(budget()[key]?.until || 0, marks[key] || 0);
    const relative = agent.kind === 'agy' ? agyReset(reason, at) : undefined;
    const reset = [resetsAt, relative, known, account?.resetsAt].find(time => time > at) ?? at + 3600_000;
    marks[key] = Math.max(known, reset);
  }
  const live = new Map(); // runId -> { child, run, ticket, agent, mode, decision, lastText }
  const starting = new Map(); // Giữ chỗ trong lúc Git chuẩn bị worktree, trước khi có tiến trình CLI.
  const commanderActions = new Set();
  let peerGate, loadingPeerGate = false;
  let ci;
  const sessionEnds = new Map();
  const runsDir = path.join(dataDir, 'runs');
  const wtRoot = path.join(dataDir, 'worktrees');
  const binDir = path.join(dataDir, 'bin');
  fs.mkdirSync(runsDir, { recursive: true });

  // lệnh `hq` cho agent: một shim gọi node + bin/hq.mjs
  const hqBin = writeHqShim(binDir, { platform });

  const note = (t, by, text, kind = 'info') => { (t.notes ||= []).push({ at: now(), by, text: String(text).slice(0, 4000), kind }); t.updatedAt = now(); };

  function workflowModule(name) {
    if (workflow[name]) return workflow[name];
    const url = new URL(`./${name}.mjs`, import.meta.url);
    return fs.existsSync(url) ? import(url.href) : null;
  }

  async function ciFor() {
    const mod = workflowModule('ci');
    if (mod) ci ||= Promise.resolve(mod).then(({ createCI }) => createCI({ store, note, notifyCommander, createTicket }));
    return ci;
  }

  async function signalMerge(ticket) {
    try { await (await ciFor())?.merged(ticket); }
    catch (err) {
      note(ticket, 'hệ thống', `Không đưa được vào hàng đợi CI: ${err.message}`, 'error');
      notifyCommander(ticket, `Không đưa được ${ticket.id} vào hàng đợi CI: ${err.message}`);
    }
  }

  async function awaitShards(t) {
    if (!t.worktree) return [];
    const shards = await workflowModule('shards');
    return shards ? await shards.waitForShards({ cwd: t.worktree, ticket: t.id }) : [];
  }
  const failedShards = results => results.filter(r => r.state !== 'passed').map(r =>
    [r.spec, r.shard, r.state === 'stale' && '(nguồn đã thay đổi)'].filter(Boolean).join(' ')).join(', ');

  // ---------- khởi động lại: dọn các lượt chạy dở ----------
  for (const r of db().runs) if (r.status === 'running') { r.status = 'lost'; r.endedAt = now(); }
  for (const t of db().tickets) {
    const direct = store.project(t.projectId)?.workMode === 'direct';
    if (t.lock && (t.shardsActive || t.windowsJob || (direct && (platform === 'win32' || !t.groupPid || groupExists(t.groupPid, platform))))) {
      t.recoveryHold = true;
      t.status = 'blocked';
      note(t, 'hệ thống', 'Lượt cũ chưa xác minh đã thoát. Kiểm tra toàn nhóm tiến trình rồi Chạy lại với ghi chú “đã kiểm tra tiến trình”.', 'error');
    }
    if (t.recoveryHold && !t.directRoot) {
      // Dữ liệu cũ có thể đăng ký gốc qua symlink; so cùng hệ đường dẫn với live.
      try { t.directRoot = fs.realpathSync(t.windowsJob && !direct ? t.worktree : store.project(t.projectId).repoPath); }
      catch { /* Chưa biết gốc thật: chờ xác minh trước khi cấp làn direct. */ }
    }
    if (t.lock) { t.lock = null; if (t.status === 'doing') t.status = 'todo'; }
  }
  migrateTeam();
  if (!db().agents.length) seedTeam();
  migrateOrganization();
  migrateCatalog();
  for (const t of db().tickets) {
    if (t.status === 'review' && !t.reviewer && !t.peerReview && store.project(t.projectId)) requestCommanderReview(t);
  }
  store.save();

  // Bản 4: đổi bí danh model cũ của Claude (opus, sonnet…) sang tên đầy đủ trong danh mục
  // và thêm bàn Tra cứu & Tạo ảnh cho các phòng ban đã có.
  function migrateCatalog() {
    if (db().version >= 4) return;
    for (const agent of db().agents) {
      const next = MODEL_ALIASES[agent.kind]?.[agent.model];
      if (next) agent.model = next;
    }
    for (const team of db().teams) {
      if (!team.positions.some((p) => ROLES[p.role]?.desk)) {
        const id = team.positions.some((p) => p.id === LIBRARIAN_POSITION.id) ? crypto.randomUUID() : LIBRARIAN_POSITION.id;
        team.positions.push({ ...LIBRARIAN_POSITION, id, agentId: '', effort: '' });
      }
    }
    db().version = 4;
  }

  function migrateTeam() {
    if (db().version >= 2) return;
    const team = db().agents;
    const lead = team.find((a) => a.id === 'truong-nhom' && a.name === 'Trưởng nhóm' && a.role === 'lead' && a.kind === 'claude');
    const p = lead?.perms;
    // Giữ ID đang dùng trong ticket và sơ đồ đội. Nhóm đã tùy biến quyền tiếp tục dùng vai trò cũ.
    if (p?.createTicket && p.review && p.merge && p.message !== false && p.assign?.length === 1 && p.assign[0] === '*' &&
        !team.some((a) => a.role === 'cto' || a.perms?.assign?.includes('role:lead'))) {
      lead.name = 'CTO';
      lead.role = 'cto';
    }
    for (const agent of team) {
      agent.perms ||= {};
      agent.perms.plan ??= defaultPerms(agent.role).plan;
    }
    db().version = 2;
  }

  function newAgent(id, name, kind, role, extra = {}) {
    return { id, name, kind, role, model: '', effort: '', reportsTo: '', projects: ['*'], maxParallel: 1, autonomy: 'edits', enabled: true, instructions: '', perms: defaultPerms(role), createdAt: now(), ...extra };
  }

  function seedTeam() {
    db().agents.push(
      newAgent('truong-nhom', 'CTO', 'claude', 'cto'),
      newAgent('codex', 'Codex', 'codex', 'dev', { reportsTo: 'truong-nhom' }),
      newAgent('antigravity', 'Antigravity', 'agy', 'dev', { reportsTo: 'truong-nhom' }),
    );
  }

  function migrateOrganization() {
    if (db().version >= 3) return;
    const cto = store.agent('truong-nhom');
    if (cto?.name === 'CTO' && cto.role === 'cto' && cto.kind === 'claude' && !cto.model && !cto.effort) {
      Object.assign(cto, { kind: 'codex', model: 'gpt-6.3-astra', effort: 'medium' });
    }
    const manager = companyCto(db());
    if (manager) db().settings.ctoAgentId = manager.id;
    if (!db().teams.length) {
      const addPreset = (id, name, kind, role, model, reportsTo) => {
        const existing = db().agents.find((a) => a.kind === kind && a.role === role && a.model === model && a.enabled !== false);
        if (existing) return existing.id;
        let uniqueId = id;
        for (let n = 2; store.agent(uniqueId); n++) uniqueId = `${id}-${n}`;
        db().agents.push(newAgent(uniqueId, name, kind, role, { model, reportsTo, teamOnly: true }));
        return uniqueId;
      };
      const lead = addPreset('sol-lead', 'Sol', 'codex', 'lead', 'gpt-6.2-sol', manager?.id || '');
      const dev = addPreset('opus-dev', 'Opus', 'claude', 'dev', 'claude-opus-5-5', lead);
      db().teams.push(
        { id: 'phong-ban-1', name: 'Phòng ban 1', description: '', positions: standardPositions().map((p) => ({
          ...p, agentId: p.role === 'lead' ? lead : p.role === 'dev' ? dev : '',
        })) },
        { id: 'phong-ban-2', name: 'Phòng ban 2', description: '', positions: standardPositions() },
      );
    }
    db().version = 3;
  }

  function rosterFor(projectId) {
    const project = store.project(projectId);
    if (!project) return [];
    const kinds = projectKinds(project, teamOf(db(), project));
    return projectRoster(db(), project).filter(a => kinds.includes(a.kind));
  }
  // Dự án "làm trực tiếp": agent sửa thẳng thư mục dự án, không worktree, không commit, không gộp nhánh.
  const isDirect = (projectOrId) => (typeof projectOrId === 'string' ? store.project(projectOrId) : projectOrId)?.workMode === 'direct';
  function conflicts(lane, other) {
    if (!other || !relatedRoots(lane.root, other.root) || lane.reader || other.reader) return false;
    return lane.projectId !== other.projectId || scopesOverlap(lane.scope, other.scope);
  }
  const memberFor = (projectId, agentId) => rosterFor(projectId).find((a) => a.id === agentId);
  const hasQuota = (agent, limits = budget()) => !isOut(limits, outMarks, agent, now());
  const hasCLI = agent => Boolean(resolveBin(agent.kind, db().settings));

  // ---------- ticket ----------
  function assigneeInProject(id, projectId) {
    const agent = store.agent(id);
    if (!agent) throw new Error(`Không có agent "${id}"`);
    if (agent.enabled === false) throw new Error(`${agent.name} đang tắt`);
    const member = memberFor(projectId, id);
    if (!member) throw new Error(`${agent.name} không có quyền làm dự án này`);
    return member;
  }

  function poolMembers({ projectId, skill, createdBy }) {
    const maker = memberFor(projectId, createdBy);
    return poolOrder(rosterFor(projectId).filter(a =>
      (maker ? canDelegate(maker, a) : !skill || ['commander', 'hệ thống'].includes(createdBy)) &&
      (!ROLES[a.role]?.readOnly || a.kind !== 'agy')),
    skill, kindOrder(db().settings));
  }

  function poolAssignee(ticket) {
    const candidates = poolMembers(ticket);
    const limits = budget();
    const ready = candidates.filter(a => hasQuota(a, limits) && hasCLI(a));
    const idle = ready.filter(hasFreeSeat);
    const queued = new Set(db().tickets.filter(isReady).map(t => t.status === 'review' ? t.reviewer : t.assignee));
    const to = idle.find(a => !queued.has(a.id)) || idle[0] || ready[0] || candidates[0];
    if (!to) throw new Error(`Không có người bạn được giao với kỹ năng ${ticket.skill}`);
    return to;
  }

  function createTicket({ projectId, title, body = '', assignee, createdBy = 'commander', parentId = null, dependsOn = [], priority, kind = 'task', hops = 0, scope, singleMember = false, delegatedBy = '', replaces = '', eta, accept, skill, risk }) {
    if (!store.project(projectId)) throw new Error('Không có dự án này');
    if (skill && !validSkill(skill)) throw new Error('Kỹ năng không hợp lệ');
    if (risk && !['low', 'high'].includes(risk)) throw new Error('Rủi ro không hợp lệ');
    if (accept !== undefined && (!Array.isArray(accept) || accept.some(cmd => typeof cmd !== 'string' || !cmd.trim()))) {
      throw new Error('Tiêu chí nghiệm thu cần danh sách lệnh hợp lệ');
    }
    if (!assignee && skill) assignee = poolAssignee({ projectId, skill, createdBy }).id;
    assigneeInProject(assignee, projectId);
    if (!Array.isArray(dependsOn)) throw new Error('Danh sách phụ thuộc không hợp lệ');
    const previous = replaces && store.ticket(replaces);
    if (replaces) {
      if (!previous || previous.projectId !== projectId || previous.parentId !== parentId || previous.status !== 'cancelled' || previous.replacedBy || previous.lock) throw new Error('Chọn ticket đã hủy cùng cấp chưa có vé thay thế và đã dừng lượt');
      if (dependsOn.length) throw new Error('Vé thay thế kế thừa phụ thuộc của vé đã hủy');
      dependsOn = previous.dependsOn || [];
    }
    scope = normalizeScope(store.project(projectId).repoPath, scope === undefined ? previous?.scope : scope);
    dependsOn = [...new Set(dependsOn)];
    const ancestors = new Set();
    for (let parent = store.ticket(parentId); parent && !ancestors.has(parent.id); parent = store.ticket(parent.parentId)) {
      ancestors.add(parent.id);
    }
    for (const id of dependsOn) {
      if (store.ticket(id)?.projectId !== projectId) throw new Error(`Không có ticket ${id} trong dự án này`);
      if (ancestors.has(id)) throw new Error(`Ticket con không thể chờ ticket cấp trên ${id}`);
    }
    const t = {
      id: `T-${store.next('ticket')}`, projectId, title: String(title).slice(0, 200), body: String(body).slice(0, 20000), status: 'todo',
      ...ticketLimits(eta ?? previous?.eta, accept ?? previous?.accept), scope, singleMember, delegatedBy, assignee, reviewer: '', createdBy, parentId, dependsOn, priority: Number(priority ?? store.ticket(parentId)?.priority) || 0, kind, hops,
      branch: '', worktree: '', lock: null, result: '', notes: [], files: [], attempts: 0, rejects: 0, wakes: 0, merged: false,
      createdAt: now(), updatedAt: now(),
    };
    if (skill) t.skill = skill;
    if (risk) t.risk = risk;
    note(t, createdBy, `Tạo ticket, giao cho ${assignee}`);
    if (previous) { previous.replacedBy = t.id; t.replaces = previous.id; }
    db().tickets.push(t);
    const parent = parentId && store.ticket(parentId);
    if (parent) note(parent, createdBy, `Tạo ticket con ${t.id}: ${t.title} → ${assignee}`);
    store.save();
    kick();
    return t;
  }

  // ---------- tin nhắn ----------
  function sendMessage({ from, to, scope, subject = '', body = '', act = from === 'commander' ? 'request' : 'inform', ticketId = null, hops = 0, projectId = null }) {
    if (projectId && !store.project(projectId)) throw new Error('Không có dự án này');
    if (to !== 'commander' && to !== 'broadcast') {
      if (!store.agent(to)) throw new Error(`Không có người nhận "${to}"`);
      if (projectId && !memberFor(projectId, to)) throw new Error('Người nhận không thuộc phạm vi dự án');
    }
    if (hops > MAX_HOPS && to !== 'commander') {
      // hai agent nhắn qua lại quá nhiều: chuyển cho commander thay vì để chúng lặp mãi
      return sendMessage({ from, to: 'commander', subject: `[quá ${MAX_HOPS} lượt qua lại] ${subject}`, body: `${from} → ${to}: ${body}`, act, ticketId, hops: 0, projectId });
    }
    if (scope !== undefined) scope = normalizeScope(store.project(projectId)?.repoPath, scope);
    const m = { scope, id: `M-${store.next('msg')}`, from, to, subject: String(subject).slice(0, 200), body: String(body).slice(0, 8000), act, ticketId, hops, projectId, at: now(), read: false };
    db().messages.push(m);
    store.save();
    if (['request', 'query'].includes(act) && pureGreeting(body || subject) && (!subject || pureGreeting(subject) || subject === 'CEO: ' + body)) {
      const reply = sendMessage({ from: 'hypexus', to: from, body: 'Xin chào! Hypexus đã nhận lời chào.', projectId });
      m.replyId = reply.id;
      store.save();
      return m;
    }
    if (to === 'broadcast') { for (const a of (projectId ? rosterFor(projectId) : db().agents)) if (a.id !== from) wakeFor(a, m); }
    else if (to !== 'commander') wakeFor(store.agent(to), m);
    return m;
  }
  // người nhận đang rảnh, không có việc gì chờ: tạo một ticket nhỏ để nó đọc và trả lời
  function wakeFor(agent, m) {
    if (!agent || agent.enabled === false) return;
    if (m.act !== 'request' && m.act !== 'query') return;
    const projectId = m.projectId || store.ticket(m.ticketId)?.projectId || db().projects.find((p) => memberFor(p.id, agent.id))?.id;
    const recipient = memberFor(projectId, agent.id);
    if (!recipient) return;
    const sender = memberFor(projectId, m.from);
    const peerQuestion = m.act === 'query' && sender?.teamId && !ROLES[sender.role]?.readOnly;
    if (m.from !== 'commander' && !canDelegate(sender, recipient) && !peerQuestion) return;
    if (m.from === 'commander' && m.to !== 'broadcast' && m.act === 'request' && (m.scope?.length || implementationRequest(m.body) || implementationRequest(m.subject))) {
      const task = createTicket({ projectId, title: m.subject || m.body, body: m.body, scope: m.scope, assignee: agent.id, createdBy: m.from, hops: m.hops });
      if (!task.scope.length) task.body += '\nXác định phạm vi và đầu ra, ghi hq checkpoint rồi tạo ticket con có --scope trước khi sửa.';
      m.task = true;
      m.ticketId = task.id;
      markRead(m, agent.id);
      store.save();
      return;
    }
    const wakeBlocked = m.from === 'commander' && m.act === 'request';
    if (db().tickets.some((t) => t.projectId === projectId &&
      ((t.assignee === agent.id && (t.status === 'doing' || (t.status === 'todo' && (!wakeBlocked || depsDone(t))))) ||
        (t.reviewer === agent.id && t.status === 'review')))) return;
    createTicket({ projectId, title: `Tin nhắn từ ${m.from}: ${m.subject || m.body.slice(0, 60)}`, body: `${m.body}\n\n(Trả lời bằng: hq msg send --to ${m.from} ...)`, assignee: agent.id, createdBy: m.from, kind: 'msg', hops: m.hops });
    markRead(m, agent.id);
    store.save();
  }
  function markRead(m, agentId) {
    if (m.to === 'broadcast') (m.readBy ||= []).push(agentId);
    else m.read = true;
  }
  function visibleMessage(m, agentId, projectId) {
    return (!m.projectId || m.projectId === projectId) &&
      (m.to === agentId || (m.to === 'broadcast' && m.from !== agentId));
  }
  function takeInbox(agentId, projectId) {
    const list = db().messages.filter(m => visibleMessage(m, agentId, projectId) &&
      (m.to === 'broadcast' ? !(m.readBy || []).includes(agentId) : !m.read)).slice(0, INBOX_BATCH);
    for (const m of list) markRead(m, agentId);
    return list;
  }

  // ---------- chọn việc và chạy ----------
  let kickTimer, shuttingDown;
  function kick() {
    if (shuttingDown || kickTimer) return;
    kickTimer = setTimeout(() => { kickTimer = null; tick(); }, 50);
  }
  const runningSlots = () => [...starting.values(), ...live.values()].filter(l => !l.processExited);
  const runningFor = agentId => runningSlots().filter(l => l.agent.id === agentId).length;
  function selectAccount(agent) {
    const slots = runningSlots();
    return profiles.get(quotaPool(agent))?.find(a => {
      if (!a.capacity || accountReset(a, db().accountOutUntil) > now()) return false;
      const held = slots.filter(l => l.account?.id === a.id);
      return held.length < a.capacity && held.filter(l => l.agent.id === agent.id).length < (agent.maxParallel || 1);
    });
  }
  function hasFreeSeat(agent) {
    return profiles.has(quotaPool(agent)) ? Boolean(selectAccount(agent)) : !runningFor(agent.id);
  }
  function fulfilled(ticket) {
    ticket = effectiveTicket(store, ticket);
    return ticket?.status === 'done' && ticket.merged;
  }
  const depsDone = t => (t.dependsOn || []).every(id => fulfilled(store.ticket(id)));
  function isReady(t) {
    return !t.lock && !commanderActions.has(t.id) && ((t.status === 'todo' && depsDone(t)) ||
      (t.status === 'review' && !t.commanderReviewRequested && (t.reviewer || t.peerReview)));
  }
  const isPeer = t => t.status === 'review' && t.peerReview === true;
  const childrenOf = t => db().tickets.filter(k => k.parentId === t.id);
  function childResults(kids) {
    return kids.map(k => ({ id: k.id, assignee: k.assignee, status: k.status, merged: k.merged, result: k.result,
      evidence: k.evidence || null, replacedBy: k.replacedBy || null }));
  }
  function canAcceptChildren(parent, agent) {
    const kids = childrenOf(parent);
    return agent.perms?.review && ['lead', 'cto'].includes(agent.role) && kids.length > 0 &&
      kids.every(k => fulfilled(k) && (k.status === 'cancelled' || (k.assignee !== agent.id && k.evidence)));
  }
  const missingReplacement = k => k.status === 'cancelled' && !k.replacedBy;
  const canReview = (a, t) => a && a.enabled !== false && a.id !== t.assignee && (t.peerReview ?
    !a.standby && (PEER_ROLES.has(a.role) || (a.perms?.review && !['lead', 'cto'].includes(a.role))) :
    a.perms?.review && !ROLES[a.role]?.readOnly);
  function pickReviewer(t) {
    const limits = budget();
    const cands = rosterFor(t.projectId).filter((a) => canReview(a, t) && hasQuota(a, limits) && hasCLI(a));
    const parentLead = t.parentId && store.ticket(t.parentId)?.assignee;
    const assignee = memberFor(t.projectId, t.assignee);
    return cands.find((a) => a.role === 'reviewer') || cands.find((a) => a.id === parentLead) ||
      (assignee?.teamId && cands.find((a) => a.id === assignee.reportsTo)) || cands.find((a) => a.role === 'cto') || cands.find((a) => a.role === 'lead') || cands[0] || null;
  }

  function startReviewWait(t) { t.reviewRequestedAt ??= now(); }

  function finishReviewWait(t) {
    if (t.reviewRequestedAt == null) return;
    t.reviewWaitMs = (t.reviewWaitMs || 0) + Math.max(0, now() - t.reviewRequestedAt);
    delete t.reviewRequestedAt;
  }

  async function loadPeerGate() {
    loadingPeerGate = true;
    try { peerGate = (await workflowModule('gate')) ?? null; }
    catch (err) { log.error('[hq] peer review', err); peerGate = null; }
    loadingPeerGate = false;
    kick(); // Chọn người trên hàng chờ mới nhất, sau khi nạp xong mô-đun.
  }

  function choosePeer(t) {
    try {
      const candidates = rosterFor(t.projectId).filter(a => canReview(a, t) && hasCLI(a));
      const author = memberFor(t.projectId, t.assignee) || store.agent(t.assignee) || { id: t.assignee };
      const limits = budget();
      const available = candidates.filter(a => hasFreeSeat(a) && hasQuota(a, limits));
      const selected = peerGate?.pickPeer(available, author);
      const peer = available.find(a => a.id === selected?.id);
      if (peer) {
        t.reviewer = peer.id;
        note(t, 'hệ thống', `Chuyển peer review cho ${peer.name}`);
        store.save();
        return peer;
      }
      if (!peerGate || !candidates.length) {
        requestCommanderReview(t); store.save();
      }
    } catch (err) {
      if (t.status === 'review' && !t.commanderReviewRequested) {
        note(t, 'hệ thống', `Không chọn được peer review: ${err.message}`, 'error');
        requestCommanderReview(t); store.save();
      }
    }
  }

  let refreshing;
  async function tick(polling = false) {
    if (shuttingDown || !db().settings.autoRun || !db().tickets.some(isReady)) return;
    if (getAccounts) {
      if (refreshing) return;
      try { await (refreshing = refreshAccounts()); }
      catch { log.error('[hq] Chưa đọc được kho tài khoản. Sẽ thử lại ở lần lập lịch sau.'); return; }
      finally { refreshing = null; }
    }
    if (shuttingDown) return;
    const s = db().settings;
    if (!s.autoRun) return;
    const queue = db().tickets
      .filter(isReady)
      .sort((a, b) => (b.priority - a.priority) || Number(isPeer(b)) - Number(isPeer(a)) ||
        Number(Boolean(b.quotaRetryKind)) - Number(Boolean(a.quotaRetryKind)) || (a.createdAt - b.createdAt));
    const waitingWriters = [];
    for (const t of queue) {
      const mode = t.status === 'review' ? 'review' : 'work';
      let member = memberFor(t.projectId, mode === 'review' ? t.reviewer : t.assignee);
      if (mode === 'work' && member) member = scheduleAssignee(t, member);
      if (t.status === 'blocked') continue;
      if (isPeer(t) && member && t.quotaRetryKind === member.kind && canReview(member, t) &&
          hasQuota(member) && hasCLI(member) && !hasFreeSeat(member)) continue;
      if (isPeer(t) && (!canReview(member, t) || !hasQuota(member) || !hasCLI(member) || !hasFreeSeat(member))) {
        if (t.reviewer) { t.reviewer = ''; store.save(); }
        if (peerGate === undefined) {
          if (!loadingPeerGate) {
            void loadPeerGate();
            return;
          }
          // Kick xen giữa không lấy mất ghế. Nếu mô-đun treo, vòng poll vẫn cấp việc.
          if (!polling) return;
          continue;
        }
        member = choosePeer(t);
        if (!member) continue;
      }
      const agent = structuredClone(member);
      if (mode === 'review' && (!canReview(agent, t) || !hasQuota(agent) || !hasCLI(agent))) {
        t.reviewer = pickReviewer(t)?.id || '';
        if (!t.reviewer) requestCommanderReview(t);
        else kick();
        store.save();
        continue;
      }
      if (mode === 'work' && !agent) {
        t.status = 'blocked';
        note(t, 'hệ thống', 'Hãy giao lại cho một agent đang bật và có quyền làm dự án này.', 'error');
        store.save();
        continue;
      }
      if (!resolveBin(agent.kind, s)) continue;
      const account = selectAccount(agent);
      if (profiles.has(quotaPool(agent))) {
        if (!account) continue;
      } else {
        const legacy = runningSlots().filter(l => !l.account);
        if (legacy.length >= (s.maxConcurrent || 3) || runningFor(agent.id) >= (agent.maxParallel || 1)) continue;
      }
      const reader = Boolean(ROLES[agent.role]?.readOnly || (isDirect(t.projectId) && mode === 'review'));
      if (reader && agent.kind === 'agy' && !t.peerReview) {
        t.status = 'blocked';
        const reason = 'Antigravity headless chưa xác minh được quyền đọc tệp và giới hạn ghi. Hãy giao cho reader Codex.';
        note(t, 'hệ thống', reason, 'error');
        notifyCommander(t, reason);
        store.save();
        continue;
      }
      let lane = null;
      if (isDirect(t.projectId)) {
        const root = store.project(t.projectId).repoPath;
        try {
          lane = { root: fs.realpathSync(root), projectId: t.projectId, reader, scope: reader ? [] : reservationScope(root, normalizeScope(root, t.scope)) };
        } catch (err) {
          t.status = 'blocked'; note(t, 'hệ thống', err.message, 'error'); store.save(); continue;
        }
        if (db().tickets.some((k) => k.recoveryHold && (!k.directRoot || relatedRoots(lane.root, k.directRoot)))) continue;
        if ([...starting.values(), ...live.values()].some((l) => conflicts(lane, l.lane)) ||
            waitingWriters.some((other) => conflicts(lane, other))) {
          if (!reader && !lane.scope.length) waitingWriters.push(lane);
          continue;
        }
      }
      // nhận việc ngay (đồng bộ, trước mọi await): không ai khác lấy được ticket này nữa
      const runId = `R-${store.next('run')}`;
      t.lock = runId;
      const queued = { agent, ticket: t, lane, account };
      starting.set(runId, queued);
      if (mode === 'work') {
        t.status = 'doing';
        delete t.poolWaitSince;
        delete t.commanderReviewRequested;
      }
      queued.done = Promise.resolve().then(() => start(runId, t, agent, mode, lane, account)).catch((err) => {
        const message = account ? safeAccountText(err.message) : maskEmails(err.message);
        log.error('[hq] start', err);
        note(t, 'hệ thống', `Không chạy được: ${message}`, 'error');
        const running = live.get(runId);
        if (running) {
          running.spawnError = message;
          stopRun(runId); // close giữ khóa và hoàn tất lượt sau khi dọn cây.
          return;
        }
        if (queued.tempDir) {
          try { fs.rmSync(queued.tempDir, { recursive: true, force: true }); }
          catch (cleanupErr) { log.error('[hq] Dọn thư mục tạm', cleanupErr); }
        }
        t.lock = null; t.status = 'blocked';
        delete t.groupPid; delete t.windowsJob; delete t.directRoot;
        const r = store.run(runId); if (r) { r.status = 'error'; r.endedAt = now(); r.summary = message; }
        store.save();
      }).finally(() => {
        if (starting.delete(runId)) kick();
      });
      store.save();
    }
  }
  const poll = setInterval(() => tick(true), 4000).unref();

  function shutdown() {
    return shuttingDown ||= (async () => {
      clearInterval(poll);
      clearTimeout(kickTimer);
      if (refreshing) await refreshing.catch(() => {});
      await Promise.all([...starting.values()].map(l => l.done));
      const runs = [...live.values()].filter(l => l.done);
      for (const l of runs) if (!l.finishing || l.background) stopRun(l.run.id);
      await Promise.all(runs.map(l => l.done));
      if (ci) await (await ci.catch(() => null))?.stop();
      for (const end of sessionEnds.values()) end();
      store.flush();
    })();
  }

  async function prepare(t) {
    const project = store.project(t.projectId);
    if (isDirect(project)) {
      if (!fs.existsSync(project.repoPath)) throw new Error(`Không còn thư mục ${project.repoPath}`);
      t.worktree = project.repoPath; t.branch = '';
      return project;
    }
    if (!(await G.isRepo(project.repoPath))) throw new Error(`${project.repoPath} chưa phải repo git (bấm "Khởi tạo git" ở trang Dự án)`);
    await G.ensureIntegration(project.repoPath, project.baseBranch);
    if (!t.branch) t.branch = `hq/${t.id.toLowerCase()}`;
    // .../worktrees/<ticket>/<tên thư mục dự án>: văn phòng 3D lấy tên thư mục làm tên đội, nên mọi ticket của
    // một dự án ngồi chung một cụm bàn
    const dir = t.worktree || path.join(wtRoot, t.id.toLowerCase(), path.basename(project.repoPath));
    const { reused } = await G.ensureWorktree(project.repoPath, dir, t.branch);
    if (reused && !t.handover && t.wakes > 0 && !(await G.git(dir, ['status', '--porcelain'])).out) {
      // CTO trở lại sau các việc con và thấy các commit đã tích hợp nếu nhánh có thể tiến thẳng tới đó.
      await G.git(dir, ['merge', '--ff-only', G.INTEGRATION], { allowFail: true });
    }
    t.worktree = dir;
    return project;
  }

  function overlapsFor(t) {
    if (isDirect(t.projectId)) return [...starting.values(), ...live.values()]
      .filter((l) => l.ticket !== t && l.ticket.projectId === t.projectId && l.lane && !l.lane.reader)
      .map((l) => ({ id: l.ticket.id, who: l.agent.name, files: l.lane.scope.length ? l.lane.scope : ['Toàn dự án'] }));
    return db().tickets
      .filter((o) => o.id !== t.id && o.projectId === t.projectId && OPEN.has(o.status) && o.files?.length)
      .map((o) => ({ id: o.id, who: store.agent(o.assignee)?.name || o.assignee, files: o.files }));
  }

  function resumeContext(t, project, agent, bin, readOnly, env, account) {
    const cwd = fs.realpathSync(t.worktree);
    const folder = fs.statSync(cwd);
    const exe = fs.statSync(bin);
    const args = buildCommand(agent, { prompt: '', cwd, sessionId: 'session', readOnly }).args;
    const fingerprint = [cwd, folder.dev, folder.ino, fs.realpathSync(bin), exe.ino, exe.mtimeMs, args,
      env.CODEX_HOME, env.CLAUDE_CONFIG_DIR, env.HOME, account?.id ?? budget()[agent.kind]?.account,
      agent, project, teamOf(db(), project), rosterFor(project.id), t.id, t.assignee, t.title, t.body,
      t.kind, t.scope, t.branch, t.parentId, t.dependsOn, t.singleMember, t.delegatedBy, t.accept, t.skill, t.risk,
      ticketPlans(store, t).map(k => k.plan.text)];
    return crypto.createHash('sha256').update(JSON.stringify(fingerprint)).digest('hex');
  }

  function reviewSession(t, run) {
    const source = store.run(t.fixAfterReview);
    delete t.fixAfterReview;
    let reason;
    if (!source || source.status !== 'ok' || source.mode !== 'work') reason = 'thiếu lượt làm việc đã hoàn tất trước review';
    else if (source.ticketId !== t.id || source.agentId !== run.agentId || source.projectId !== run.projectId ||
      source.kind !== run.kind || source.accountId !== run.accountId) reason = 'ticket, dự án, agent, CLI hoặc tài khoản đã đổi';
    else if (!source.resumeContext || source.resumeContext !== run.resumeContext) reason = 'ngữ cảnh hoặc quyền của lượt làm việc đã đổi';
    else if (!validSessionId(source.cliSession)) reason = 'thiếu mã phiên CLI hợp lệ';
    else if (db().runs.some(r => r.kind === source.kind && r.cliSession === source.cliSession &&
      (r.ticketId !== t.id || r.agentId !== run.agentId || r.resumeContext !== run.resumeContext || r.mode !== 'work'))) {
      reason = 'mã phiên đã xuất hiện trong ngữ cảnh khác';
    }
    if (reason) {
      note(t, 'hệ thống', 'Mở phiên mới sau review vì ' + reason);
      return;
    }
    run.resumedFrom = source.id;
    note(t, 'hệ thống', 'Tiếp tục phiên của ' + source.id + ' để sửa sau review');
    return source.cliSession;
  }

  async function start(runId, t, agent, mode, lane, account) {
    const project = await prepare(t);
    const scopeTracker = await trackScope(t);
    const handover = maskEmails(await handoverPrompt(t.handover));
    const gitDir = isDirect(project) ? '' : await G.gitDirOf(t.worktree);
    const peer = mode === 'review' && t.peerReview;
    const peerHead = peer ? (await G.git(t.worktree, ['rev-parse', 'HEAD'])).out : null;
    let baseEnv = process.env;
    if (account) {
      try {
        const repository = getAccounts();
        const current = (await repository.list()).find(a => a.id === account.id);
        const holders = [...live.values(), ...starting.values()].filter(l => !l.processExited && l.account?.id === account.id);
        if (!current?.loggedIn || !current.enabled || holders.indexOf(starting.get(runId)) >= current.maxConcurrent ||
            accountReset(account, db().accountOutUntil) > now()) {
          t.status = mode === 'review' ? 'review' : 'todo';
          t.lock = null;
          store.save();
          return;
        }
        baseEnv = repository.env(account.id);
      } catch { throw new Error('Không thể mở môi trường của tài khoản đã chọn'); }
    }
    if (JSON.stringify(memberFor(project.id, agent.id)) !== JSON.stringify(agent)) {
      throw new Error('Cấu hình hoặc quyền của agent đã đổi trong lúc chuẩn bị lượt chạy');
    }
    const bin = resolveBin(agent.kind, db().settings);
    const sessionId = crypto.randomUUID();
    const pass = crypto.randomBytes(18).toString('hex');
    const run = { id: runId, agentId: agent.id, ticketId: t.id, projectId: project.id, kind: agent.kind, model: agent.model || '', effort: resolveEffort(agent), role: agent.role, teamId: agent.teamId || '', mode, sessionId, pass, status: 'running', startedAt: now(), endedAt: 0, summary: '', tail: [], tools: 0, cost: 0 };
    if (account) run.accountId = account.id;
    let resumeId;
    if (mode === 'work') {
      run.resumeContext = resumeContext(t, project, agent, bin, lane?.reader, baseEnv, account);
      if (handover) delete t.fixAfterReview;
      else if (Object.hasOwn(t, 'fixAfterReview')) resumeId = reviewSession(t, run);
    }
    run.timeBoxMin = timeBox(t, agent, mode, db().settings);
    run.intent = runIntent(t, run.role, mode);
    run.usage = runUsage(run.kind);
    db().runs.push(run);
    note(t, agent.id, mode === 'review' ? `Bắt đầu review (${runId})` : `Bắt đầu làm (${runId})`);

    // agent tìm lại "mình là ai" qua biến môi trường; Codex lọc biến có chữ TOKEN/KEY nên dùng tên HQ_RUN_PASS,
    // và để thêm một bản trong thư mục git riêng của worktree (không lọt vào commit)
    if (gitDir) fs.writeFileSync(path.join(gitDir, 'hq-run.json'), JSON.stringify({ url: `http://127.0.0.1:${port}`, pass, run: runId }));
    const inbox = takeInbox(agent.id, project.id);
    let prompt = buildPrompt({ store, handover, timeBoxMin: run.timeBoxMin, agent, ticket: t, project, mode, cwd: t.worktree, branch: t.branch, inbox, hqBin, overlaps: overlapsFor(t), budget: mode === 'work' && ROLES[agent.role]?.commandPriority ? budgetBrief(budget(), outMarks, db().settings, now(), projectKinds(project, teamOf(db(), project))) : '' });
    if (account) prompt = prompt.split('\n').map(safeAccountText).join('\n');
    if (peer) prompt += '\nGiữ nguyên worktree khi rà soát. Nếu không gọi được hq review, dùng một dòng DUYỆT: <lý do> hoặc TRẢ LẠI: <lý do>.';
    let tempDir;
    if (agent.kind === 'codex') {
      const tmpRoot = path.resolve(dataDir, 'tmp');
      fs.mkdirSync(tmpRoot, { recursive: true });
      tempDir = fs.mkdtempSync(path.join(tmpRoot, `${runId}-`));
      starting.get(runId).tempDir = tempDir;
    }
    const { args, stdin, endStdin } = buildCommand(agent, { prompt, cwd: t.worktree, sessionId, resumeId, tempDir, readOnly: peer || lane?.reader });
    const env = { ...prependPath(baseEnv, binDir, platform), HQ_URL: `http://127.0.0.1:${port}`, HQ_RUN_PASS: pass, HQ_RUN: runId, HQ_AGENT: agent.id, HQ_TICKET: t.id, OFFICE_DIST_DIR: '.next-verify-' + t.id.toLowerCase(), E2E_OUT: 'test-results-' + t.id.toLowerCase() };
    if (tempDir) {
      if (platform === 'win32') for (const key of Object.keys(env)) if (/^(tmpdir|tmp|temp)$/i.test(key)) delete env[key];
      Object.assign(env, { TMPDIR: tempDir, TMP: tempDir, TEMP: tempDir });
    }
    if (platform === 'win32') env.HQ_NODE_EXE = process.execPath;
    delete env.CLAUDECODE; delete env.CLAUDE_CODE_ENTRYPOINT; delete env.CLAUDE_CODE_SSE_PORT;

    const command = prepareCommand(bin, args, { env, cwd: t.worktree, platform });
    const windowsJob = platform === 'win32' ? 'Local\\Hypexus-' + crypto.randomUUID() : null;
    if (lane) t.directRoot = lane.root;
    if (windowsJob) t.windowsJob = windowsJob;
    if (lane || windowsJob) { delete t.groupPid; store.flush(); }
    const options = { cwd: t.worktree, env, stdio: ['pipe', 'pipe', 'pipe'] };
    const child = windowsJob ? windows.spawn(windowsJob, command, options)
      : spawn(command.file, command.args, { ...options, ...command.options, detached: true });
    if ((lane || windowsJob) && child.pid) t.groupPid = child.pid;
    const tree = windowsJob && windowsJobLifecycle(child, windowsJob, err => log.error('[hq] Windows Job', err), windows.inspect);
    const logFile = fs.createWriteStream(path.join(runsDir, `${runId}.log`), { flags: 'a', mode: 0o600 });
    const L = { scopeTracker, lane, account, child, tree, run, ticket: t, agent, mode, peer, peerHead, decision: null, lastText: '', result: null, lastTool: '' };
    logFile.on('error', (err) => { L.logError = err; });
    const logClosed = new Promise(resolve => logFile.once('close', resolve));
    logFile.write(`### ${new Date().toISOString()} ${agent.kind} ${bin} ${args.filter((a) => a !== prompt).join(' ')}\n### PROMPT\n${prompt}\n### OUTPUT\n`);
    starting.delete(runId);
    live.set(runId, L);
    delete t.quotaRetryKind;
    if (mode === 'review') finishReviewWait(t);

    // văn phòng 3D: lượt chạy hiện thành một nhân viên ngồi ở bàn của dự án
    const hook = (ev, extra = {}) => { try { emitHook({ hook_event_name: ev, session_id: sessionId, cwd: t.worktree, permission_mode: 'bypassPermissions', hq_name: `${agent.name} · ${t.id}`, hq_agent: agent.id, hq_kind: agent.kind, ...extra }); } catch (err) { log.error('[hq] 3d', err.message); } };
    const parse = createParser(agent.kind);
    let buf = '';
    L.writeLog = account ? accountLines(line => logFile.write(line + '\n')) : chunk => logFile.write(chunk);
    L.watch = monitorRun({ ...watchdog, run, workerPid: () => L.background?.pid, pid: child.pid, idleMin: db().settings.runTimeoutMin,
      changed: scopeTracker.changed,
      warn(reason) { note(t, 'hệ thống', 'B1 · chậm · ' + reason, 'warning'); store.save(); },
      stop() {
        if (run.stopReason.cause === 'quota' && !L.quotaRejected) {
          markQuota(L, undefined, run.stopReason.reason);
        }
        if (!L.finishing || L.background) stopRun(runId);
        store.save();
      },
    });
    const sanitizeDiagnostic = account ? safeAccountText : maskEmails;
    const tail = (line) => { run.tail.push(sanitizeDiagnostic(line).slice(0, 300)); if (run.tail.length > 40) run.tail.shift(); };
    const onEvent = (e) => {
      if (account) {
        e = safeAccountRecord(e);
        logFile.write(JSON.stringify(e) + '\n');
      } else {
        if (typeof e.text === 'string') e = { ...e, text: maskEmails(e.text) };
        if (e.t === 'toolDone') {
          e = { ...e, ...(e.error ? { error: maskEmails(e.error) } : {}), ...(e.result ? { result: maskEmails(e.result) } : {}) };
        }
      }
      if (e.t === 'text') { L.lastText = e.text; tail(`💬 ${e.text.replace(/\s+/g, ' ').slice(0, 280)}`); }
      if (e.t === 'warning') tail(`⚠️ ${e.text.replace(/\s+/g, ' ').slice(0, 280)}`);
      if (e.t === 'tool') { run.tools++; L.lastTool = e.name; tail(`🔧 ${e.name} ${sanitizeDiagnostic(JSON.stringify(e.input || {})).slice(0, 200)}`); hook('PreToolUse', { tool_name: e.name, tool_input: e.input || {} }); }
      if (e.t === 'toolDone' && L.lastTool) hook('PostToolUse', { tool_name: L.lastTool, tool_input: {}, tool_response: {} });
      if (e.t === 'quota') {
        markQuota(L, e.resetsAt);
        if (e.rejected) L.quotaRejected = true;
      }
      if (e.t === 'result') {
        if (!L.result || L.result.ok) L.result = e;
        if (e.denied) L.denied = e.text;
        if (e.cost) run.cost = e.cost; if (e.text) L.lastText = e.text;
        if (!endStdin) try { child.stdin.end(); } catch { /* đã đóng */ }
      }
      if (e.t === 'usage') run.usage = e.usage;
      if (e.t === 'session') run.cliSession = e.id;
      if (!L.stopped) L.watch.event(e);
      store.save();
    };
    const readOutput = line => {
      if (!line) return;
      if (line.startsWith('{')) {
        for (const e of parse(line)) onEvent(e);
      } else {
        const message = sanitizeDiagnostic(line);
        if (account) logFile.write(message + '\n');
        L.watch.stderr(message);
      }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const raw = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!account) logFile.write(maskEmails(raw) + '\n');
        readOutput(raw.trim());
      }
    });
    const diagnostic = line => {
      if (!line) return;
      logFile.write(line + '\n');
      if (!L.stopped) { tail('⚠️ ' + line); L.watch.stderr(line); }
    };
    const stderrLines = accountLines(line => diagnostic(line.trim()), sanitizeDiagnostic);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', stderrLines);
    child.stdin.on('error', () => {});
    child.on('error', (err) => { L.spawnError = sanitizeDiagnostic(err.message); });
    // Tiến trình cháu có thể giữ stdout mở sau khi CLI thoát.
    child.once('exit', () => {
      L.finishing = true;
      if (tree) tree.drain();
      else L.drain ||= drainGroup(child.pid);
    });
    L.done = new Promise(resolve => child.once('close', resolve)).then(async (code) => {
      L.finishing = true;
      try {
        stderrLines('\n');
        if (!account && buf) logFile.write(maskEmails(buf));
        readOutput(buf.trim());
      } finally {
        if (code !== 0) L.background?.stop('agent thoát ' + (child.signalCode || code));
        await L.background?.done;
        await L.watch.close();
        if (tree) await tree.drain();
        else await (L.drain ||= drainGroup(child.pid));
        if (L.verifyOwner) {
          try { releaseVerify(); } catch (err) { log.error('[hq] Nhả khóa verify', err); }
        }
        if (account) L.writeLog('\n');
        logFile.end(`\n### EXIT ${code}\n`);
        await logClosed;
        hook('Stop');
        const end = () => {
          clearTimeout(timer);
          sessionEnds.delete(runId);
          hook('SessionEnd', { reason: 'exit' });
        };
        const timer = setTimeout(end, 5000);
        sessionEnds.set(runId, end);
      }
      if (L.logError && !run.stopReason) throw L.logError;
      L.processExited = true;
      kick();
      await finish(L, code);
    }).catch((err) => {
      const message = sanitizeDiagnostic(err.message);
      log.error('[hq] finish', err);
      run.status = 'error'; run.endedAt = now(); run.summary = message;
      note(t, 'hệ thống', `Lỗi khi kết thúc: ${message}`, 'error'); t.status = 'blocked';
    }).finally(() => {
      if (tempDir) {
        try { fs.rmSync(tempDir, { recursive: true, force: true }); }
        catch (err) { log.error('[hq] Dọn thư mục tạm', err); }
      }
      t.lock = null; delete t.groupPid; delete t.windowsJob; delete t.directRoot; delete t.shardsActive;
      live.delete(runId);
      store.save();
      kick();
    });
    hook('SessionStart', { source: 'startup' });
    hook('UserPromptSubmit', { prompt: `${mode === 'review' ? 'Review ' : ''}${t.id}: ${t.title}` });
    child.stdin.write(stdin);
    if (endStdin) child.stdin.end();
    if (lane || windowsJob) {
      try { store.flush(); }
      catch (err) { log.error('[hq] Ghi nhóm tiến trình', err); stopRun(runId); }
    } else store.save();
  }

  // B2 luôn chạy sau khi nhóm tiến trình đã thoát, trước mọi thao tác commit/gộp.
  async function handoff(L, end) {
    const { run, ticket: t } = L;
    const { code, cause, minutes } = run.stopReason;
    const rotate = cause === 'quota' && (Boolean(L.account) || profiles.size > 0);
    const sanitize = L.account || rotate ? safeAccountText : maskEmails;
    const reason = sanitize(run.stopReason.reason);
    run.stopReason.reason = reason;
    // 429 kết thúc lượt của profile này. Các lần luân chuyển tài khoản không
    // phải các lần thử lại cùng lỗi của watchdog trên phần việc đang dở.
    const attempt = rotate ? 1 : (t.b2Count || 0) + 1;
    if (!rotate) t.b2Count = attempt;
    if (cause === 'exit') t.attempts++;
    delete t.fixAfterReview;
    run.summary = `${code} · ${reason} · ${minutes.toFixed(2)} phút`;
    const diagnosis = `B2 ${rotate ? 'hết hạn mức' : 'lần ' + attempt} · ${run.id} · ${run.summary}`;
    note(t, 'hệ thống', diagnosis, 'error');
    try {
      const watch = {
        attempts: L.watch.attempts.map(a => ({ ...a, cmd: sanitize(a.cmd), result: a.result ? sanitize(a.result) : a.result })),
        errors: new Map([...L.watch.errors].map(([key, count]) => [sanitize(key), count])),
        findings: L.watch.findings.map(sanitize),
      };
      const decision = L.decision && {
        ...L.decision,
        ...(L.decision.summary ? { summary: sanitize(L.decision.summary) } : {}),
        ...(L.decision.note ? { note: sanitize(L.decision.note) } : {}),
      };
      const source = L.account || rotate ? {
        ...L, watch, decision, lastText: sanitize(L.lastText),
        ticket: safeAccountRecord({ ...t, b2Count: attempt }),
        scopeTracker: {
          report: async git => (await L.scopeTracker.report(git)).split('\n').map(safeAccountText).join('\n'),
        },
      } : { ...L, watch, decision, lastText: sanitize(L.lastText), ticket: { ...t, b2Count: attempt } };
      run.handover = await writeHandover(dataDir, source, isDirect(t.projectId) ? null : G.git);
      t.handover = run.handover;
    } catch (err) {
      notifyCommander(t, diagnosis + ' · Không ghi được bàn giao: ' + sanitize(err.message));
      throw err;
    }
    // Công bố kết quả cùng lượt với thông báo và người nhận, sau khi file đã ghi xong.
    if (rotate) {
      // Tick đọc lại quota sau khi file đã sẵn sàng. Ghế đang bận vẫn có thể tiếp sức.
      t.quotaRetryKind = L.agent.kind;
      note(t, 'hệ thống', 'Đã ghi bàn giao. Ưu tiên tài khoản còn hạn mức của ' + KINDS[L.agent.kind].label, 'reroute');
      if (L.mode === 'review') startReviewWait(t);
      t.status = L.mode === 'review' ? 'review' : 'todo';
    } else t.status = routeHandover(L, diagnosis + '\n' + run.handover);
    Object.assign(run, end);
  }

  function routeHandover(L, report) {
    const { run, ticket: t, agent, mode } = L;
    const { code, cause, reason } = run.stopReason;
    const roster = rosterFor(t.projectId);
    const lead = roster.find(a => a.role === 'lead' && a.id === agent.reportsTo)
      || roster.find(a => a.role === 'lead' && !a.standby) || roster.find(a => a.role === 'cto');
    const split = ['S1', 'S2'].includes(code);
    if (t.b2Count >= 3) {
      notifyCommander(t, report + '\nB4: Giảm phạm vi, hủy hoặc đổi người.');
      return 'blocked';
    }
    if (t.b2Count === 2 || split) {
      const body = report + '\nLead ghi nhận phần đã đạt, tách phần còn lại thành vé nhỏ hơn hoặc đổi cách làm.';
      if (lead) sendMessage({ from: 'hệ thống', to: lead.id, projectId: t.projectId, ticketId: t.id, subject: (t.b2Count === 2 ? 'B4' : 'B3') + ' · ' + t.id, body });
      else notifyCommander(t, body);
    }
    if (cause === 'permission' || cause === 'config') {
      note(t, 'hệ thống', reason, 'block');
      notifyCommander(t, report);
      return 'blocked';
    }
    if (t.b2Count === 2 || split) {
      if (cause !== 'exit' && mode === 'work' && !t.delegatedBy && lead?.role === 'lead' && lead.id !== agent.id && hasQuota(lead) && hasCLI(lead)) {
        t.assignee = lead.id;
        note(t, 'hệ thống', 'Giao Lead ' + lead.id + ' tách vé hoặc đổi cách làm.', 'reroute');
        return 'todo';
      }
      return 'blocked';
    }
    if (L.peer && cause === 'quota') {
      t.reviewer = '';
      startReviewWait(t);
      return 'review';
    }
    if (cause === 'empty') { notifyCommander(t, report); return 'blocked'; }
    if (cause === 'exit' && mode === 'work') {
      // Thử lại lỗi kết nối tạm thời một lần. B4 sẽ dừng ở lần thứ hai.
      return 'todo';
    }
    const usage = budget(), order = kindOrder(db().settings);
    const skill = role => ['dev', 'backend'].includes(role) ? 'server' : role;
    const score = a => Number(usage[quotaPool(a)]?.pct >= TIGHT_PCT) * 100 +
      Number(runningFor(a.id) >= (a.maxParallel || 1)) * 20 +
      Number((a.model || a.kind) === (agent.model || agent.kind)) * 10 + order.indexOf(a.kind);
    // Khi nguồn dùng CLI tùy chỉnh, không tự gửi bàn giao sang CLI dò thấy trên
    // máy nếu chưa có cấu hình hoặc thông tin tài khoản cho CLI đó.
    const configured = a => !db().settings.bins?.[agent.kind] || db().settings.bins[a.kind] || usage[a.kind]?.known;
    // Vé giao đích danh qua CTO không được tự chuyển sang pool.
    const candidates = mode === 'review' ? roster.filter(a => canReview(a, t))
      : t.delegatedBy ? [] : t.skill ? poolMembers(t) : roster.filter(a => skill(a.role) === skill(agent.role));
    const next = candidates.filter(a => configured(a) && a.id !== agent.id && (cause !== 'quota' || quotaPool(a) !== quotaPool(agent)) &&
      hasQuota(a, usage) && !(a.kind === 'agy' && L.lane?.reader) && hasCLI(a))
      .sort((a, b) => score(a) - score(b))[0];
    if (next) {
      if (mode === 'review') t.reviewer = next.id;
      else {
        t.assignee = next.id;
        t.attempts = 0;
        t.reviewer = '';
        delete t.poolWaitSince;
      }
      const text = 'B3 · ' + agent.id + ' → ' + next.id + ' · ' + run.handover;
      note(t, 'hệ thống', text, 'reroute');
      if (cause === 'quota') notifyCommander(t, agent.name + ' hết hạn mức. ' + text);
      return mode === 'review' ? 'review' : 'todo';
    }
    if (cause === 'quota') notifyQuota(t, agent, reason);
    else notifyCommander(t, report + '\nThiếu người tiếp sức phù hợp.');
    return 'blocked';
  }

  async function finish(L, code) {
    const { run, ticket: t, agent, mode } = L;
    const project = store.project(t.projectId);
    const hasReport = L.lastText.trim() || L.decision?.summary?.trim() || (L.decision && L.decision.type !== 'done');
    const empty = !L.stopped && !L.quotaRejected && !hasReport && !L.spawnError && code === 0 && L.result?.ok !== false;
    const ok = !L.quotaRejected && !empty && !L.denied && !L.spawnError && code === 0 && L.result?.ok !== false && !L.stopped;
    const end = { status: L.stopped ? 'stopped' : ok ? 'ok' : 'error', endedAt: now(), exitCode: code };
    // Ngưỡng vận hành trên input mở rộng của một lượt, gồm cả cache đọc.
    const limit = run.intent === 'message' ? 100_000 : run.intent === 'coordination' ? 250_000 : 2_000_000;
    if (run.usage.I >= limit) {
      note(t, 'hệ thống', `Lượt ${run.id} dùng ${run.usage.I} token đầu vào (gồm cache), đạt ngưỡng ${limit}.`, 'warning');
    }
    let d = L.decision;
    if (!d && (L.lane?.reader || L.peer) && mode === 'review' && ok) {
      const verdict = /^(DUYỆT|TRẢ LẠI):[ \t]*(.+)$/u.exec(L.lastText.trim());
      if (verdict) d = { type: verdict[1] === 'DUYỆT' ? 'approve' : 'reject', note: verdict[2].slice(0, 4000) };
    }
    run.summary = d?.summary || d?.note || d?.reason || (L.spawnError ? `Không chạy được: ${L.spawnError}` : '') || L.lastText.slice(0, 2000);
    if (L.shardRequests) await Promise.allSettled(L.shardRequests);
    const failed = failedShards(await awaitShards(t));

    if (L.cancelled) {
      Object.assign(run, end);
      if (t.worktree && !isDirect(project)) await G.removeWorktree(project.repoPath, t.worktree);
      t.worktree = '';
      await onResolved(t);
      return;
    }

    const diagnostics = [L.result?.ok === false && L.result.text, L.spawnError,
      ...run.tail.filter(line => line.startsWith('⚠️')).map(line => line.slice(3))].filter(Boolean);
    if (!run.stopReason && !L.stopped && !ok) {
      const config = diagnostics.find(line => CONFIG_ERROR.test(line));
      const quota = diagnostics.find(isQuotaError);
      const cause = L.denied ? 'permission' : quota ? 'quota' : config ? 'config' : empty ? 'empty' : 'exit';
      const sanitize = L.account ? safeAccountText : maskEmails;
      const reason = sanitize(L.denied || quota || config || (empty ? 'CLI kết thúc nhưng không có báo cáo bằng văn bản hoặc qua HQ.'
        : 'CLI thoát lỗi (mã ' + code + '): ' + (L.spawnError ? run.summary : diagnostics.at(-1) || run.summary)));
      if (quota) markQuota(L, undefined, quota);
      run.stopReason = { code: 'S4', cause, reason, at: end.endedAt, minutes: (end.endedAt - run.startedAt) / 60000 };
    }
    if (run.stopReason) {
      if (run.stopReason.cause === 'quota') end.status = 'error';
      else if (end.status === 'ok') end.status = 'stopped';
      return handoff(L, end);
    }
    Object.assign(run, end);
    if (ok) delete t.handover;
    if (failed && ok && d?.type !== 'block' && mode === 'work') {
      t.rejects++;
      t.status = 'todo';
      note(t, 'hệ thống', 'Shard E2E không đạt: ' + failed + '. Xem kết quả và chạy lại shard trước khi bàn giao.', 'reject');
      return;
    }

    // Chỉ server commit. Lượt rà soát bảo mật chỉ bàn giao phát hiện, không đưa thay đổi vào hàng gộp.
    // (Dự án làm trực tiếp: không commit; vai trò chỉ đọc đã chạy ở chế độ chỉ đọc của CLI.)
    if (isDirect(project)) { /* không dùng git */ } else if (L.peer) {
      const current = await G.git(t.worktree, ['rev-parse', 'HEAD']);
      const changes = await G.git(t.worktree, ['status', '--porcelain']);
      if (changes.out || current.out !== L.peerHead) {
        t.status = 'blocked'; t.reportOnlyViolation = true; run.status = 'error';
        run.summary = 'Peer review đã đổi worktree. Trả về Dev để kiểm tra và chạy lại cổng nghiệm thu.';
        note(t, 'hệ thống', run.summary, 'error');
        notifyCommander(t, run.summary);
        return;
      }
    } else if (ROLES[agent.role]?.readOnly) {
      const changes = await G.git(t.worktree, ['status', '--porcelain']);
      if (changes.out || await G.aheadCount(project.repoPath, t.branch)) {
        t.status = 'blocked';
        t.reportOnlyViolation = true;
        run.status = 'error';
        run.summary = 'Vai trò rà soát đã tạo thay đổi trong worktree. Cần kiểm tra thủ công.';
        note(t, 'hệ thống', run.summary, 'error');
        return;
      }
    } else {
      try {
        await G.commitAll(t.worktree, `${t.id}: ${t.title}\n\n${agent.name} (${agent.kind})${mode === 'review' ? ' — review' : ''}`, { scope: t.scope });
        if (mode === 'work' && ok) delete t.reportOnlyViolation;
      }
      catch (err) {
        t.status = 'blocked';
        run.status = 'error';
        run.summary = `Commit lỗi: ${err.message}`;
        note(t, 'hệ thống', run.summary, 'error');
        notifyCommander(t, run.summary);
        return;
      }
    }
    const gated = !isDirect(project) && mode === 'work' && t.kind !== 'msg' && t.accept?.length;
    if (gated) {
      const diff = await G.git(project.repoPath, ['diff', '--name-only', '--no-renames', '-z', `${G.INTEGRATION}...${t.branch}`, '--']);
      t.files = diff.out.split('\0').filter(Boolean);
    } else t.files = isDirect(project) ? [] : await G.changedFiles(project.repoPath, t.branch);

    if (mode === 'review') {
      if (d?.type === 'reject' && ok) {
        t.rejects++;
        note(t, agent.id, `Trả lại: ${d.note}`, 'reject');
        if (t.rejects >= 3) { t.status = 'blocked'; note(t, 'hệ thống', 'Bị trả lại 3 lần — cần commander xem', 'error'); notifyCommander(t, `${t.id} bị trả lại 3 lần, cần bạn xem`); }
        else { t.fixAfterReview = t.reviewSource || null; t.status = 'todo'; }
      } else if (d?.type === 'approve' && ok) {
        note(t, agent.id, `Duyệt${d?.note ? `: ${d.note}` : ' (không ghi nhận xét)'}`, 'approve');
        await complete(t, true);
      } else {
        // reviewer lỗi: để commander tự duyệt
        t.reviewer = '';
        startReviewWait(t);
        requestCommanderReview(t);
        note(t, 'hệ thống', ok ? 'Review chưa có quyết định hợp lệ — chờ commander duyệt' :
          `Review không chạy xong (${run.status}) — chờ commander duyệt`, 'error');
      }
      store.save();
      return;
    }

    if (L.stopped) { t.status = 'blocked'; note(t, 'commander', 'Đã dừng lượt chạy', 'error'); store.save(); return; }
    if (d?.type === 'block') {
      t.status = 'blocked';
      note(t, agent.id, `Cần commander: ${d.reason}`, 'block');
      notifyCommander(t, `${agent.name} cần bạn quyết định ở ${t.id}: ${d.reason}`, agent.id);
      store.save();
      return;
    }
    t.result = run.summary;
    if (d?.evidence) t.evidence = { ...d.evidence, by: agent.id, runId: run.id };
    else delete t.evidence;
    note(t, agent.id, `Xong lượt: ${t.result.slice(0, 1500)}`, 'done');
    const kids = childrenOf(t);
    if (kids.length) t.childResults = childResults(kids);
    t.acceptedChildren = d?.acceptChildren === true && canAcceptChildren(t, agent) && Boolean(d.evidence);
    if (kids.some(missingReplacement)) {
      t.status = 'blocked';
      note(t, 'hệ thống', 'Cần tạo ticket thay thế bằng --replaces trước khi hoàn tất', 'block');
      notifyCommander(t, 'Cần vé thay thế cho ticket con đã hủy');
      store.save();
      return;
    }
    const openKids = kids.filter(k => !fulfilled(k));
    if (openKids.length) {
      t.aggregate = d?.aggregate === true;
      t.status = 'waiting';
      note(t, 'hệ thống', `Chờ ${openKids.length} ticket con: ${openKids.map((k) => k.id).join(', ')}`);
      store.save();
      return;
    }
    // Làm trực tiếp: không có diff git để duyệt; Lead/CTO kiểm tra kết quả khi tổng hợp việc con
    const ahead = isDirect(project) ? 0 : await G.aheadCount(project.repoPath, t.branch);
    if (gated) {
      if (d?.type !== 'done') {
        t.status = 'todo';
        note(t, 'hệ thống', 'Dùng hq done để gửi ticket qua cổng nghiệm thu.', 'error');
      } else await runTicketGate(t, run);
    } else if (ahead > 0 && db().settings.requireReview !== false) {
      const reviewer = pickReviewer(t);
      t.reviewSource = run.id;
      t.status = 'review'; t.reviewer = reviewer?.id || '';
      startReviewWait(t);
      if (!reviewer) requestCommanderReview(t);
      note(t, 'hệ thống', reviewer ? `Chuyển review cho ${reviewer.name}` : 'Chờ bạn duyệt trong Bảng lệnh');
    } else await complete(t);
    store.save();
  }

  async function runTicketGate(t, run) {
    const record = { startedAt: now(), endedAt: null, ok: null };
    (t.gates ||= []).push(record);
    store.save();
    let result;
    try {
      const gate = await workflowModule('gate');
      if (!gate) throw new Error('Mô-đun cổng nghiệm thu chưa có trong bản chạy này');
      result = await gate.runGate({ ticket: t, files: t.files, cwd: fs.realpathSync(t.worktree) });
    } catch (err) { result = { ok: false, log: err.message }; }
    record.endedAt = now();
    record.ok = result.ok === true;
    note(t, 'hệ thống', `Cổng nghiệm thu ${record.ok ? 'đạt' : 'không đạt'}\n${String(result.log || '')}`, 'gate');
    if (!record.ok) {
      t.rejects++;
      t.status = 'todo';
      return;
    }
    t.peerReview = t.risk === 'high' || Boolean(result.highRisk);
    if (t.peerReview) {
      t.reviewSource = run.id;
      t.reviewer = '';
      t.status = 'review';
      startReviewWait(t);
    } else {
      note(t, 'hệ thống', 'Tự duyệt sau cổng nghiệm thu', 'approve');
      await complete(t, true);
    }
  }

  /** ticket được duyệt: gộp vào hq/integration (nếu bật tự gộp), đánh thức ticket cha, báo người giao */
  async function complete(t, approved = false) {
    if (t.reportOnlyViolation) throw new Error('Ticket rà soát có thay đổi chưa được xử lý. Giao lại cho Dev để kiểm tra.');
    const project = store.project(t.projectId);
    if (childrenOf(t).some(k => !fulfilled(k))) {
      throw new Error('Hãy xử lý các ticket con đang mở trước khi hoàn tất ticket này');
    }
    const failed = failedShards(await awaitShards(t));
    if (failed) throw new Error('Shard E2E chưa đạt: ' + failed);
    finishReviewWait(t);
    const ahead = t.branch ? await G.aheadCount(project.repoPath, t.branch) : 0;
    if (ahead > 0 && db().settings.autoMerge !== false) {
      const r = await G.mergeInto(project.repoPath, t.branch, G.INTEGRATION, `Gộp ${t.id}: ${t.title}`);
      if (!r.ok) {
        t.attempts++;
        t.status = t.attempts > 3 ? 'blocked' : 'todo';
        note(t, 'hệ thống', `Xung đột khi gộp vào ${G.INTEGRATION}${r.conflicts?.length ? ` ở: ${r.conflicts.join(', ')}` : ''}. ${r.message || ''} Hãy chạy \`git merge ${G.INTEGRATION}\` trong worktree, sửa xung đột, kiểm tra lại rồi hq done.`, 'conflict');
        return;
      }
      t.merged = true;
      note(t, 'hệ thống', `Đã gộp vào ${G.INTEGRATION}`);
      await signalMerge(t);
    } else if (ahead === 0) t.merged = true;
    if (t.merged && t.worktree) { if (!isDirect(project)) await G.removeWorktree(project.repoPath, t.worktree); t.worktree = ''; }
    t.status = 'done';
    t.reviewer = t.reviewer || '';
    t.approved = approved;
    t.doneAt = now();
    await onResolved(t);
  }

  async function onResolved(t, report = true) {
    if (report) reportResult(t);
    const parent = t.parentId && store.ticket(t.parentId);
    if (parent && parent.status === 'waiting') {
      const kids = childrenOf(parent);
      parent.childResults = childResults(kids);
      const missing = kids.filter(missingReplacement);
      if (missing.length || kids.every(fulfilled)) {
        const accepted = kids.filter(k => k.status === 'done').every(k =>
          k.evidence && (k.approved || k.acceptedChildren));
        if (!missing.length && parent.aggregate && isDirect(parent.projectId) && accepted) {
          parent.result = kids.filter(k => k.status === 'done').map(k => k.id + ': ' + k.result).join('\n');
          note(parent, 'hệ thống', parent.result, 'done');
          await complete(parent);
        } else if (++parent.wakes > 5) {
          parent.status = 'blocked'; note(parent, 'hệ thống', 'Đánh thức quá 5 lần — cần commander xem', 'error');
        } else {
          parent.status = 'todo';
          note(parent, 'hệ thống', missing.length ? 'Cần --replaces ' + missing.map(k => k.id).join(', ') : 'Mọi ticket con đã xong — đánh thức để tổng hợp');
        }
      }
    }
    store.save();
    kick();
  }

  function reportResult(t) {
    const parent = t.parentId && store.ticket(t.parentId);
    const reporter = memberFor(t.projectId, t.assignee);
    if (t.status === 'done' && t.kind !== 'msg' && reporter?.teamId) {
      const to = t.delegatedBy || (parent && memberFor(t.projectId, parent.assignee)?.id) || reporter.reportsTo || companyCto(db())?.id || 'commander';
      sendMessage({
        from: t.assignee, to: to === reporter.id ? 'commander' : to, subject: `${t.id} · ${t.title}`,
        body: t.result || t.title, act: 'report', ticketId: t.id, projectId: t.projectId,
      });
    } else if (!t.parentId && t.createdBy === 'commander' && t.status === 'done') notifyCommander(t, `${t.id} xong: ${t.title}\n\n${t.result || ''}`, t.assignee, 'done');
    else if (t.status === 'done' && t.createdBy && t.createdBy !== 'commander' && t.createdBy !== parent?.assignee && memberFor(t.projectId, t.createdBy)) {
      sendMessage({ from: t.assignee, to: t.createdBy, subject: `${t.id} đã xong`, body: t.result || t.title, act: 'inform', ticketId: t.id, projectId: t.projectId, hops: (t.hops || 0) + 1 });
    }
  }

  function notifyQuota(t, agent, reason) {
    const text = `${agent.name} (${KINDS[agent.kind]?.label || agent.kind}) hết hạn mức: ${reason.slice(0, 300)}. Chờ hạn mức mở lại rồi bấm "Chạy lại", hoặc giao lại cho agent khác trong phòng ban.`;
    note(t, 'hệ thống', text, 'quota');
    notifyCommander(t, `⏳ ${t.id}: ${text}`);
  }

  function blockQuota(t, agent, reason) {
    notifyQuota(t, agent, reason);
    t.status = 'blocked';
    store.save();
  }

  function assignFromPool(t, next, text) {
    note(t, 'hệ thống', text, 'reroute');
    t.assignee = next.id; t.status = 'todo'; t.attempts = 0; t.reviewer = '';
    delete t.poolWaitSince;
    delete t.fixAfterReview;
    store.save();
    kick();
    return next;
  }

  function scheduleAssignee(t, member) {
    const limits = budget();
    if (!hasQuota(member, limits)) {
      const replacement = reroute(t, member, 'trước khi bắt đầu');
      if (!replacement) blockQuota(t, member, 'trước khi bắt đầu');
      return replacement;
    }
    if (!t.skill || t.delegatedBy || t.quotaRetryKind === member.kind || hasFreeSeat(member)) {
      if (t.poolWaitSince !== undefined) { delete t.poolWaitSince; store.save(); }
      return member;
    }
    if (t.poolWaitSince === undefined) { t.poolWaitSince = now(); store.save(); }
    if (now() - t.poolWaitSince < STEAL_AFTER_MS) return member;
    const next = poolMembers(t).find(a => a.id !== member.id && hasFreeSeat(a) && hasQuota(a, limits) && hasCLI(a));
    if (!next) return member;
    return assignFromPool(t, next, `Chờ ${member.name} hơn 5 phút → chuyển ${t.id} cho ${next.name}`);
  }

  // Chuyển nhóm model khi tất cả profile của nhóm hiện tại đã hết hạn mức.
  function reroute(t, member, when) {
    const limits = budget();
    const eligible = a => quotaPool(a) !== quotaPool(member) && hasQuota(a, limits) && hasCLI(a) &&
      !(a.kind === 'agy' && ROLES[a.role]?.readOnly) &&
      (!t.quotaRetryKind || !db().settings.bins?.[member.kind] || db().settings.bins[a.kind] || profiles.has(quotaPool(a)) || limits[a.kind]?.known);
    const choices = !t.skill || t.delegatedBy ? [] : poolMembers(t).filter(eligible);
    const backup = !t.skill && !t.delegatedBy && pickBackup(db(), member, limits, outMarks, now(),
      a => memberFor(t.projectId, a.id) && eligible(a));
    const order = kindOrder(db().settings);
    const sameRole = (profiles.has(quotaPool(member)) || t.quotaRetryKind) && !t.skill && !t.delegatedBy && rosterFor(t.projectId)
      .filter(a => a.role === member.role && eligible(a))
      .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))[0];
    const next = choices.find(hasFreeSeat) || choices[0] || (backup && memberFor(t.projectId, backup.agent.id)) || sameRole;
    if (!next) return null;
    const text = `⏳ ${member.name} (${KINDS[member.kind]?.label || member.kind}) hết hạn mức ${when} → chuyển ${t.id} cho ${next.name} (${KINDS[next.kind]?.label || next.kind}${next.standby ? ', Nhóm dự phòng' : ''})`;
    assignFromPool(t, next, text);
    notifyCommander(t, text);
    store.save();
    return next;
  }

  function requestCommanderReview(t) {
    if (t.commanderReviewRequested) return;
    t.commanderReviewRequested = true;
    notifyCommander(t, 'Thiếu người review hoặc chưa có quyết định hợp lệ. CEO vui lòng duyệt ticket.');
  }

  function notifyCommander(t, text, from = 'hệ thống', act = 'inform') {
    sendMessage({ from, to: 'commander', subject: t ? `${t.id} · ${t.title}` : '', body: text, act, ticketId: t?.id || null, projectId: t?.projectId || null });
  }

  function stopRun(runId) {
    const L = live.get(runId);
    if (!L) return false;
    L.stopped = true;
    L.background?.stop(L.run.stopReason?.reason || 'dừng lượt ' + runId);
    if (L.tree) L.tree.stop();
    else L.drain ||= drainGroup(L.child.pid);
    return true;
  }

  // ---------- thao tác của commander ----------
  function commanderAction(id, op, options) {
    return ticketAction(id, op, options, 'commander');
  }

  async function ticketAction(id, op, { note: text = '', to, dependsOn, scope } = {}, by) {
    const t = store.ticket(id);
    if (!t) throw new Error('Không có ticket');
    if (commanderActions.has(id)) throw new Error('Ticket đang xử lý yêu cầu khác');
    commanderActions.add(id);
    try { return await applyCommanderAction(t, op, text, to, by, dependsOn, scope); }
    finally { commanderActions.delete(id); kick(); }
  }

  async function applyCommanderAction(t, op, text, to, by, dependsOn, scope) {
    if (t.recoveryHold) {
      if (op !== 'retry' || text.trim() !== 'đã kiểm tra tiến trình' || groupExists(t.groupPid, platform) ||
          (t.windowsJob && await windows.inspect(t.windowsJob))) throw new Error('Cần xác minh nhóm tiến trình cũ trước khi chạy lại');
      if (!t.recoveryHold) throw new Error('Một yêu cầu khác đã mở lại ticket');
      delete t.recoveryHold; delete t.groupPid; delete t.windowsJob; delete t.directRoot; delete t.shardsActive;
    }
    if (starting.has(t.lock)) throw new Error('Ticket đang chuẩn bị worktree. Hãy thử lại khi lượt chạy xuất hiện.');
    const busy = Boolean(t.lock && live.has(t.lock));
    if (t.replacedBy && op !== 'cancel') throw new Error('Ticket đã có vé thay thế');
    switch (op) {
      case 'depends': {
        if (t.lock || db().runs.some(r => r.ticketId === t.id) ||
            t.notes?.some(n => /^Bắt đầu (làm|review) \(R-\d+\)$/.test(n.text))) throw new Error('Ticket đã có lượt chạy');
        if (!Array.isArray(dependsOn)) throw new Error('Danh sách phụ thuộc không hợp lệ');
        const next = [...new Set(dependsOn)];
        const ancestors = new Set();
        for (let parent = store.ticket(t.parentId); parent && !ancestors.has(parent.id); parent = store.ticket(parent.parentId)) ancestors.add(parent.id);
        for (const id of next) {
          if (store.ticket(id)?.projectId !== t.projectId) throw new Error(`Không có ticket ${id} trong dự án này`);
          if (ancestors.has(id)) throw new Error(`Ticket con không thể chờ ticket cấp trên ${id}`);
          const pending = [id], seen = new Set();
          while (pending.length) {
            const current = effectiveTicket(store, store.ticket(pending.pop()));
            if (!current) continue;
            if (current.id === t.id) throw new Error('Phụ thuộc tạo vòng');
            if (seen.has(current.id)) continue;
            seen.add(current.id);
            pending.push(...(current.dependsOn || []));
            pending.push(...childrenOf(current).filter(child => !fulfilled(child)).map(child => child.id));
          }
        }
        note(t, by, `Đổi phụ thuộc: ${JSON.stringify(t.dependsOn || [])} → ${JSON.stringify(next)}`);
        t.dependsOn = next;
        break;
      }
      case 'scope': {
        if (t.lock || db().runs.some(r => r.ticketId === t.id) ||
            t.notes?.some(n => /^Bắt đầu (làm|review) \(R-\d+\)$/.test(n.text))) throw new Error('Ticket đã có lượt chạy');
        if (!Array.isArray(scope)) throw new Error('Scope phải là mảng tối đa 64 đường dẫn');
        const next = normalizeScope(store.project(t.projectId).repoPath, scope);
        note(t, by, `Đổi scope: ${JSON.stringify(t.scope || [])} → ${JSON.stringify(next)}`);
        t.scope = next;
        break;
      }
      case 'approve':
        if (t.status !== 'review' && t.status !== 'blocked' && t.status !== 'waiting') throw new Error('Ticket không ở trạng thái chờ duyệt');
        if (busy) throw new Error('Đang có lượt chạy');
        note(t, 'commander', `Commander duyệt${text ? `: ${text}` : ''}`, 'approve');
        await complete(t, true);
        break;
      case 'reject':
        if (busy) throw new Error('Đang có lượt chạy');
        if (t.status === 'review') t.fixAfterReview = t.reviewSource || null;
        else delete t.fixAfterReview;
        finishReviewWait(t);
        note(t, 'commander', text || 'Cần làm lại', 'commander');
        t.status = 'todo'; t.reviewer = '';
        break;
      case 'retry':
      case 'unblock':
        if (busy) throw new Error('Đang có lượt chạy');
        delete t.fixAfterReview;
        finishReviewWait(t);
        if (text) note(t, 'commander', text, 'commander');
        t.status = 'todo'; t.attempts = 0;
        break;
      case 'cancel':
        if (busy && live.get(t.lock).finishing) throw new Error('Lượt chạy đang kết thúc');
        finishReviewWait(t);
        t.status = 'cancelled'; note(t, 'commander', text || 'Đã hủy');
        if (busy) {
          live.get(t.lock).cancelled = true;
          stopRun(t.lock);
          break;
        }
        {
          const p = store.project(t.projectId);
          await awaitShards(t);
          if (t.worktree && p && !isDirect(p)) await G.removeWorktree(p.repoPath, t.worktree);
          t.worktree = '';
        }
        await onResolved(t);
        break;
      case 'reassign':
        if (busy) throw new Error('Đang có lượt chạy');
        assigneeInProject(to, t.projectId);
        note(t, by, `Giao lại cho ${to}`);
        t.assignee = to;
        delete t.poolWaitSince;
        delete t.fixAfterReview;
        if (t.status === 'blocked') { t.status = 'todo'; t.attempts = 0; t.reviewer = ''; }
        break;
      case 'merge': {
        if (isDirect(t.projectId)) throw new Error('Dự án làm trực tiếp trong thư mục, không có nhánh để gộp');
        if (busy) throw new Error('Đang có lượt chạy');
        if (t.reportOnlyViolation) throw new Error('Ticket rà soát cần Dev kiểm tra thay đổi trước khi gộp');
        const p = store.project(t.projectId);
        const failed = failedShards(await awaitShards(t));
        if (failed) throw new Error('Shard E2E chưa đạt: ' + failed);
        const r = await G.mergeInto(p.repoPath, t.branch, G.INTEGRATION, `Gộp ${t.id}: ${t.title}`);
        if (!r.ok) throw new Error(`${r.message}${r.conflicts?.length ? `: ${r.conflicts.join(', ')}` : ''}`);
        const newlyMerged = !t.merged;
        t.merged = true; note(t, 'commander', `Đã gộp vào ${G.INTEGRATION}`);
        if (newlyMerged) await signalMerge(t);
        if (t.status === 'done' && store.ticket(t.parentId)?.status === 'waiting') await onResolved(t, false);
        break;
      }
      case 'stop':
        if (!busy) throw new Error('Không có lượt chạy');
        if (live.get(t.lock).finishing) throw new Error('Lượt chạy đang kết thúc');
        stopRun(t.lock);
        break;
      default: throw new Error('Thao tác không hợp lệ');
    }
    store.save();
    return t;
  }

  const desk = createDesk({ store, dir: dataDir, sendMessage, note, kick });

  // ---------- API cho agent (lệnh hq) ----------
  function runByPass(pass) {
    for (const L of live.values()) if (L.run.pass === pass) return L;
    return null;
  }

  function managesTicket(agent, ticket) {
    const parents = new Set();
    for (let parent = store.ticket(ticket.parentId); parent && parent.projectId === ticket.projectId && !parents.has(parent.id);
      parent = store.ticket(parent.parentId)) {
      if (parent.assignee === agent.id) return true;
      if (['lead', 'cto'].includes(memberFor(ticket.projectId, parent.assignee)?.role)) return false;
      parents.add(parent.id);
    }
    const assigned = memberFor(ticket.projectId, ticket.assignee);
    return ticket.assignee === agent.id || (assigned && canDelegate(agent, assigned));
  }

  async function queueVerificationShard(L, { shard, spec }, shardModule) {
    const { ticket: t, agent } = L;
    const shards = await shardModule;
    if (L.finishing || L.stopped || L.cancelled) throw new Error('Phiên hq đã kết thúc');
    const queued = shards.queueShard({ cwd: t.worktree, ticket: t.id, shard, spec, outputRoot: path.join(dataDir, 'verify'), onReport: text => {
      note(t, 'hệ thống', text, 'verify');
      if (memberFor(t.projectId, agent.id)) sendMessage({ from: 'hệ thống', to: agent.id, subject: `Kết quả E2E ${t.id}`, body: text, ticketId: t.id, projectId: t.projectId });
      store.save();
    } });
    if (!t.shardsActive) { t.shardsActive = true; store.flush(); }
    return queued;
  }

  async function agentOp(pass, op, a = {}) {
    const L = runByPass(pass);
    if (!L || L.stopped || L.cancelled || L.finishing) throw new Error('Phiên hq không hợp lệ hoặc đã kết thúc');
    const { agent, ticket: t, mode } = L;
    if (L.account) a = safeAccountRecord(a);
    const role = ROLES[agent.role];
    const readOnly = L.peer || (L.lane?.reader ?? role?.readOnly);
    const p = agent.perms || {};
    const project = store.project(t.projectId);
    switch (op) {
      case 'verify-status':
        return L.run.verification || 'Chưa có lượt xác minh nền';
      case 'verify':
        if (readOnly) throw new Error('Chỉ lượt ghi đang chạy được xác minh');
        if (!['test', 'build', 'e2e'].includes(a.kind)) throw new Error('Chọn test, build hoặc e2e');
        if (L.lane && t.scope?.length && a.kind !== 'test') throw new Error('Build Next có thể cập nhật cấu hình chung. Giao ticket xác minh toàn dự án sau các việc ghi.');
        if (a.background && a.kind === 'e2e') throw new Error('E2E dùng hàng đợi riêng');
        if (L.verifying) throw new Error('Lượt này đang xác minh');
        if (a.kind === 'e2e') {
          const shardModule = workflowModule('shards');
          if (shardModule) {
            const pending = queueVerificationShard(L, a, shardModule);
            (L.shardRequests ||= new Set()).add(pending);
            try { return await pending; }
            finally { L.shardRequests.delete(pending); }
          }
          // Bản cũ chưa có hàng đợi giữ giao thức verify mặc định.
          if (a.shard !== undefined || a.spec !== undefined) throw new Error('Mô-đun hàng đợi E2E chưa có trong bản chạy này');
        }
        if (a.shard !== undefined || a.spec !== undefined) throw new Error('Chỉ verify e2e hỗ trợ --shard và --spec');
        if (L.shardRequests?.size || t.shardsActive) throw new Error('Lượt này đã giao E2E cho máy chủ');
        if (!L.verifyOwner) reserveVerify(L, t.worktree);
        L.verifyOwner = true;
        if (a.background) {
          const label = 'hq verify ' + a.kind;
          const worker = backgroundVerify({ cwd: t.worktree, ticket: t.id, kind: a.kind, runId: L.run.id, drainGroup, write: L.writeLog });
          L.background = worker;
          L.verifying = true;
          L.run.verification = label + ' đang chạy ở nền';
          worker.done = worker.done.then(({ ok, detail }) => {
            L.verifying = false;
            L.background = null;
            L.run.verification = label + (ok ? ' đạt' : ' lỗi (' + detail + ')');
            note(t, 'hệ thống', L.run.verification, 'verify');
            store.save();
          });
          store.save();
          return L.run.verification + '. Xem bằng hq verify status.';
        }
        L.verifying = true;
        return { cwd: t.worktree, ticket: t.id };
      case 'verify-end':
        if (L.background) throw new Error('Server đang xác minh ở nền');
        L.verifying = false;
        return 'Đã kết thúc lệnh xác minh';
      case 'ci-status': {
        const service = await ciFor();
        return service ? service.status(project.id) : 'Mô-đun CI chưa có trong bản chạy này';
      }
      case 'whoami': return `${agent.id} (${agent.name}) · ${role?.label || agent.role} · ticket ${t.id} · ${mode}`;
      case 'team': {
        const u = mode === 'work' && role?.commandPriority ? budget() : null;
        const members = rosterFor(project.id).filter(x => !a.id || x.id === a.id);
        return members.map((x) => {
          const n = runningFor(x.id);
          const pct = u?.[quotaPool(x)]?.pct;
          const quota = !u ? '' : isOut(u, outMarks, x, now()) ? 'HẾT hạn mức' : pct != null ? `hạn mức đã dùng ${pct}%` : 'hạn mức chưa rõ';
          const q = db().tickets.filter((k) => k.projectId === project.id && k.assignee === x.id && ['todo', 'doing'].includes(k.status)).length;
          const info = ROLES[x.role];
          const department = DEPARTMENTS[info?.department]?.label || '—';
          const availability = n ? 'đang chạy' : resolveBin(x.kind, db().settings) ? 'rảnh' : 'chưa có CLI';
          return `${x.id}\t${x.name}\t${x.positionTitle || info?.label || x.role}${x.standby ? ' (dự phòng)' : ''}\t${department}\t${x.kind}${quota ? '\t' + quota : ''}\t${availability}\t${q} việc chờ${x.id !== agent.id && canDelegate(agent, x) ? '\t(bạn giao được)' : ''}`;
        }).join('\n');
      }
      case 'task-list': {
        const list = db().tickets.filter((k) => k.projectId === project.id && (a.all || !RESOLVED.has(k.status)));
        return list.map((k) => `${k.id}\t${k.status}\t${k.assignee}\t${k.title}${k.parentId ? `\t(con của ${k.parentId})` : ''}`).join('\n') || '(không có ticket)';
      }
      case 'task-show': {
        const k = store.ticket(a.id);
        if (!k || k.projectId !== project.id) throw new Error('Không có ticket');
        if (!a.full) {
          const last = k.notes?.at(-1);
          return [`${k.id} [${k.status}] ${k.title} → ${k.assignee}`,
            `Phạm vi: ${k.scope?.join(', ') || 'Toàn dự án'}`, oneLine(k.body, 180),
            k.result && `Kết quả: ${oneLine(k.result, 180)}`, last && `Gần nhất: ${oneLine(last.text, 140)}`,
            `Chi tiết: hq task show ${k.id} --full`].filter(Boolean).join('\n');
        }
        const log = (k.notes || []).map(n => `- ${new Date(n.at).toLocaleTimeString('vi-VN')} ${n.by} [${n.kind || 'info'}] ${n.text}`).join('\n');
        return `${k.id} [${k.status}] ${k.title}\nGiao cho: ${k.assignee}\nPhạm vi: ${k.scope?.join(', ') || 'Toàn dự án'}\n${k.body}${k.eta ? '\nETA: ' + k.eta + ' phút' : ''}${k.accept?.length ? '\nNghiệm thu: ' + k.accept.join('\n') : ''}${k.handover ? '\nBàn giao: ' + k.handover : ''}${k.plan ? `\n\nKế hoạch:\n${k.plan.text}` : ''}\n\nKết quả: ${k.result || '—'}\nFile: ${(k.files || []).join(', ')}${k.evidence ? `\nBằng chứng: ${JSON.stringify(k.evidence)}` : ''}\n${k.childResults ? `\nTổng hợp con: ${JSON.stringify(k.childResults)}` : ''}${k.checkpoint ? `\nCheckpoint: ${k.checkpoint}` : ''}\nNhật ký gần nhất:\n${log || '—'}`;
      }
      case 'plan-show': {
        return ticketPlans(store, t).map(k => `Kế hoạch ${k.id}:\n${k.plan.text}`).join('\n') || 'Chưa có kế hoạch';
      }
      case 'plan-save': {
        if (!p.plan || mode !== 'work' || t.kind === 'msg') throw new Error('Bạn không có quyền lập kế hoạch cho ticket này');
        const text = typeof a.text === 'string' ? a.text.trim() : '';
        if (!text || text.length > 8000) throw new Error('Kế hoạch cần từ 1 đến 8.000 ký tự');
        const hadPlan = Boolean(t.plan);
        t.plan = { text, by: agent.id, updatedAt: now() };
        note(t, agent.id, hadPlan ? 'Đã cập nhật kế hoạch' : 'Đã lập kế hoạch', 'plan');
        store.save();
        return `Đã lưu kế hoạch cho ${t.id}`;
      }
      case 'qa-bug': {
        if (mode !== 'work' || agent.role !== 'tester' || t.kind === 'msg' || readOnly) throw new Error('Chỉ dùng trong lượt QA');
        if (typeof a.title !== 'string' || !a.title.trim() || typeof a.body !== 'string' || !a.body.trim() || !a.scope?.length) {
          throw new Error('Lỗi QA cần --title, --body và --scope');
        }
        // QA chỉ báo lỗi. Server chọn cấp phụ trách, không cấp quyền phân công hay chạy lệnh cho tester.
        const lead = rosterFor(project.id).find(x => x.role === 'lead' && x.id === agent.reportsTo)
          || rosterFor(project.id).find(x => x.role === 'lead' && !x.standby) || rosterFor(project.id).find(x => x.role === 'cto');
        if (!lead) throw new Error('Chưa có Lead tiếp nhận, báo commander bằng hq block');
        const title = ('QA ' + t.id + ' · ' + a.title.trim()).slice(0, 200);
        const existing = db().tickets.find(k => k.qaSource === t.id && k.title === title && !RESOLVED.has(k.status));
        if (existing) return 'Đã có vé ' + existing.id;
        const fix = createTicket({ projectId: project.id, createdBy: agent.id, parentId: t.parentId,
          assignee: lead.id, title, scope: a.scope, priority: t.priority, accept: t.accept,
          body: 'Xác nhận và giao sửa lỗi này ngay, không chờ QA kết thúc. Kiểm tra lại bằng spec của ' + t.id + '.\n' + a.body });
        fix.qaSource = t.id;
        note(t, agent.id, 'Đã mở vé sửa song song ' + fix.id + ' → ' + lead.id);
        store.save();
        return 'Đã tạo ' + fix.id + ' → ' + lead.id;
      }
      case 'task-reassign': {
        if (mode !== 'work' || readOnly || t.kind === 'msg' || !p.createTicket || !['lead', 'cto'].includes(agent.role)) {
          throw new Error('Chỉ Lead hoặc CTO đang điều phối được giao lại ticket');
        }
        const k = store.ticket(String(a.id || '').toUpperCase());
        if (!k || k.projectId !== project.id) throw new Error('Không có ticket trong dự án này');
        if (k.status !== 'blocked' || k.lock) throw new Error('Chỉ giao lại ticket đang bị chặn và đã dừng lượt');
        const to = assigneeInProject(a.to, project.id);
        if ((k.delegatedBy && k.delegatedBy !== agent.id) || !managesTicket(agent, k) || !canDelegate(agent, to)) {
          throw new Error('Bạn không có quyền giao lại ticket này cho người nhận');
        }
        await ticketAction(k.id, 'reassign', { to: to.id }, agent.id);
        return `Đã giao lại ${k.id} → ${to.id}`;
      }
      case 'task-create': {
        if (!p.createTicket || readOnly || mode === 'review' || (agent.teamId && t.kind === 'msg')) {
          throw new Error('Bạn không có quyền tạo ticket trong lượt này');
        }
        const gate = isDirect(project) ? null : await workflowModule('gate');
        if (L.finishing || L.stopped || L.cancelled) throw new Error('Phiên hq đã kết thúc');
        if (a.skill && !validSkill(a.skill)) throw new Error('Kỹ năng không hợp lệ');
        const to = !a.to && a.skill && !a.directToMember ? poolAssignee({ projectId: project.id, skill: a.skill, createdBy: agent.id }) :
          assigneeInProject(a.to || agent.id, project.id);
        const shortcut = a.directToMember === true;
        const children = childrenOf(t).filter(k => !(k.status === 'cancelled' && (k.replacedBy || k.id === a.replaces)));
        if (children.some(k => k.delegatedBy) || (!shortcut && (t.singleMember || childrenOf(t).some(k => k.delegatedBy)))) throw new Error('Ticket dành cho một thành viên trực tiếp');
        if (shortcut && (agent.role !== 'cto' || !agent.teamId || agent.teamId !== to.teamId || to.standby ||
            to.id === agent.id || to.role === 'lead' || !canAssign(agent, to) || !t.plan || children.length)) {
          throw new Error('Đường tắt cần CTO có kế hoạch, một thành viên trong phòng ban và chưa giao việc con');
        }
        if (!shortcut && !canDelegate(agent, to)) throw new Error(`Bạn không được giao việc cho ${to.id}. Hãy nhắn người có quyền hoặc CEO`);
        if ((agent.role === 'cto' || (agent.teamId && agent.role === 'lead')) && p.plan && t.kind !== 'msg' && to.id !== agent.id && !(agent.role === 'lead' ? ticketPlans(store, t).length : t.plan)) {
          throw new Error('Lưu kế hoạch bằng hq plan save trước khi giao việc');
        }
        if (typeof a.title !== 'string' || !a.title.trim()) throw new Error('Thiếu --title');
        const deps = String(a.depends || '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
        const scope = normalizeScope(project.repoPath, a.scope === undefined ? store.ticket(a.replaces)?.scope : a.scope);
        if (!gate && !isDirect(project) && a.accept !== undefined) throw new Error('Mô-đun cổng nghiệm thu chưa có trong bản chạy này');
        const criteria = gate ? gate.validateTask({ ...a, scope }) : { skill: a.skill, risk: a.risk, accept: a.accept };
        const k = createTicket({ projectId: project.id, title: a.title, eta: a.eta, scope, replaces: a.replaces, delegatedBy: shortcut ? agent.id : '', body: a.body || '', assignee: to.id, createdBy: agent.id, parentId: t.id, dependsOn: deps, priority: a.priority ?? t.priority, hops: (t.hops || 0), ...criteria });
        return `Đã tạo ${k.id} → ${to.id}`;
      }
      case 'msg-send': {
        if (p.message === false) throw new Error('Bạn không có quyền nhắn tin');
        if (!a.to) throw new Error('Thiếu --to');
        const act = !readOnly && ['request', 'query'].includes(a.act) ? a.act : 'inform';
        if (act === 'request' && (a.scope?.length || implementationRequest(a.body) || implementationRequest(a.subject))) {
          if (!Array.isArray(a.scope) || !a.scope.length) throw new Error('Giao triển khai bằng hq task create với --scope và đầu ra');
          return agentOp(pass, 'task-create', { to: a.to, title: a.subject || a.body, body: a.body, scope: a.scope, accept: a.accept, skill: a.skill, risk: a.risk });
        }
        const m = sendMessage({ from: agent.id, to: a.to, scope: a.scope, subject: a.subject || '', body: a.body || '', act, ticketId: t.id, projectId: project.id, hops: (t.hops || 0) + 1 });
        return `Đã gửi ${m.id} tới ${m.to}`;
      }
      case 'inbox': {
        if (a.id) {
          const m = db().messages.find(m => m.id === a.id && visibleMessage(m, agent.id, project.id));
          if (!m) throw new Error('Không có tin nhắn');
          return `[${m.id}] từ ${m.from} (${m.act || 'inform'}): ${m.subject || ''}\n${m.body}`;
        }
        const list = takeInbox(agent.id, project.id);
        store.save();
        return list.length ? [...list.map(inboxPreview), 'hq inbox <M-id> đọc đủ; hq inbox lấy tiếp.'].join('\n') : '(không có tin mới)';
      }
      case 'memory-show': return (project.memory || []).map(m => `(${m.by}) ${m.text}`).join('\n') || '(chưa có ghi chú)';
      case 'memory-add': {
        if (!a.text) throw new Error('Thiếu nội dung');
        (project.memory ||= []).push({ at: now(), by: agent.id, text: String(a.text).slice(0, 1000) });
        if (project.memory.length > 100) project.memory.shift();
        store.save();
        return 'Đã ghi vào bộ nhớ chung';
      }
      case 'checkpoint': {
        if (mode !== 'work' || t.kind === 'msg' || !a.text?.trim()) throw new Error('Checkpoint cần ticket triển khai và nội dung bàn giao');
        L.watch?.checkpoint();
        t.checkpoint = String(a.text).trim().slice(0, 2000);
        note(t, agent.id, t.checkpoint, 'checkpoint');
        store.save();
        return 'Đã ghi checkpoint';
      }
      case 'done':
        if (L.background) throw new Error('Đang xác minh, xem hq verify status');
        if (mode === 'review') throw new Error('Đang review: dùng hq review approve|reject');
        if (a.acceptChildren === true && (!a.evidence || !canAcceptChildren(t, agent))) {
          throw new Error('Nghiệm thu cần Lead/CTO có quyền duyệt, bằng chứng và việc con của người khác đã hoàn tất có bằng chứng');
        }
        L.decision = { type: 'done', acceptChildren: a.acceptChildren === true, aggregate: a.aggregate === true, summary: String(a.text || '').slice(0, 4000), evidence: a.evidence === undefined ? undefined : parseEvidence(a.evidence) };
        return 'Đã ghi nhận. Bạn có thể kết thúc lượt.';
      case 'block':
        L.decision = { type: 'block', reason: String(a.text || 'cần commander').slice(0, 2000) };
        return 'Đã báo commander. Hãy kết thúc lượt.';
      case 'review':
        if (mode !== 'review') throw new Error('Bạn không đang review ticket nào');
        if (!['approve', 'reject'].includes(a.verdict)) throw new Error('Dùng: hq review approve|reject "nhận xét"');
        L.decision = { type: a.verdict, note: String(a.text || '').slice(0, 4000) };
        return a.verdict === 'approve' ? 'Đã duyệt.' : 'Đã trả lại.';
      case 'ask':
      case 'image': {
        if (op === 'image' && readOnly) throw new Error('Lượt chỉ đọc không được ghi ảnh');
        if (!deskOf(db(), project)) throw new Error('Phòng ban của dự án chưa có vị trí Tra cứu & Tạo ảnh. Nhắn CEO nếu cần thêm.');
        return desk.ask({ type: op === 'image' ? 'image' : 'research', question: a.text, out: a.out, agent, ticket: t, project });
      }
      case 'merge': {
        if (!p.merge || readOnly) throw new Error('Bạn không có quyền gộp code');
        const k = store.ticket(String(a.id || '').toUpperCase());
        if (!k || k.projectId !== project.id) throw new Error('Không có ticket');
        if (k.status !== 'done') throw new Error('Chỉ gộp ticket đã xong');
        await commanderAction(k.id, 'merge');
        return `Đã gộp ${k.id}`;
      }
      default: throw new Error(`Lệnh không hỗ trợ: ${op}`);
    }
  }

  const drive = createDriveBridge({ store, desk, createTicket });
  return { drive, rosterFor, createTicket, sendMessage, commanderAction, agentOp, stopRun, shutdown, kick, live, hqBin, runsDir, desk, agentBusy: (id) => runningFor(id) > 0, quota: () => ({ usage: budget(), outMarks: { ...outMarks } }) };
}
