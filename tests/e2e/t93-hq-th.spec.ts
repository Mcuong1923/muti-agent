import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { test, expect, type Page } from '@playwright/test';
import { fakeAuth } from './fake-codex.mjs';
import { token, prefs } from './fake-antigravity.mjs';

const OUT = path.resolve(process.env.E2E_OUT || 'test-results', 't93-evidence');
const EVIDENCE_DIR = process.env.WRITE_T77_EVIDENCE === '1'
  ? path.resolve('tests/e2e/evidence/t77-after')
  : path.join(OUT, 'shots');
const PORT = (Number(process.env.E2E_PORT) || 4399) + 47;
const BASE = `http://127.0.0.1:${PORT}`;
const HOME = path.join(OUT, 'home');
const DATA = path.join(OUT, 'office-data');
const FAKE_CODEX = path.join(OUT, 'fake-codex');
const CODEX_BIN = path.join(OUT, 'fake-codex-t93.mjs');
const AG_DB = path.join(OUT, 'ide', 'state.vscdb');

let server: ChildProcess | null = null;
let sqlite = true;
try { execFileSync('sqlite3', ['-version'], { stdio: 'ignore' }); } catch { sqlite = false; }

const vint = (n: number) => {
  const o: number[] = [];
  let v = n;
  do { let b = v % 128; v = Math.floor(v / 128); if (v) b |= 128; o.push(b); } while (v);
  return Buffer.from(o);
};
const fld = (f: number, v: number | Buffer) => (typeof v === 'number'
  ? Buffer.concat([vint(f * 8), vint(v)])
  : Buffer.concat([vint(f * 8 + 2), vint(v.length), v]));
const f32 = (f: number, x: number) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(x);
  return Buffer.concat([vint(f * 8 + 5), b]);
};
const msg = (...p: Buffer[]) => Buffer.concat(p);
const s = (x: string) => Buffer.from(x);
const wrapped = (name: string, rec: Buffer) => msg(
  fld(1, msg(fld(1, s(name)), fld(2, msg(fld(1, s(rec.toString('base64'))))))),
).toString('base64');

function buildAgStatus(email: string, name: string, models: Array<[string, number, number, number]>) {
  return wrapped('userStatusSentinelKey', msg(
    fld(3, s(name)),
    fld(7, s(email)),
    fld(33, msg(...models.map(([mName, id, left, resetSec]) => fld(1, msg(
      fld(1, s(mName)),
      fld(2, msg(fld(1, id))),
      fld(15, msg(...(left === 0 ? [] : [f32(1, left)]), fld(2, msg(fld(1, resetSec))))),
    ))))),
    fld(36, msg(fld(1, s('google-ai-pro')), fld(2, s('Google AI Pro')))),
  ));
}

function writeFakeCodexBin() {
  const code = `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
const HOME = process.env.CODEX_HOME || '', DIR = process.env.FAKE_CODEX_DIR || '';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const emailOf = () => {
  try {
    const t = JSON.parse(read(path.join(HOME, 'auth.json'))).tokens;
    return JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url')).email;
  } catch { return ''; }
};
if (process.argv[2] === 'app-server') {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    const email = emailOf(), now = Math.floor(Date.now() / 1000);
    if (m.method === 'initialize') out({ id: m.id, result: { userAgent: 'fake-codex', codexHome: HOME } });
    else if (m.method === 'account/read') out({ id: m.id, result: { account: email ? { type: 'chatgpt', email, planType: 'pro' } : null, requiresOpenaiAuth: true } });
    else if (m.method === 'account/rateLimits/read') {
      if (!email) { out({ id: m.id, error: { code: -32600, message: 'auth required' } }); return; }
      let u = {}; try { u = JSON.parse(read(path.join(DIR, email + '.json'))); } catch {}
      const w = (pct, mins) => ({ usedPercent: pct, windowDurationMins: mins, resetsAt: now + mins * 30 });
      out({ id: m.id, result: { ordinaryUsageAllowed: !u.reached, rateLimits: { limitId: 'codex', primary: u.omitPrimary ? null : w(u.primary ?? 10, 300), secondary: w(u.secondary ?? 5, 10080), planType: u.plan || 'pro', rateLimitReachedType: u.reached ? 'rate_limit_reached' : null } } });
    } else if (m.id !== undefined) out({ id: m.id, error: { code: -32601, message: 'unknown method' } });
  });
}
`;
  fs.writeFileSync(CODEX_BIN, code, { mode: 0o755 });
}

