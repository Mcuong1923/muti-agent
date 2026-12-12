// HTTP của bộ điều phối, gắn vào server văn phòng: trang /hq, API /hq/api/* cho commander, /hq/agent/* cho lệnh hq.
// Mọi đường dẫn /hq chỉ nhận kết nối từ chính máy này. Commander gọi API phải kèm header X-HQ (trang web lạ không
// gửi được header này mà không qua CORS), agent phải kèm X-HQ-Pass của lượt chạy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from './store.mjs';
import { relatedRoots } from './lanes.mjs';
import { timeBoxes, stallMetrics } from './watchdog.mjs';
import { createEngine } from './engine.mjs';
import { createAccountsApi } from './accounts-api.mjs';
import { ROLES, DEPARTMENTS, KINDS, defaultPerms, slug } from './roles.mjs';
import { resolveBin, clearBinCache } from './adapters.mjs';
import { modelCatalog, recommendations } from './catalog.mjs';
import { driveSettings } from './drive.mjs';
import { deskSettings } from './desk.mjs';
import { createChat } from './chat.mjs';
import { computeMetrics } from './metrics.mjs';
import { ensureStandby, kindOrder, KIND_ORDER } from './budget.mjs';
import * as G from './git.mjs';
import {
  EFFORTS, companyCto, projectCoordinator, projectRoster,
  parseEffort, setProjectTeam, changeOrganization, openTickets,
} from './organization.mjs';

const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