function setupFixtures() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(HOME, '.claude', 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(HOME, '.codex'), { recursive: true });
  fs.mkdirSync(path.join(DATA, 'hq'), { recursive: true });
  fs.mkdirSync(path.join(DATA, 'codex'), { recursive: true });
  fs.mkdirSync(path.join(DATA, 'antigravity'), { recursive: true });
  fs.mkdirSync(FAKE_CODEX, { recursive: true });
  fs.mkdirSync(path.dirname(AG_DB), { recursive: true });
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  writeFakeCodexBin();

  const now = Date.now();
  const soon = now + 3 * 3600e3;
  const week = now + 4 * 86400e3;
  const futureSec = Math.floor((now + 4 * 3600e3) / 1000);
  const pastSec = Math.floor((now - 3600e3) / 1000);

  const five = { key: 'session', label: '5 giờ', pct: 24, resetsAt: soon };
  const seven = { key: 'weekly', label: 'Tuần', pct: 62, resetsAt: week };
  fs.writeFileSync(path.join(DATA, 'limits.json'), JSON.stringify({
    at: now,
    source: 'api',
    windows: [five, seven],
    five,
    seven,
    account: { id: 'claude-qa:hypexus-qa', plan: 'Max', org: 'Hypexus QA' },
  }));
  fs.writeFileSync(path.join(DATA, 'prefs.json'), JSON.stringify({
    lang: 'vi',
    accountNames: { '': 'Claude QA' },
  }));
  fs.writeFileSync(path.join(HOME, '.claude.json'), JSON.stringify({
    oauthAccount: { accountUuid: 'claude-qa', organizationUuid: 'hypexus-qa', emailAddress: 'claude-qa@example.test', organizationName: 'Hypexus QA' },
  }));

  const activeAuth = fakeAuth('codex-qa@example.test', 'pro', 'rt-active');
  const backupAuth = fakeAuth('codex-backup@example.test', 'plus', 'rt-backup');
  fs.writeFileSync(path.join(HOME, '.codex', 'auth.json'), JSON.stringify(activeAuth));
  fs.writeFileSync(path.join(FAKE_CODEX, 'codex-qa@example.test.json'), JSON.stringify({
    omitPrimary: true,
    secondary: 18,
    plan: 'pro',
  }));
  const backupKey = 'user-codex-backup@example.test|acc-codex-backup@example.test|codex-backup@example.test';
  const backupId = crypto.createHash('sha256').update(backupKey).digest('hex').slice(0, 10);
  fs.mkdirSync(path.join(DATA, 'codex', backupId), { recursive: true });
  fs.writeFileSync(path.join(DATA, 'codex', backupId, 'auth.json'), JSON.stringify(backupAuth));
  fs.writeFileSync(path.join(DATA, 'codex', 'accounts.json'), JSON.stringify({
    list: [{
      id: backupId,
      key: backupKey,
      email: 'codex-backup@example.test',
      name: 'Backup Codex',
      plan: 'plus',
      label: 'Codex Backup (Unused)',
      windows: [
        { key: 'session', mins: 300, pct: 91, resetsAt: soon },
        { key: 'weekly', mins: 10080, pct: 88, resetsAt: week },
      ],
      reached: false,
      at: now,
      note: '',
      tried: now,
    }],
    order: [backupId],
    auto: false,
    tenure: [],
  }));

  if (sqlite) {
    const activeAgStatus = buildAgStatus('ag-qa@example.test', 'AG QA Active', [
      ['Gemini 3.8 Flash (High)', 1318, 1.0, futureSec],
      ['Claude Sonnet 4.6 (Thinking)', 1035, 0.25, pastSec],
      ['Claude Opus 4.6 (Thinking)', 1036, 0.65, futureSec + 3600],
    ]);
    const agSql = [
      'CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB);',
      `INSERT OR REPLACE INTO ItemTable VALUES ('antigravityUnifiedStateSync.oauthToken', '${token('ag-qa')}');`,
      `INSERT OR REPLACE INTO ItemTable VALUES ('antigravityUnifiedStateSync.userStatus', '${activeAgStatus}');`,
      `INSERT OR REPLACE INTO ItemTable VALUES ('antigravityUnifiedStateSync.modelPreferences', '${prefs(1318)}');`,
    ].join('\n');
    execFileSync('sqlite3', [AG_DB], { input: agSql });
  }

  const repoA = path.join(OUT, 'repos', 'hypexus');
  const repoB = path.join(OUT, 'repos', 'bot_page');
  fs.mkdirSync(repoA, { recursive: true });
  fs.mkdirSync(repoB, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'hq', 'db.json'), JSON.stringify({
    version: 1,
    seq: { ticket: 2, msg: 6, run: 1 },
    settings: { maxConcurrent: 3, autoRun: false, autoMerge: false, ctoAgentId: 'cto-claude', tokenOrder: ['codex', 'agy', 'claude'], bins: {} },
    teams: [{
      id: 'team-it-qa',
      name: 'Đội Khẩn Cấp',
      description: 'Đội kiểm thử tích hợp T-77',
      positions: [
        { id: 'pos-lead', title: 'Tech Lead', role: 'lead', agentId: 'astra-codex', effort: 'high', duties: 'Điều phối' },
        { id: 'pos-fe', title: 'Frontend', role: 'frontend', agentId: 'terra-codex', effort: 'high', duties: 'Giao diện' },
        { id: 'pos-dev', title: 'Developer', role: 'dev', agentId: 'claude-sonnet', effort: 'medium', duties: 'Backend' },
        { id: 'pos-qa', title: 'QA Tester', role: 'tester', agentId: 'hydrogen-agy', effort: 'high', duties: 'Kiểm thử' },
        { id: 'pos-ux', title: 'UX/UI Fallback', role: 'designer', agentId: 'neon-fallback', effort: '', duties: 'Kiểm fallback Unicode' },
      ],
    }],
    agents: [
      { id: 'cto-claude', name: 'CTO Claude', role: 'cto', kind: 'claude', model: 'claude-opus-4-6', effort: 'high', enabled: true, projects: ['*'] },
      { id: 'astra-codex', name: 'GPT-6.3 Astra', role: 'lead', kind: 'codex', model: 'gpt-5.3-codex', effort: 'high', enabled: true, projects: ['*'] },
      { id: 'terra-codex', name: 'GPT-6.1 Terra', role: 'frontend', kind: 'codex', model: 'gpt-5.3-codex', effort: 'high', enabled: true, projects: ['*'] },
      { id: 'claude-sonnet', name: 'Claude Sonnet', role: 'dev', kind: 'claude', model: 'claude-sonnet-4-6', effort: 'medium', enabled: true, projects: ['*'] },
      { id: 'hydrogen-agy', name: 'Gemini 4 Hydrogen (High)', role: 'tester', kind: 'agy', model: 'gemini-3-pro-high', effort: 'high', enabled: true, projects: ['*'] },
      { id: 'neon-fallback', name: 'Neon (High)', role: 'designer', kind: 'custom', model: '', effort: '', enabled: true, projects: ['*'] },
    ],
    projects: [
      { id: 'hypexus', name: 'Hypexus', repoPath: repoA, teamId: 'team-it-qa', baseBranch: 'main' },
      { id: 'bot_page', name: 'bot_page', repoPath: repoB, teamId: 'team-it-qa', baseBranch: 'main' },
    ],
    tickets: [{
      id: 'T-1', projectId: 'hypexus', title: 'Kiểm tra T-77 trên build cô lập', body: 'Rà soát logo CLI, usage và nút Hypexus',
      assignee: 'astra-codex', createdBy: 'commander', status: 'doing', priority: 10, createdAt: now - 300e3, updatedAt: now - 60e3, notes: [],
    }],
    messages: [
      { id: 'M-1', at: now - 240e3, channel: 'p:hypexus', projectId: 'hypexus', from: 'astra-codex', to: 'commander', act: 'inform', body: 'Codex đã sẵn sàng rà soát logo CLI và các thẻ quota.' },
      { id: 'M-2', at: now - 180e3, channel: 'p:hypexus', projectId: 'hypexus', from: 'claude-sonnet', to: 'commander', act: 'inform', body: 'Claude Sonnet đã kiểm tra thẻ Gói 5 giờ (24%) và Tuần (62%).' },
      { id: 'M-3', at: now - 120e3, channel: 'p:hypexus', projectId: 'hypexus', from: 'hydrogen-agy', to: 'commander', act: 'inform', body: 'Antigravity QA đang chạy kiểm thử hồi quy T-109 trên .next-verify.' },
      { id: 'M-4', at: now - 60e3, channel: 'p:hypexus', projectId: 'hypexus', from: 'neon-fallback', to: 'commander', act: 'inform', body: 'Kiểm fallback chữ cái đầu Unicode cho agent không thuộc 3 CLI.' },
    ],
    runs: [],
    lookups: [],
  }, null, 2));
}

async function clipShot(page: Page, selector: string | null, dest: string) {
  if (!selector) {
    await page.screenshot({ path: dest });
    return;
  }
  const box = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const r = el.getBoundingClientRect();
    const x = Math.max(0, r.x);
    const y = Math.max(0, r.y);
    const width = Math.min(window.innerWidth - x, r.right - x);
    const height = Math.min(window.innerHeight - y, r.bottom - y);
    return width > 1 && height > 1 ? { x, y, width, height } : null;
  }, selector);
  if (!box) throw new Error(`Missing box for ${selector}`);
  await page.screenshot({ path: dest, clip: box });
}

test.beforeAll(async () => {
  setupFixtures();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME,
    USERPROFILE: HOME,
    NODE_ENV: 'production',
    OFFICE_DIST_DIR: process.env.OFFICE_DIST_DIR || '.next-verify',
    OFFICE_PORT: String(PORT),
    OFFICE_DATA_DIR: DATA,
    OFFICE_LANG: 'vi',
    OFFICE_TRANSLATE: '0',
    OFFICE_USAGE: '0',
    OFFICE_CI: '0',
    OFFICE_MENUBAR: '0',
    OFFICE_CODEX_PROCS: '0',
    OFFICE_OPEN_URL: '0',
    OFFICE_CLAUDE_BIN: path.resolve('tests/e2e/fake-claude.sh'),
    OFFICE_CODEX_BIN: CODEX_BIN,
    FAKE_CODEX_DIR: FAKE_CODEX,
    OFFICE_AG_DB: AG_DB,
    OFFICE_AG_APP: 'Fake IDE T93',
    OFFICE_AG_RESTART: '0',
  };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.CODEX_HOME;
  server = spawn(process.execPath, ['server/index.mjs'], { env, stdio: 'ignore' });
  await expect.poll(async () => {
    try { return (await fetch(`${BASE}/health`)).ok; } catch { return false; }
  }, { timeout: 60_000 }).toBe(true);
  await expect.poll(async () => {
    try {
      const r = await fetch(`${BASE}/hq/api/state`, { headers: { 'X-HQ': '1' } });
      if (!r.ok) return false;
      const j = await r.json();
      return Boolean(j?.quota?.usage?.codex?.account && j?.quota?.usage?.claude?.pct === 62 && (!sqlite || j?.quota?.usage?.agy?.account));
    } catch { return false; }
  }, { timeout: 30_000 }).toBe(true);
});