export function createHq({ dataDir, port, emitHook, isLoopback, usage = () => null, watchdog = {} }) {
  const dir = path.join(dataDir, 'hq');
  const store = createStore(dir);
  const accounts = createAccountsApi({
    dir, resolveBin: kind => resolveBin(kind, store.db.settings), usage,
    getAccountOutUntil: id => store.db.accountOutUntil?.[id],
  });
  const engine = createEngine({ store, dataDir: dir, port, emitHook, usage, watchdog, getAccounts: accounts.getAccounts });
  const chat = createChat({ store, engine });
  const db = () => store.db;

  // ---------- SSE: báo trang /hq có thay đổi ----------
  const clients = new Set();
  let changeTimer = null;
  const announce = () => {
    if (changeTimer) return;
    changeTimer = setTimeout(() => { changeTimer = null; for (const c of clients) c.write('data: {"k":"change"}\n\n'); }, 250);
  };
  store.on('change', announce);

  const json = (res, code, obj) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(obj));
  const body = (req) => new Promise((resolve) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size < 16_000_000) chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { resolve({}); } });
  });

  // Không gửi Gemini API key ra trang web
  const publicSettings = (settings) => {
    const { gemini, ...rest } = settings;
    return { ...rest, timeBoxes: { ...timeBoxes, ...settings.timeBoxes }, driveBridge: driveSettings(settings.driveBridge ?? undefined), gemini: { ...deskSettings(settings), apiKey: undefined } };
  };

  async function projectStatus(p) {
    const repo = await G.isRepo(p.repoPath);
    if (!repo) return { repo: false };
    const ahead = await G.aheadCount(p.repoPath, G.INTEGRATION, p.baseBranch).catch(() => 0);
    return { repo: true, ahead, branch: await G.currentBranch(p.repoPath) };
  }

  async function state() {
    const s = db();
    const projects = await Promise.all(s.projects.map(async (p) => ({
      ...p, status: await projectStatus(p), coordinatorId: projectCoordinator(s, p)?.id || '',
      roster: engine.rosterFor(p.id).map(({ id, role, positionTitle, effort, reportsTo, perms }) => ({ id, role, positionTitle, effort, reportsTo, perms })),
    })));
    const models = modelCatalog(s.settings, announce);
    return {
      settings: publicSettings(s.settings),
      stallMetrics: stallMetrics(s.runs),
      desk: deskSettings(s.settings),
      lookups: (s.lookups || []).slice(-100),
      quota: { ...engine.quota(), order: kindOrder(s.settings) },
      recommend: recommendations(models),
      roles: ROLES,
      departments: DEPARTMENTS,
      teams: s.teams, ctoId: companyCto(s)?.id || '', efforts: EFFORTS, models,
      kinds: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, { ...v, bin: resolveBin(k, s.settings) }])),
      projects,
      agents: s.agents.map((a) => ({ ...a, running: [...engine.live.values()].filter((l) => l.agent.id === a.id).map((l) => ({ run: l.run.id, ticket: l.ticket.id, mode: l.mode })) })),
      tickets: s.tickets,
      messages: s.messages.slice(-300),
      runs: s.runs.map(({ pass, ...r }) => r),
      integration: G.INTEGRATION,
    };
  }

  function upsertAgent(b) {
    const s = db();
    const id = b.id ? slug(b.id) : slug(b.name);
    if (!id) throw new Error('Thiếu tên agent');
    if (!Object.hasOwn(KINDS, b.kind)) throw new Error('Loại agent không hợp lệ');
    if (id === 'commander' || id === 'broadcast') throw new Error('Tên này dành riêng');
    let a = s.agents.find((x) => x.id === id);
    if (!b.id && a) throw new Error('Tên agent đã có. Hãy chọn tên khác.');
    const role = b.role === undefined ? a?.role || 'dev' : b.role;
    if (!Object.hasOwn(ROLES, role) || ROLES[role].desk) throw new Error('Vai trò không hợp lệ');
    if (a && (a.role !== role || a.kind !== b.kind) && engine.agentBusy(id)) {
      throw new Error('Hãy đợi lượt chạy kết thúc trước khi đổi vai trò hoặc CLI của agent');
    }
    const reportsTo = b.reportsTo || '';
    if (reportsTo && !s.agents.some((x) => x.id === reportsTo)) throw new Error('Không tìm thấy người quản lý');
    const seen = new Set([id]);
    for (let manager = reportsTo; manager; manager = s.agents.find((x) => x.id === manager)?.reportsTo) {
      if (seen.has(manager)) throw new Error('Quan hệ báo cáo bị lặp. Hãy chọn người quản lý khác.');
      seen.add(manager);
    }
    if (s.settings.ctoAgentId === id && a?.role === 'cto' && role !== 'cto') {
      throw new Error('Hãy chọn CTO khác ở trang Phòng ban trước khi đổi vai trò này');
    }
    const effort = parseEffort(b.effort ?? a?.effort);
    const defaults = defaultPerms(role);
    const perms = b.perms ? {
      plan: b.perms.plan == null ? defaults.plan : !!b.perms.plan,
      createTicket: !!b.perms.createTicket, review: !!b.perms.review, merge: !!b.perms.merge, message: b.perms.message !== false,
      assign: Array.isArray(b.perms.assign) ? [...new Set(b.perms.assign.map(String))] : [],
    } : (a?.role === role && a.perms ? { ...a.perms } : defaults);
    if (ROLES[role].readOnly) {
      Object.assign(perms, { plan: false, createTicket: false, review: false, merge: false, assign: [] });
    }
    if (!a) { a = { id, createdAt: Date.now() }; s.agents.push(a); }
    Object.assign(a, {
      name: String(b.name || id).trim().slice(0, 40), kind: b.kind, role, model: String(b.model || '').trim().slice(0, 80), effort,
      reportsTo, teamOnly: b.teamOnly == null ? Boolean(a.teamOnly) : Boolean(b.teamOnly), projects: Array.isArray(b.projects) && b.projects.length ? b.projects : ['*'],
      maxParallel: Math.max(1, Math.min(4, Math.trunc(Number(b.maxParallel)) || 1)), autonomy: b.autonomy === 'full' && !ROLES[role].readOnly ? 'full' : 'edits',
      enabled: b.enabled !== false, instructions: String(b.instructions || '').slice(0, 8000),
      perms,
    });
    store.save();
    engine.kick();
    return a;
  }

  /**
   * Hộp thoại vị trí gửi CLI (kind) + model thay vì agentId. Giữ agent đang ngồi nếu vẫn đúng CLI + model,
   * nếu không thì dùng lại agent cùng CLI + model chưa có chỗ trong phòng ban, cuối cùng mới tạo agent mới.
   */
  function positionAgent(b) {
    if (ROLES[b.role]?.desk) return { agentId: '' };
    if (!Object.hasOwn(b, 'kind')) return { agentId: b.agentId };
    const kind = String(b.kind || '');
    if (!kind) return { agentId: '' };
    if (!Object.hasOwn(KINDS, kind)) throw new Error('Loại agent không hợp lệ');
    const s = db();
    const team = s.teams.find((t) => t.id === b.teamId);
    if (!team) throw new Error('Chọn phòng ban cho vị trí');
    const model = String(b.model || '').trim().slice(0, 80);
    const fits = (a) => a && a.kind === kind && (a.model || '') === model && a.enabled !== false && a.id !== companyCto(s)?.id;
    const current = s.agents.find((a) => a.id === team.positions.find((p) => p.id === b.id)?.agentId);
    if (fits(current)) return { agentId: current.id };
    const busy = new Set(team.positions.filter((p) => p.id !== b.id).map((p) => p.agentId));
    const reuse = s.agents.find((a) => fits(a) && !busy.has(a.id));
    if (reuse) return { agentId: reuse.id };

    const role = Object.hasOwn(ROLES, b.role) && b.role !== 'cto' ? b.role : 'dev';
    const label = modelCatalog(s.settings)[kind]?.find((m) => m.id === model)?.label || model || KINDS[kind].label;
    const used = new Set(s.agents.map((a) => a.name));
    let name = label.slice(0, 40);
    for (let i = 2; used.has(name); i++) name = `${label.slice(0, 36)} ${i}`;
    const base = slug(name) || kind;
    let id = base;
    for (let i = 2; ['commander', 'broadcast'].includes(id) || s.agents.some((a) => a.id === id); i++) id = `${base.slice(0, 28)}-${i}`;
    const lead = team.positions.find((p) => p.role === 'lead' && p.id !== b.id)?.agentId;
    const agent = {
      id, name, kind, role, model, effort: '',
      reportsTo: role === 'lead' ? companyCto(s)?.id || '' : lead || '', teamOnly: true, projects: ['*'],
      maxParallel: 1, autonomy: 'edits', enabled: true, instructions: '', perms: defaultPerms(role), createdAt: Date.now(),
    };
    s.agents.push(agent);
    return { agentId: id, created: agent };
  }

  function projectBrief(b) {
    return { objective: String(b.objective || '').trim().slice(0, 4000), requirements: String(b.requirements || '').trim().slice(0, 8000) };
  }

  const localPath = (value) => path.resolve(String(value).replace(/^~(?=\/|$)/, os.homedir()));

  function registeredPath(value) {
    if (!value) return '';
    try {
      return G.existingRealPath(value);
    } catch (err) {
      // Dự án cũ có thể đã bị dời hoặc xóa khỏi đĩa.
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return value;
      throw err;
    }
  }

  async function folders(b) {
    const current = await fs.promises.realpath(localPath(b.path || os.homedir()));
    const entries = await fs.promises.readdir(current, { withFileTypes: true });
    return {
      path: current, parent: path.dirname(current),
      folders: entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .sort((a, b) => a.name.localeCompare(b.name)).map((entry) => ({ name: entry.name, path: path.join(current, entry.name) })),
    };
  }

  async function upsertProject(b) {
    const s = db();
    if (!b.repoPath) throw new Error('Thiếu đường dẫn thư mục dự án');
    const existing = b.id && store.project(b.id);
    if (b.id && !existing) throw new Error('Không có dự án');
    if (Object.hasOwn(b, 'allowedKinds') && (!Array.isArray(b.allowedKinds) || b.allowedKinds.some(k => !KIND_ORDER.includes(k)))) {
      throw new Error('Danh sách CLI dự án không hợp lệ');
    }
    const repoPath = localPath(b.repoPath);
    const workMode = b.workMode === 'direct' || (b.workMode == null && existing?.workMode === 'direct') ? 'direct' : 'git';
    if (!fs.existsSync(repoPath)) {
      if (!b.create) throw new Error(`Không có thư mục ${repoPath} (tick "Tạo mới" để tạo)`);
      if (workMode === 'direct') fs.mkdirSync(repoPath, { recursive: true });
      else await G.initRepo(repoPath);
    }
    if (!fs.statSync(repoPath).isDirectory()) throw new Error('Đường dẫn cần là thư mục');
    const isRepo = await G.isRepo(repoPath);
    const root = G.existingRealPath(isRepo ? await G.topLevel(repoPath) : repoPath);
    const commonGitDir = (dir) => G.git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { allowFail: true })
      .then((r) => r.code === 0 ? G.existingRealPath(r.out) : '');
    const gitDir = isRepo ? await commonGitDir(root) : '';
    let branch = String(b.baseBranch || '').trim() || (isRepo ? await G.currentBranch(root) : 'main');
    if (branch === 'HEAD') branch = 'main';
    const aliases = new Map(gitDir ? await Promise.all(s.projects.map(async (p) => [p.id, await commonGitDir(p.repoPath).catch(() => '')])) : []);
    if (existing && store.project(existing.id) !== existing) throw new Error('Dự án đã được xóa');
    if (workMode === 'direct' && s.projects.some((p) =>
      p !== existing && p.workMode === 'direct' && relatedRoots(p.repoPath, root)
    )) throw new Error('Thư mục direct trùng hoặc lồng với dự án đã đăng ký');
    const sameRoot = (p) => G.sameGitPath(registeredPath(p.repoPath), root);
    const duplicate = s.projects.find((p) => p !== existing && (
      sameRoot(p) || (gitDir && (G.sameGitPath(aliases.get(p.id), gitDir) || G.sameGitPath(registeredPath(p.gitCommonDir), gitDir)))
    ));
    if (duplicate) throw new Error(`Thư mục đã được đăng ký cho dự án "${duplicate.name}"`);
    const name = String(b.name || '').trim().slice(0, 60) || path.basename(root).slice(0, 60);
    const id = existing?.id || slug(name) || `du-an-${s.projects.length + 1}`;
    if (!existing && store.project(id)) throw new Error('Đã có dự án trùng tên');
    if (existing && openTickets(s, id).length && !sameRoot(existing)) throw new Error('Dự án đang có ticket mở');
    const project = existing || { id, memory: [], createdAt: Date.now() };
    setProjectTeam(s, project, String(b.teamId ?? project.teamId ?? ''));
    if (existing && existing.workMode !== workMode && openTickets(s, id).length) throw new Error('Hoàn tất hoặc hủy ticket đang mở trước khi đổi cách làm việc của dự án');
    if (Object.hasOwn(b, 'allowedKinds')) project.allowedKinds = [...new Set(b.allowedKinds)];
    Object.assign(project, { name, repoPath: root, gitCommonDir: gitDir, baseBranch: branch, workMode, ...projectBrief({ ...project, ...b }) });
    if (!existing) s.projects.push(project);
    store.save();
    return project;
  }

  async function handleCommander(req, res, url) {
    const p = url.pathname;
    if (p === '/hq/api/accounts' || p.startsWith('/hq/api/accounts/')) return accounts.handle(req, res, url, json);
    if (req.method === 'GET') {
      if (p === '/hq/api/drive/status') return json(res, 200, engine.drive.status());
      if (p === '/hq/api/state') return json(res, 200, await state());
      if (p === '/hq/api/metrics') return json(res, 200, computeMetrics({ tickets: db().tickets, runs: db().runs, projectId: url.searchParams.get('projectId'), parentId: url.searchParams.get('parentId'), from: url.searchParams.get('from'), to: url.searchParams.get('to') }));
      if (p === '/hq/api/chat/feed') return json(res, 200, { ok: true, items: chat.feed(url.searchParams.get('channel') || 'company') });
      let m;
      if ((m = p.match(/^\/hq\/api\/tickets\/(T-\d+)$/))) {
        const t = store.ticket(m[1]); if (!t) return json(res, 404, { ok: false, error: 'Không có ticket' });
        const pr = store.project(t.projectId);
        const stat = t.branch && pr ? await G.diffStat(pr.repoPath, t.branch).catch(() => '') : '';
        return json(res, 200, { ticket: t, diffStat: stat, runs: db().runs.filter((r) => r.ticketId === t.id).map(({ pass, ...r }) => r) });
      }
      if ((m = p.match(/^\/hq\/api\/tickets\/(T-\d+)\/diff$/))) {
        const t = store.ticket(m[1]); const pr = t && store.project(t.projectId);
        if (!t?.branch || !pr) return json(res, 200, { diff: '' });
        return json(res, 200, { diff: await G.diffText(pr.repoPath, t.branch).catch((e) => e.message) });
      }
      if ((m = p.match(/^\/hq\/api\/runs\/(R-\d+)\/log$/))) {
        const f = path.join(engine.runsDir, `${m[1]}.log`);
        let text = ''; try { text = fs.readFileSync(f, 'utf8'); } catch { /* chưa có */ }
        return json(res, 200, { log: text.length > 400_000 ? `…\n${text.slice(-400_000)}` : text });
      }
      if ((m = p.match(/^\/hq\/api\/projects\/([\w-]+)\/integration-diff$/))) {
        const pr = store.project(m[1]); if (!pr) return json(res, 404, { ok: false });
        return json(res, 200, { stat: await G.diffStat(pr.repoPath, G.INTEGRATION, pr.baseBranch).catch((e) => e.message) });
      }
      return json(res, 404, { ok: false });
    }
    const b = await body(req);
    switch (p) {
      case '/hq/api/drive/open': {
        if (req.method !== 'POST' || Object.keys(b).length || url.search) throw new Error('Chỉ mở thư mục Drive đã cấu hình');
        await engine.drive.open();
        return json(res, 200, { ok: true });
      }
      case '/hq/api/drive/review': {
        if (req.method !== 'POST' || url.search || !b || Object.keys(b).length !== 2 ||
            !Object.hasOwn(b, 'ticketId') || !Object.hasOwn(b, 'diff')) throw new Error('Cần mã ticket và unified diff để gửi rà soát');
        return json(res, 200, engine.drive.review(b));
      }
      case '/hq/api/command': {
        const project = store.project(b.projectId);
        if (!project) throw new Error('Chọn dự án để giao việc');
        const coordinator = projectCoordinator(db(), project);
        const to = b.to || coordinator?.id;
        if (!to) throw new Error(project.teamId ? 'Chọn CTO đang bật ở trang Phòng ban' : 'Chưa có agent nào để nhận lệnh');
        if (b.directToMember === true && (!project.teamId || to !== coordinator?.id)) throw new Error('Chọn CTO của phòng ban cho lệnh một thành viên');
        if (project.teamId && to === coordinator?.id && b.directToMember !== true && !projectRoster(db(), project).some((a) => a.role === 'lead')) {
          throw new Error('Gán Tech Lead đang bật và có quyền làm dự án để nhận kế hoạch từ CTO');
        }
        const title = String(b.title || '').trim() || String(b.body || '').trim().split('\n')[0].slice(0, 120);
        if (!title) throw new Error('Nhập mục tiêu hoặc nội dung lệnh');
        const t = engine.createTicket({ projectId: b.projectId, title, body: b.body || '', assignee: to, createdBy: 'commander', replaces: b.replaces, eta: b.eta, accept: b.accept, scope: b.scope, singleMember: b.directToMember === true && to === coordinator?.id && !!project.teamId, priority: b.priority, dependsOn: b.dependsOn || [] });
        return json(res, 200, { ok: true, ticket: t });
      }
      case '/hq/api/teams/standby': {
        const team = ensureStandby(db());
        store.save(); engine.kick();
        return json(res, 200, { ok: true, team });
      }
      case '/hq/api/chat/channels': return json(res, 200, { ok: true, channels: chat.channels(b.seen && typeof b.seen === 'object' ? b.seen : {}) });
      case '/hq/api/chat/send': return json(res, 200, { ok: true, ...chat.send(b) });
      case '/hq/api/tickets/action': return json(res, 200, { ok: true, ticket: await engine.commanderAction(b.id, b.op, b) });
      case '/hq/api/messages': {
        const m = engine.sendMessage({ from: 'commander', to: b.to, scope: b.scope, subject: b.subject || '', body: b.body || '', act: b.act || 'request', ticketId: b.ticketId || null, projectId: b.projectId || null });
        return json(res, 200, { ok: true, message: m });
      }
      case '/hq/api/messages/read': {
        for (const m of db().messages) if (m.to === 'commander' && (!b.id || m.id === b.id)) m.read = true;
        store.save(); return json(res, 200, { ok: true });
      }
      case '/hq/api/folders': return json(res, 200, await folders(b));
      case '/hq/api/teams':
      case '/hq/api/teams/positions':
      case '/hq/api/teams/cto': {
        const section = p.endsWith('/cto') ? 'cto' : p.endsWith('/positions') ? 'position' : 'team';
        const pick = section === 'position' && b.op !== 'delete' ? positionAgent(b) : null;
        let result;
        try { result = changeOrganization(db(), section, pick ? { ...b, agentId: pick.agentId } : b); }
        catch (err) { if (pick?.created) db().agents = db().agents.filter((a) => a !== pick.created); throw err; }
        store.save();
        engine.kick();
        return json(res, 200, { ok: true, [section === 'cto' ? 'agent' : 'team']: result });
      }
      case '/hq/api/agents': return json(res, 200, { ok: true, agent: upsertAgent(b) });
      case '/hq/api/agents/delete': {
        const s = db();
        if (engine.agentBusy(b.id)) throw new Error('Agent đang làm việc — dừng trước');
        if (s.teams.some((team) => team.positions.some((p) => p.agentId === b.id))) {
          throw new Error('Hãy gỡ agent khỏi các vị trí trong phòng ban trước khi xóa');
        }
        if (s.settings.ctoAgentId === b.id && s.projects.some((p) => p.teamId && openTickets(s, p.id).length)) {
          throw new Error('Các phòng ban đang có ticket mở cần CTO');
        }
        if (s.settings.ctoAgentId === b.id) s.settings.ctoAgentId = '';
        s.agents = s.agents.filter((a) => a.id !== b.id);
        for (const a of s.agents) if (a.reportsTo === b.id) a.reportsTo = '';
        store.save(); engine.kick();
        return json(res, 200, { ok: true });
      }
      case '/hq/api/projects': return json(res, 200, { ok: true, project: await upsertProject(b) });
      case '/hq/api/projects/team': {
        const project = store.project(b.id);
        if (!project) throw new Error('Không có dự án');
        setProjectTeam(db(), project, String(b.teamId ?? project.teamId ?? ''));
        Object.assign(project, projectBrief({ ...project, ...b }));
        store.save(); engine.kick();
        return json(res, 200, { ok: true, project });
      }
      case '/hq/api/projects/delete': {
        const s = db();
        if (openTickets(s, b.id).length) throw new Error('Hãy hoàn tất hoặc hủy các ticket đang mở của dự án');
        s.projects = s.projects.filter((x) => x.id !== b.id); store.save(); return json(res, 200, { ok: true });
      }
      case '/hq/api/projects/init-git': {
        const pr = store.project(b.id); if (!pr) throw new Error('Không có dự án');
        if (await G.isRepo(pr.repoPath)) return json(res, 200, { ok: true });
        await G.initRepo(pr.repoPath); pr.baseBranch = await G.currentBranch(pr.repoPath); store.save();
        return json(res, 200, { ok: true });
      }
      case '/hq/api/projects/merge-base': {
        const pr = store.project(b.id); if (!pr) throw new Error('Không có dự án');
        const r = await G.mergeInto(pr.repoPath, G.INTEGRATION, pr.baseBranch, `Hypexus: gộp ${G.INTEGRATION} vào ${pr.baseBranch}`);
        if (!r.ok) throw new Error(`${r.message}${r.conflicts?.length ? `: ${r.conflicts.join(', ')}` : ''}`);
        store.save();
        return json(res, 200, { ok: true, nothing: !!r.nothing });
      }
      case '/hq/api/projects/memory': {
        const pr = store.project(b.id); if (!pr) throw new Error('Không có dự án');
        if (b.op === 'add' && b.text) (pr.memory ||= []).push({ at: Date.now(), by: 'commander', text: String(b.text).slice(0, 1000) });
        if (b.op === 'del') pr.memory = (pr.memory || []).filter((_, i) => i !== Number(b.index));
        store.save(); return json(res, 200, { ok: true });
      }
      case '/hq/api/runs/stop': return json(res, 200, { ok: engine.stopRun(b.id) });
      case '/hq/api/settings': {
        if (Object.hasOwn(b, 'ciAutoPush') && b.ciAutoPush !== null && typeof b.ciAutoPush !== 'boolean') throw new Error('Cài đặt CI không hợp lệ');
        const driveBridge = Object.hasOwn(b, 'driveBridge') ? driveSettings(b.driveBridge) : undefined;
        if (driveBridge?.projectIds.some((id) => !store.project(id))) throw new Error('Danh sách Drive có dự án chưa đăng ký');
        const s = db().settings;
        if (b.timeBoxes != null) {
          const values = Object.entries(b.timeBoxes);
          if (!values.length || values.some(([key, min]) => !Object.hasOwn(timeBoxes, key) || !Number.isInteger(min) || min < 1 || min > 1440)) {
            throw new Error('Thời hạn theo vai trò cần từ 1 đến 1440 phút');
          }
          s.timeBoxes = { ...s.timeBoxes, ...b.timeBoxes };
        }
        if (driveBridge) s.driveBridge = driveBridge;
        if (b.maxConcurrent != null) s.maxConcurrent = Math.max(1, Math.min(12, Number(b.maxConcurrent) || 3));
        if (b.autoRun != null) s.autoRun = !!b.autoRun;
        if (b.autoMerge != null) s.autoMerge = !!b.autoMerge;
        if (Object.hasOwn(b, 'ciAutoPush')) {
          if (b.ciAutoPush === null) delete s.ciAutoPush;
          else s.ciAutoPush = b.ciAutoPush;
        }
        if (b.requireReview != null) s.requireReview = !!b.requireReview;
        if (b.runTimeoutMin != null) s.runTimeoutMin = Math.max(5, Math.min(240, Number(b.runTimeoutMin) || 45));
        if (b.bins) { s.bins = Object.fromEntries(Object.entries(b.bins).filter(([k, v]) => KINDS[k] && v).map(([k, v]) => [k, String(v).trim()])); clearBinCache(); }
        if (Array.isArray(b.tokenOrder)) s.tokenOrder = [...new Set(b.tokenOrder.filter((k) => KIND_ORDER.includes(k)))];
        if (b.gemini) {
          const g = (s.gemini ||= {});
          if (typeof b.gemini.apiKey === 'string' && b.gemini.apiKey.trim()) g.apiKey = b.gemini.apiKey.trim().slice(0, 200);
          if (b.gemini.clearKey) delete g.apiKey;
          if (b.gemini.textModel != null) g.textModel = String(b.gemini.textModel).trim().slice(0, 120);
          if (b.gemini.imageModel != null) g.imageModel = String(b.gemini.imageModel).trim().slice(0, 120);
          if (b.gemini.mode != null) g.mode = b.gemini.mode === 'manual' ? 'manual' : 'auto';
        }
        store.save(); engine.kick();
        return json(res, 200, { ok: true, settings: publicSettings(s) });
      }
      case '/hq/api/desk/models': return json(res, 200, { ok: true, ...(await engine.desk.listModels()) });
      case '/hq/api/lookups/answer': return json(res, 200, { ok: true, lookup: engine.desk.answer(b) });
      case '/hq/api/lookups/cancel': {
        return json(res, 200, { ok: true, lookup: engine.desk.cancel(b) });
      }
      default: return json(res, 404, { ok: false, error: 'Không có API này' });
    }
  }

  /** trả về true nếu đã xử lý request */
  function handle(req, res, url) {
    const p = url.pathname;
    if (!(p === '/hq' || p.startsWith('/hq/'))) return false;
    if (!isLoopback(req)) { res.writeHead(403).end('Hypexus chỉ mở trên máy này'); return true; }
    if (p === '/hq' || p === '/hq/') { serve(res, 'index.html'); return true; }
    if (req.method === 'GET' && /^\/hq\/[\w.-]+\.(js|css|svg)$/.test(p)) { serve(res, p.slice(4)); return true; }
    if (p === '/hq/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('data: {"k":"hello"}\n\n');
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return true;
    }
    if (p.startsWith('/hq/agent/') && req.method === 'POST') {
      const pass = String(req.headers['x-hq-pass'] || '');
      body(req).then((b) => engine.agentOp(pass, p.slice('/hq/agent/'.length), b))
        .then((out) => json(res, 200, { ok: true, out }))
        .catch((err) => json(res, 400, { ok: false, error: err.message }));
      return true;
    }
    if (p.startsWith('/hq/api/')) {
      if (req.method !== 'GET' && req.headers['x-hq'] !== '1') { json(res, 403, { ok: false, error: 'Thiếu header X-HQ' }); return true; }
      handleCommander(req, res, url).catch((err) => json(res, 400, { ok: false, error: err.message }));
      return true;
    }
    res.writeHead(404).end();
    return true;
  }

  // Bộ icon được nhúng thẳng vào trang (<use href="#tên">): không cần tải icons.svg riêng, nên icon vẫn hiện khi
  // trình duyệt đã dùng hết số kết nối tới máy này.
  const iconSprite = () => fs.promises.readFile(path.join(UI_DIR, 'icons.svg'), 'utf8')
    .then((svg) => svg.replace(/^<svg\b[^>]*>/, '<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">'))
    .catch(() => '');
  function serve(res, name) {
    const f = path.join(UI_DIR, path.basename(name));
    fs.readFile(f, async (err, data) => {
      if (err) { res.writeHead(404).end(); return; }
      if (path.basename(f) === 'index.html') data = data.toString('utf8').replace('<body>', `<body>${await iconSprite()}`);
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(data);
    });
  }

  return { handle, engine, store, chat };
}