test.afterAll(() => {
  server?.kill('SIGKILL');
  if (process.env.WRITE_T77_EVIDENCE !== '1') {
    fs.rmSync(OUT, { recursive: true, force: true });
  }
});

test('HQ /hq#teams hiển thị đủ 3 CLI, giờ đặt lại trực tiếp và phân biệt thiếu/hết hạn/0% thật ở 1440 & 390', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  const rateLimits: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => { if (r.status() === 429) rateLimits.push(r.url()); });

  for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(vp);
    await page.goto(`${BASE}/hq#teams`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#team-budget .budget-kind');
    await expect(page.locator('#team-budget .budget-kind')).toHaveCount(3);

    const budgetText = await page.locator('#team-budget').innerText();
    expect(budgetText).toContain('Codex');
    expect(budgetText).toContain('Claude Code');
    expect(budgetText).toContain('Antigravity');
    expect(budgetText).toContain('24%');
    expect(budgetText).toContain('62%');
    expect(budgetText).toContain('18%');
    expect(budgetText).toContain('Chưa có dữ liệu');
    expect(budgetText).toMatch(/đặt lại/i);
    if (sqlite) {
      expect(budgetText).toContain('Gemini 3.8 Flash');
      expect(budgetText).toContain('0%');
      expect(budgetText).toContain('Claude Opus 4.6');
      expect(budgetText).toContain('35%');
    }

    // Che đường dẫn repo cục bộ & tên tài khoản giống U0 trước khi chụp bằng chứng
    await page.addStyleTag({ content: '.team-project small.mono, #team-budget .budget-kind .row .grow.faint { filter: blur(9px) !important; }' });
    await page.waitForTimeout(150);
    await clipShot(page, null, path.join(EVIDENCE_DIR, `hq-teams-${vp.width}.png`));
    await clipShot(page, '#team-budget', path.join(EVIDENCE_DIR, `hq-budget-${vp.width}.png`));
  }

  expect(rateLimits).toEqual([]);
  expect(errors).toEqual([]);
});

test('Văn phòng 3D #mac-body .meters tiếng Thái (th) đủ 3 CLI, không rò rỉ i18n tiếng Việt ở 1440 & 390', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  const rateLimits: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => { if (r.status() === 429) rateLimits.push(r.url()); });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('office-tips', 'seen');
      localStorage.setItem('office-lite', 'on');
      localStorage.setItem('office-autocam', 'off');
    } catch {}
  });

  for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(vp);
    await page.goto(`${BASE}/?lang=th`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('lang', 'th');
    await expect(page.locator('#mac-mini')).toContainText('RAM', { timeout: 30_000 });
    await expect(page.locator('#plan-mini')).toContainText('%', { timeout: 30_000 });
    await page.locator('#btn-mac').click();
    await page.waitForSelector('#dr-mac:not([hidden]) #mac-usage-meters .meter', { timeout: 30_000 });
    await page.waitForTimeout(200);

    const metersText = await page.locator('#mac-body .meters').innerText();
    expect(metersText).toContain('5 ชม.');
    expect(metersText).toContain('สัปดาห์');
    expect(metersText).toContain('ยังไม่มีข้อมูล');
    expect(metersText).not.toContain('5 giờ');
    expect(metersText).not.toContain('Tuần');
    expect(metersText).not.toContain('Chưa có dữ liệu');

    await clipShot(page, '#mac-body .meters', path.join(EVIDENCE_DIR, `office-mac-meters-${vp.width}-th.png`));
  }

  expect(rateLimits).toEqual([]);
  expect(errors).toEqual([]);
});

test('T-109 #1: Kênh chat & luồng tin nhắn tải đủ logo /hq-logos + fallback Unicode ở 1440 & 390 (vi/en/th)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const rateLimits: string[] = [];
  const brokenLogos: string[] = [];
  const logoStatuses: Array<{ url: string; status: number }> = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() === 429) rateLimits.push(r.url());
    if (r.url().includes('/hq-logos/')) {
      logoStatuses.push({ url: new URL(r.url()).pathname, status: r.status() });
      if (r.status() >= 400) brokenLogos.push(`${r.status()} ${r.url()}`);
    }
  });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('office-tips', 'seen');
      localStorage.setItem('office-lite', 'on');
      localStorage.setItem('office-autocam', 'off');
      localStorage.removeItem('office-hq-seen');
    } catch {}
  });

  const assertImgsLoaded = async (scope: string) => {
    await page.waitForFunction((sel) => {
      const imgs = Array.from(document.querySelectorAll<HTMLImageElement>(`${sel} img`));
      return imgs.length >= 3 && imgs.every((img) => img.complete && img.naturalWidth > 0);
    }, scope, { timeout: 20_000 });
    const imgs = await page.evaluate((sel) => Array.from(document.querySelectorAll<HTMLImageElement>(`${sel} img`)).map((img) => ({
      src: img.getAttribute('src') || '',
      w: img.naturalWidth,
      h: img.naturalHeight,
    })), scope);
    expect(imgs.length).toBeGreaterThanOrEqual(3);
    for (const img of imgs) expect(img.w, `${scope} ${img.src}`).toBeGreaterThan(0);
  };

  for (const lang of ['vi', 'en', 'th'] as const) {
    for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(vp);
      await page.goto(`${BASE}/?lang=${lang}`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expect(page.locator('#plan-mini')).toContainText('%', { timeout: 30_000 });

      const chatBtn = page.locator(vp.width <= 720 ? '.ph-tab[data-tab="chat"]' : '#btn-chat');
      await expect(chatBtn).toContainText('4', { timeout: 15_000 });
      await chatBtn.click();
      await page.waitForSelector('#zchat:not([hidden]) .zc-chats .zc-chat-row', { timeout: 30_000 });
      await expect(page.locator('#zchat .zc-chats .zc-chat-row')).toHaveCount(4);
      await assertImgsLoaded('#zchat .zc-chats');

      const channelText = await page.locator('#zchat .zc-chats').innerText();
      expect(channelText).toContain('Hypexus');
      expect(channelText).toContain('bot_page');
      // Kiểm avatar fallback Unicode hiển thị ký tự chữ cái đầu trong nhóm ghép
      await expect(page.locator('#zchat .zc-chats .zc-av:not(.zc-cli-logo)').first()).toBeVisible();
      await clipShot(page, '#zchat', path.join(EVIDENCE_DIR, `office-channels-${vp.width}-${lang}.png`));

      if (lang === 'vi') {
        await page.locator('#zchat .zc-chats .zc-chat-row', {
          has: page.locator('.zc-chat-name', { hasText: /^Hypexus$/ }),
        }).click();
        await page.waitForSelector('#zchat .zc-hq-body .zc-hq-face', { timeout: 20_000 });
        await assertImgsLoaded('#zchat');
        await expect(page.locator('#zchat .zc-hq-body .zc-hq-face[data-kind="custom"] .zc-av').first()).toContainText('NH');
        const feedText = await page.locator('#zchat .zc-hq-body').innerText();
        expect(feedText).toContain('GPT-6.3 Astra');
        expect(feedText).toContain('Claude Sonnet');
        expect(feedText).toContain('Gemini 4 Hydrogen (High)');
        expect(feedText).toContain('Neon (High)');
        await clipShot(page, '#zchat', path.join(EVIDENCE_DIR, `office-chat-feed-${vp.width}-vi.png`));
      }
    }
  }

  expect(logoStatuses.length).toBeGreaterThan(0);
  expect(brokenLogos).toEqual([]);
  expect(rateLimits).toEqual([]);
  expect(errors).toEqual([]);
});

test('T-109 #2: 2D 390px #pop-plan nổi trên #ph-home, bấm tab đủ 3 CLI và đóng được (vi)', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  const rateLimits: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => { if (r.status() === 429) rateLimits.push(r.url()); });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('office-tips', 'seen');
      localStorage.setItem('office-lite', 'on');
      localStorage.setItem('office-autocam', 'off');
    } catch {}
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/?view=2d&lang=vi&layout=cozy`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
  await expect(page.locator('#ph-home')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#plan-mini')).toContainText('%', { timeout: 30_000 });

  await page.locator('#btn-plan').click();
  const pop = page.locator('#pop-plan');
  await expect(pop).toBeVisible();

  // Xác minh #pop-plan nằm trên #ph-home tại nút đóng và tab chuyển CLI (hit-testing thật)
  const hitOk = await page.evaluate(() => {
    const p = document.getElementById('pop-plan');
    const close = p?.querySelector('.ph-close');
    const tab = p?.querySelector('[data-tab="codex"]');
    if (!p || !close || !tab) return { ok: false, reason: 'missing element' };
    const hitOf = (el: Element) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && p.contains(hit));
    };
    return {
      ok: hitOf(close) && hitOf(tab),
      popZ: getComputedStyle(p).zIndex,
      headerZ: getComputedStyle(document.querySelector('header.topbar')!).zIndex,
      homeZ: getComputedStyle(document.getElementById('ph-home')!).zIndex,
    };
  });
  expect(hitOk.ok, JSON.stringify(hitOk)).toBe(true);
  await clipShot(page, null, path.join(EVIDENCE_DIR, 'office-pop-plan-2d-390-vi.png'));

  for (const tab of ['claude', 'codex', 'ag'] as const) {
    await pop.locator(`[data-tab="${tab}"]`).click();
    await page.waitForTimeout(100);
    await clipShot(page, '#pop-plan', path.join(EVIDENCE_DIR, `office-usage-390-vi-${tab}.png`));
  }

  await pop.locator('.ph-close').click();
  await expect(pop).toBeHidden();
  await expect(page.locator('#ph-home')).toBeVisible();
  expect(rateLimits).toEqual([]);
  expect(errors).toEqual([]);
});
