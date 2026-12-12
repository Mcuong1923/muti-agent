import fs from 'node:fs';
import { randomInt, randomUUID } from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { createHq } from '../../server/hq/api.mjs';

// Dữ liệu giả sinh lúc chạy, không dùng khóa có hình dạng thông tin đăng nhập.
// Giá trị cấu hình kiểm tra lọc theo secrets; nhãn API/PIN kiểm tra lọc theo dòng.
const GEMINI_FIXTURE = `du-lieu-gia-gemini-${randomUUID()}`;
const PROJECT_KEY_FIXTURE = `du-lieu-gia-du-an-${randomUUID()}`;
const LOOKUP_KEY_FIXTURE = `du-lieu-gia-tra-cuu-${randomUUID()}`;
const PROJECT_PIN_FIXTURE = String(randomInt(100_000, 1_000_000));
const SECOND_PIN_FIXTURE = String(randomInt(100_000, 1_000_000));
const LOOKUP_PIN_FIXTURE = String(randomInt(100_000, 1_000_000));

type HqInstance = ReturnType<typeof createHq>;
type TicketRow = {
  id: string;
  projectId: string;
  title: string;
  body: string;
  status: string;
  assignee: string;
  createdBy: string;
  parentId?: string;
  dependsOn?: string[];
  priority: number;
  createdAt: number;
  updatedAt: number;
};
type LookupFixture = {
  id: string; projectId: string; type: string; status: string; by: string;
  ticketId: string; at: number; question: string;
};
type DriveSettings = { driveBridge?: { enabled: boolean; path: string; projectIds: string[] } };
type FixtureDb = {
  settings: { autoRun: boolean; bins: Record<string, string>; gemini: { apiKey: string; mode: string; textModel: string; imageModel: string }; ctoAgentId: string };
  agents: { id: string; name: string; kind: string; role: string; enabled: boolean; projects: string[]; perms: { plan: boolean; createTicket: boolean; review: boolean; merge: boolean; message: boolean; assign: string[] } }[];
  projects: { id: string; name: string; repoPath: string; workMode: string; objective: string; requirements: string }[];
  tickets: TicketRow[];
  lookups: LookupFixture[];
  seq: { ticket: number; lookup: number };
};

let tmpRoot = '';
let driveDir = '';
let projectDriveDir = '';
let hq: HqInstance;
let server: http.Server;
let baseUrl = '';
let prevCodexHome: string | undefined;
let prevClaudeDir: string | undefined;
const pageErrors: string[] = [];

async function snap(page: Page, testInfo: TestInfo, name: string): Promise<string> {
  const file = testInfo.outputPath(name);
  await page.screenshot({ path: file, fullPage: true });
  await testInfo.attach(name, { path: file, contentType: 'image/png' });
  return file;
}

function listAllFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listAllFiles(full));
    else out.push(full);
  }
  return out;
}

function scanTwice(): void {
  hq.engine.drive.scan();
  hq.engine.drive.scan();
}

async function openLookupsFresh(page: Page): Promise<void> {
  await page.locator('#nav a[data-tab="command"]').click();
  await expect(page.locator('#main')).toBeVisible();
  await page.locator('#nav a[data-tab="lookups"]').click();
  await expect(page.locator('#drive-status')).toBeVisible();
}

test.describe.serial('Cầu nối Google Drive · Chromium cô lập (createHq port 0)', () => {
  test.beforeAll(async () => {
    tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hq-drive-e2e-')));
    const dataDir = path.join(tmpRoot, 'hq-data');
    const repoDir = path.join(tmpRoot, 'project-repo');
    const codexHome = path.join(tmpRoot, 'codex-home');
    const claudeDir = path.join(tmpRoot, 'claude-home');
    driveDir = path.join(tmpRoot, 'Drive của tôi', 'Hypexus-Bridge');
    projectDriveDir = path.join(driveDir, 'du-an-drive');

    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(codexHome, { recursive: true });
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.mkdirSync(driveDir, { recursive: true });

    prevCodexHome = process.env.CODEX_HOME;
    prevClaudeDir = process.env.CLAUDE_CONFIG_DIR;
    process.env.CODEX_HOME = codexHome;
    process.env.CLAUDE_CONFIG_DIR = claudeDir;

    // Script CLI giả luôn thoát nhanh, không bao giờ gọi Codex/Claude/Antigravity thật.
    const disabledBin = path.join(tmpRoot, 'disabled-cli.cjs');
    fs.writeFileSync(
      disabledBin,
      "#!/usr/bin/env node\nif (process.argv[2] === 'models') process.exit(0);\nprocess.exit(1);\n",
      { mode: 0o700 },
    );

    hq = createHq({ dataDir, port: 0, emitHook: undefined, isLoopback: () => true });
    // Store JS khởi tạo mảng rỗng nên TypeScript suy luận never[] cho fixture.
    const db = hq.store.db as unknown as FixtureDb;
    db.settings.autoRun = false;
    db.settings.bins = { codex: disabledBin, agy: disabledBin, claude: disabledBin };
    db.settings.gemini = { apiKey: GEMINI_FIXTURE, mode: 'manual', textModel: '', imageModel: '' };
    db.settings.ctoAgentId = 'cto';

    db.agents.push({
      id: 'cto',
      name: 'CTO',
      kind: 'codex',
      role: 'cto',
      enabled: true,
      projects: ['*'],
      perms: { plan: true, createTicket: true, review: true, merge: true, message: true, assign: ['*'] },
    });

    db.projects.push({
      id: 'du-an-drive',
      name: 'Dự án Drive',
      repoPath: repoDir,
      workMode: 'direct',
      objective: [
        'Tối ưu tuổi thọ pin thiết bị và đồng bộ Markdown.',
        `GEMINI_API_KEY=${GEMINI_FIXTURE}`,
        `API_KEY=${PROJECT_KEY_FIXTURE}`,
        `Mã PIN: ${PROJECT_PIN_FIXTURE}`,
        `pin=${SECOND_PIN_FIXTURE}`,
        'SELECT * FROM users;',
        'DELETE FROM sessions;',
      ].join('\n'),
      requirements: 'Chỉ đồng bộ tài liệu Markdown trong Hypexus-Bridge.',
    });
    db.projects.push({
      id: 'du-an-rieng', name: 'Dự án không được xuất', repoPath: repoDir,
      workMode: 'direct', objective: 'Nội dung dự án riêng không được xuất.', requirements: '',
    });

    const now = Date.now();
    db.seq.ticket = 1;
    db.tickets.push({
      id: 'T-1',
      projectId: 'du-an-drive',
      title: 'Ticket mẫu cho Drive',
      body: 'Kiểm tra cầu nối Drive cô lập',
      status: 'blocked',
      assignee: 'cto',
      createdBy: 'commander',
      priority: 0,
      createdAt: now,
      updatedAt: now,
    });

    db.seq.lookup = 1;
    db.lookups.push({
      id: 'L-1',
      projectId: 'du-an-drive',
      type: 'research',
      status: 'pending',
      by: 'cto',
      ticketId: 'T-1',
      at: now,
      question: [
        'Tra cứu cách kéo dài tuổi thọ pin thiết bị',
        GEMINI_FIXTURE,
        `OPENAI_API_KEY=${LOOKUP_KEY_FIXTURE}`,
        `Mã PIN: ${LOOKUP_PIN_FIXTURE}`,
        'UPDATE accounts SET role = "admin";',
        '```js',
        'const leakedSecret = "should-not-export";',
        '```',
        'node_modules/example/index.js',
      ].join('\n'),
    });
    hq.store.save();

    server = http.createServer((req, res) => {
      const addr = server.address();
      const listenPort = typeof addr === 'object' && addr ? addr.port : 80;
      const url = new URL(req.url || '/', `http://127.0.0.1:${listenPort}`);
      if (!hq.handle(req, res, url)) {
        res.writeHead(404).end('Not found');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  test.afterAll(async () => {
    try {
      if (hq?.store?.db?.settings) {
        (hq.store.db.settings as typeof hq.store.db.settings & DriveSettings).driveBridge = {
          enabled: false, path: '', projectIds: [],
        };
        hq.store.save();
      }
      hq?.engine?.shutdown?.();
      hq?.store?.flush?.();
    } catch {
      /* bỏ qua lỗi dọn dẹp */
    }
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (prevCodexHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = prevCodexHome;
    if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir;
    if (tmpRoot) {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  test.beforeEach(({ page }) => {
    pageErrors.length = 0;
    page.on('pageerror', (err) => pageErrors.push(err.message));
  });

  test.afterEach(() => {
    expect(pageErrors, 'Không được có lỗi JS runtime trên trang /hq').toEqual([]);
  });

  test('1. /hq Cài đặt → Bàn Tra cứu: bật đường dẫn Unicode, lưu, hiển thị trạng thái, lần cuối và số chờ thực', async ({ page }, testInfo) => {
    await page.goto(`${baseUrl}/hq#settings`);
    await expect(page.locator('#drive-enabled')).toBeVisible();
    await expect(page.locator('#drive-path')).toBeVisible();
    await expect(page.locator('#drive-path-help')).toBeVisible();
    await expect(page.locator('#s-auto')).not.toBeChecked();

    await page.locator('#drive-enabled').check();
    await page.locator('#drive-path').fill(driveDir);
    await page.locator('input[name="drive-project"][value="du-an-drive"]').check();
    await expect(page.locator('input[name="drive-project"][value="du-an-rieng"]')).not.toBeChecked();
    await snap(page, testInfo, '01-settings-drive-unicode.png');

    const saveRespPromise = page.waitForResponse(
      (res) => res.url().includes('/hq/api/settings') && res.request().method() === 'POST',
    );
    await page.locator('#s-save').click();
    const saveResp = await saveRespPromise;
    expect(saveResp.status()).toBe(200);
    const saveJson = await saveResp.json();
    expect(saveJson.settings.driveBridge).toMatchObject({ enabled: true, path: driveDir, projectIds: ['du-an-drive'] });

    await page.locator('#nav a[data-tab="lookups"]').click();
    const statusCard = page.locator('#drive-status');
    await expect(statusCard).toBeVisible();
    await expect(statusCard).toContainText('Đang bật');
    await expect(statusCard).toContainText('Drive của tôi');
    await expect(statusCard).toContainText('Hypexus-Bridge');
    await expect(statusCard).toContainText('Đồng bộ cuối:');
    await expect(statusCard).not.toContainText('Chưa đồng bộ');
    await expect(statusCard).toContainText(/Tệp đầu vào đang chờ:\s*0|Đang chờ.*0/);
    await expect(page.locator('[data-drive-open]')).toBeEnabled();

    // Nếu đã tích hợp T-148, kiểm tra thêm các selector chi tiết mà Terra cung cấp.
    if (await page.locator('#drive-state').count()) {
      await expect(page.locator('#drive-state')).toContainText(/Đang bật/i);
    }
    if (await page.locator('#drive-path-value').count()) {
      await expect(page.locator('#drive-path-value')).toContainText('Hypexus-Bridge');
    }
    if (await page.locator('#drive-pending').count()) {
      await expect(page.locator('#drive-pending')).toContainText('0');
    }

    const overflow = await page.evaluate(() => {
      const main = document.getElementById('main');
      const card = document.getElementById('drive-status');
      return {
        mainOverflow: main ? main.scrollWidth > main.clientWidth + 2 : false,
        cardOverflow: card ? card.scrollWidth > card.clientWidth + 2 : false,
      };
    });
    expect(overflow).toEqual({ mainOverflow: false, cardOverflow: false });

    const apiStatus = await page.request.get(`${baseUrl}/hq/api/drive/status`);
    expect(apiStatus.status()).toBe(200);
    const statusJson = await apiStatus.json();
    expect(statusJson.ok).toBe(true);
    expect(statusJson.enabled).toBe(true);
    expect(statusJson.pendingFiles).toBe(0);
    expect(statusJson.error).toBe('');
    expect(typeof statusJson.lastSyncAt).toBe('number');

    await snap(page, testInfo, '02-lookups-drive-status.png');
  });

  test('2. Kiểm tra trên đĩa: chỉ xuất Markdown trong Hypexus-Bridge, lọc sạch API key, PIN, SQL và mã nguồn', async () => {
    const exportedFiles = listAllFiles(driveDir);
    expect(exportedFiles.length).toBeGreaterThanOrEqual(2);
    expect(fs.existsSync(path.join(driveDir, 'du-an-rieng'))).toBe(false);
    for (const file of exportedFiles) {
      expect(file.endsWith('.md'), `Chỉ được xuất tệp .md lên Drive: ${file}`).toBe(true);
      const relativePath = path.relative(driveDir, file);
      const forbiddenSegments = relativePath.split(path.sep).filter(
        (segment) => ['data', 'node_modules', '.git'].includes(segment) || segment.startsWith('.next'),
      );
      expect(forbiddenSegments, `Không được xuất phân đoạn bị cấm trong Drive: ${relativePath}`).toEqual([]);
      expect(fs.readFileSync(file, 'utf8')).not.toContain('Nội dung dự án riêng không được xuất.');
    }

    const brief = fs.readFileSync(path.join(projectDriveDir, 'brief.md'), 'utf8');
    expect(brief).toContain('Dự án Drive');
    expect(brief).toContain('tuổi thọ pin thiết bị');
    expect(brief).toContain('T-1');
    for (const forbidden of [GEMINI_FIXTURE, PROJECT_KEY_FIXTURE, PROJECT_PIN_FIXTURE, SECOND_PIN_FIXTURE, 'SELECT * FROM', 'DELETE FROM', 'sessions']) {
      expect(brief, `brief.md không được chứa dữ liệu nhạy cảm: ${forbidden}`).not.toContain(forbidden);
    }

    const question = fs.readFileSync(path.join(projectDriveDir, 'hoi', 'L-1.md'), 'utf8');
    expect(question).toContain('Tra cứu L-1');
    expect(question).toContain('tuổi thọ pin thiết bị');
    expect(question).toContain('tra-loi/L-1.md');
    for (const forbidden of [
      GEMINI_FIXTURE,
      LOOKUP_KEY_FIXTURE,
      'OPENAI_API_KEY',
      LOOKUP_PIN_FIXTURE,
      'UPDATE accounts',
      'leakedSecret',
      'node_modules',
    ]) {
      expect(question, `hoi/L-1.md không được chứa dữ liệu nhạy cảm: ${forbidden}`).not.toContain(forbidden);
    }
  });

  test('3. Luồng tra-loi/L-1.md & ke-hoach/*.md: đếm đúng số tệp chờ thực, nhập sau 2 lượt quét, cập nhật Tra cứu', async ({ page }, testInfo) => {
    await page.goto(`${baseUrl}/hq#lookups`);
    await expect(page.locator('[data-lookup="L-1"]')).toBeVisible();

    fs.writeFileSync(
      path.join(projectDriveDir, 'tra-loi', 'L-1.md'),
      'Đã tra cứu xong tuổi thọ pin thiết bị qua Drive.',
    );
    fs.writeFileSync(
      path.join(projectDriveDir, 'ke-hoach', 'ke-hoach-demo.md'),
      '# Kế hoạch kiểm thử Drive\nBước 1: xác nhận đường dẫn Unicode.',
    );

    // Lượt quét 1: mới ghi nhận mẫu, chưa nhập → số chờ thực = 2.
    hq.engine.drive.scan();
    expect(hq.engine.drive.status().pendingFiles).toBe(2);

    await openLookupsFresh(page);
    await expect(page.locator('#drive-status')).toContainText(/Tệp đầu vào đang chờ:\s*2|Đang chờ.*2/);
    await snap(page, testInfo, '03-lookups-pending-files.png');

    // Lượt quét 2: nội dung ổn định → nhập trả lời L-1 và tạo 1 ticket kế hoạch cho CTO.
    hq.engine.drive.scan();
    expect(hq.engine.drive.status().pendingFiles).toBe(0);
    expect(fs.existsSync(path.join(projectDriveDir, 'tra-loi', 'da-xu-ly', 'L-1.md'))).toBe(true);
    expect(fs.existsSync(path.join(projectDriveDir, 'tra-loi', 'L-1.md'))).toBe(false);
    expect(fs.existsSync(path.join(projectDriveDir, 'ke-hoach', 'da-giao', 'ke-hoach-demo.md'))).toBe(true);
    expect(fs.existsSync(path.join(projectDriveDir, 'ke-hoach', 'ke-hoach-demo.md'))).toBe(false);

    const t1 = (hq.store.db.tickets as TicketRow[]).find((t) => t.id === 'T-1');
    expect(t1?.status).toBe('todo');
    const planTickets = (hq.store.db.tickets as TicketRow[]).filter((t) => t.title === 'Kế hoạch kiểm thử Drive');
    expect(planTickets).toHaveLength(1);
    expect(planTickets[0].assignee).toBe('cto');
    expect(planTickets[0].createdBy).toBe('commander');

    await openLookupsFresh(page);
    await expect(page.locator('#lookup-pending')).toContainText('Không có yêu cầu nào đang chờ.');
    await expect(page.locator('#lookup-history')).toContainText('L-1');
    await expect(page.locator('#drive-status')).toContainText(/Tệp đầu vào đang chờ:\s*0|Đang chờ.*0/);
    await snap(page, testInfo, '04-lookups-after-import.png');
  });

  test('4. Thả hoi/phan-hoi-demo.md → tạo đúng 1 vé CTO, chuyển vào hoi/da-giao/', async ({ page }, testInfo) => {
    const beforeIds = new Set((hq.store.db.tickets as TicketRow[]).map((t) => t.id));
    fs.writeFileSync(
      path.join(projectDriveDir, 'hoi', 'phan-hoi-demo.md'),
      '# Phản hồi từ Gemini\nĐề xuất tách hàm kiểm tra đường dẫn Drive.',
    );
    fs.writeFileSync(
      path.join(projectDriveDir, 'hoi', 'phan-hoi-KHONG_HOP_LE.md'),
      '# Slug không hợp lệ\nKhông được phép tạo ticket.',
    );

    scanTwice();

    const created = (hq.store.db.tickets as TicketRow[]).filter((t) => !beforeIds.has(t.id));
    expect(created, 'Thả hoi/phan-hoi-demo.md phải tạo đúng 1 vé CTO').toHaveLength(1);
    expect(created[0].assignee).toBe('cto');
    expect(created[0].projectId).toBe('du-an-drive');
    expect(created[0].body).toContain('Đề xuất tách hàm kiểm tra đường dẫn Drive.');

    expect(fs.existsSync(path.join(projectDriveDir, 'hoi', 'da-giao', 'phan-hoi-demo.md'))).toBe(true);
    expect(fs.existsSync(path.join(projectDriveDir, 'hoi', 'phan-hoi-demo.md'))).toBe(false);
    expect(fs.existsSync(path.join(projectDriveDir, 'hoi', 'da-giao', 'phan-hoi-KHONG_HOP_LE.md'))).toBe(false);

    // Chống trùng lặp nếu thả lại cùng nội dung.
    fs.writeFileSync(
      path.join(projectDriveDir, 'hoi', 'phan-hoi-demo.md'),
      '# Phản hồi từ Gemini\nĐề xuất tách hàm kiểm tra đường dẫn Drive.',
    );
    scanTwice();
    const afterDup = (hq.store.db.tickets as TicketRow[]).filter((t) => !beforeIds.has(t.id));
    expect(afterDup).toHaveLength(1);

    await page.goto(`${baseUrl}/hq#tickets`);
    const createdCard = page.locator(`#t-board button.tk[data-open="${created[0].id}"]`);
    await expect(createdCard).toHaveCount(1);
    await expect(createdCard).toBeVisible();
    await snap(page, testInfo, '05-tickets-phan-hoi-demo.png');
  });

  test('5. Gửi diff rà soát từ Tra cứu → duyet/R-<uuid>.md bất biến → nhận hoi/R-<uuid>.md 1 lần', async ({ page }, testInfo) => {
    await page.goto(`${baseUrl}/hq#lookups`);
    await expect(page.locator('#drive-review-form')).toBeVisible();
    await expect(page.locator('#drive-review-ticket')).toBeVisible();
    await expect(page.locator('#drive-review-diff')).toBeVisible();
    await expect(page.locator('#drive-review-confirm')).toBeVisible();
    await expect(page.locator('#drive-review-submit')).toBeVisible();

    // Giữ nguyên nội dung đang nhập khi DB phát SSE thay đổi.
    const draft = 'diff --git a/server/hq/drive.mjs b/server/hq/drive.mjs\n// draft đang gõ';
    await page.locator('#drive-review-diff').fill(draft);
    hq.store.save();
    await page.waitForTimeout(500);
    await expect(page.locator('#drive-review-diff')).toHaveValue(draft);
    // Kiểm tra cả lần đồng bộ định kỳ 15 giây, không chỉ thông báo SSE.
    await page.waitForTimeout(16_000);
    await expect(page.locator('#drive-review-diff')).toHaveValue(draft);

    // Từ chối diff chứa bí mật / đường dẫn cấm / sai định dạng qua POST /hq/api/drive/review.
    // Mỗi hunk thay thế có đủ một dòng xóa/một dòng thêm; chỉ ca malformed sai cấu trúc.
    const replacementDiff = (file: string, before: string, after: string): string => [
      `diff --git a/${file} b/${file}`,
      `--- a/${file}`,
      `+++ b/${file}`,
      '@@ -1 +1 @@',
      `-${before}`,
      `+${after}`,
      '',
    ].join('\n');
    const sensitiveError = 'Diff chứa bí mật hoặc đường dẫn nhạy cảm';
    for (const { label, diff, error } of [
      {
        label: 'Sai định dạng', diff: 'không phải unified diff',
        error: 'Diff không hợp lệ hoặc vượt giới hạn 64 KiB',
      },
      {
        label: 'Bí mật cấu hình trong nội dung',
        diff: replacementDiff('a.js', 'const value = "old";', `const value = "${GEMINI_FIXTURE}";`),
        error: sensitiveError,
      },
      {
        label: 'Đường dẫn node_modules',
        diff: replacementDiff('node_modules/x.js', 'old', 'updated'), error: sensitiveError,
      },
      {
        label: 'Đường dẫn dữ liệu HQ',
        diff: replacementDiff('data/hq/db.json', '{}', '{"updated":true}'), error: sensitiveError,
      },
    ]) {
      const badResp = await page.request.post(`${baseUrl}/hq/api/drive/review`, {
        headers: { 'x-hq': '1' },
        data: { ticketId: 'T-1', diff },
      });
      expect(badResp.status(), `${label}: diff vi phạm phải bị từ chối`).toBe(400);
      expect(await badResp.json(), `${label}: phải bị từ chối đúng nguyên nhân`).toEqual({ ok: false, error });
    }

    const validDiff = [
      'diff --git a/server/hq/drive.mjs b/server/hq/drive.mjs',
      '--- a/server/hq/drive.mjs',
      '+++ b/server/hq/drive.mjs',
      '@@ -1 +1,2 @@',
      ' // Kiểm tra cầu nối Drive',
      '+export const bridgeReady = true;',
    ].join('\n');

    await page.locator('#drive-review-ticket').selectOption('T-1');
    await page.locator('#drive-review-diff').fill(validDiff);
    await page.locator('#drive-review-confirm').check();

    const reviewRespPromise = page.waitForResponse(
      (res) => res.url().includes('/hq/api/drive/review') && res.request().method() === 'POST',
    );
    await page.locator('#drive-review-submit').click();
    const reviewResp = await reviewRespPromise;
    expect(reviewResp.status()).toBe(200);
    const reviewJson = await reviewResp.json();
    expect(reviewJson.ok).toBe(true);
    expect(reviewJson.id).toMatch(/^R-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

    const reviewId: string = reviewJson.id;
    const resultBox = page.locator('#drive-review-result');
    await expect(resultBox).toBeVisible();
    await expect(resultBox).toContainText(reviewId);
    await expect(resultBox).toContainText(`duyet/${reviewId}.md`);
    await snap(page, testInfo, '06-lookups-review-sent.png');

    const outgoingFile = path.join(projectDriveDir, 'duyet', `${reviewId}.md`);
    expect(fs.existsSync(outgoingFile)).toBe(true);
    const outgoingContent = fs.readFileSync(outgoingFile, 'utf8');
    expect(outgoingContent).toContain('@@ -1 +1,2 @@');

    // Giả lập Gemini trả kết quả rà soát vào hoi/R-<uuid>.md và thêm mã R lạ không khớp.
    const beforeIds = new Set((hq.store.db.tickets as TicketRow[]).map((t) => t.id));
    fs.writeFileSync(
      path.join(projectDriveDir, 'hoi', `${reviewId}.md`),
      '# Nhận xét rà soát\nCần bổ sung test cho đường dẫn Unicode NFD.',
    );
    fs.writeFileSync(
      path.join(projectDriveDir, 'hoi', 'R-00000000-0000-4000-8000-000000000000.md'),
      '# Mã review không tồn tại\nKhông được phép nhận.',
    );

    scanTwice();

    const reviewTickets = (hq.store.db.tickets as TicketRow[]).filter((t) => !beforeIds.has(t.id));
    expect(reviewTickets, 'Chỉ nhận hoi/R-<uuid>.md khớp mã tạo đúng 1 vé CTO').toHaveLength(1);
    expect(reviewTickets[0].assignee).toBe('cto');
    expect(`${reviewTickets[0].title}\n${reviewTickets[0].body}`).toContain('T-1');
    expect(fs.existsSync(path.join(projectDriveDir, 'hoi', 'da-giao', `${reviewId}.md`))).toBe(true);
    expect(fs.existsSync(path.join(projectDriveDir, 'hoi', `${reviewId}.md`))).toBe(false);
    expect(fs.readFileSync(outgoingFile, 'utf8')).toBe(outgoingContent);

    // Chống nhập lại review cùng mã ngay cả khi nội dung bị sửa đổi.
    fs.writeFileSync(
      path.join(projectDriveDir, 'hoi', `${reviewId}.md`),
      '# Nhận xét sửa lại lần 2\nKhông được tạo vé thứ hai.',
    );
    scanTwice();
    const afterEditedDup = (hq.store.db.tickets as TicketRow[]).filter((t) => !beforeIds.has(t.id));
    expect(afterEditedDup).toHaveLength(1);

    await page.goto(`${baseUrl}/hq#tickets`);
    const reviewCard = page.locator(`#t-board button.tk[data-open="${reviewTickets[0].id}"]`);
    await expect(reviewCard).toHaveCount(1);
    await expect(reviewCard).toBeVisible();
    await snap(page, testInfo, '07-tickets-review-imported.png');
  });

  test('6. Đường dẫn Unicode NFD/NFC macOS đồng bộ an toàn', async ({ page }, testInfo) => {
    // Dùng gốc mới để cấu hình cũ còn nguyên không thể làm ca này đỗ.
    const nextDriveDir = path.join(tmpRoot, 'Drive mới kiểm thử', 'Hypexus-Bridge');
    const nfdDriveDir = nextDriveDir.normalize('NFD');
    expect(nfdDriveDir).not.toBe(nfdDriveDir.normalize('NFC'));
    expect(nfdDriveDir.normalize('NFC')).not.toBe(driveDir.normalize('NFC'));
    fs.mkdirSync(nfdDriveDir, { recursive: true });
    const nextProjectDir = path.join(nfdDriveDir, 'du-an-drive');
    const nextBrief = path.join(nextProjectDir, 'brief.md');
    expect(fs.existsSync(nextBrief)).toBe(false);

    await page.goto(`${baseUrl}/hq#settings`);
    await page.locator('#drive-enabled').check();
    await page.locator('#drive-path').fill(nfdDriveDir);
    await page.locator('input[name="drive-project"][value="du-an-drive"]').check();
    await expect(page.locator('input[name="drive-project"][value="du-an-rieng"]')).not.toBeChecked();
    const saveRespPromise = page.waitForResponse(
      (res) => res.url().includes('/hq/api/settings') && res.request().method() === 'POST',
    );
    await page.locator('#s-save').click();
    const saveResp = await saveRespPromise;
    expect(saveResp.request().postDataJSON().driveBridge).toEqual({
      enabled: true, path: nfdDriveDir, projectIds: ['du-an-drive'],
    });
    expect(saveResp.status()).toBe(200);
    const saved = await saveResp.json();
    expect(saved.ok).toBe(true);
    expect(saved.settings.driveBridge).toEqual({
      enabled: true, path: nfdDriveDir, projectIds: ['du-an-drive'],
    });

    // Đọc lại qua API: phản hồi POST đơn lẻ chưa đủ chứng minh đã lưu.
    const stateResp = await page.request.get(`${baseUrl}/hq/api/state`);
    expect(stateResp.status()).toBe(200);
    const state = await stateResp.json();
    expect(state.settings.driveBridge).toEqual(saved.settings.driveBridge);
    expect(state.settings.driveBridge.path.normalize('NFC')).toBe(nextDriveDir.normalize('NFC'));
    expect(state.settings.driveBridge.path.normalize('NFC')).not.toBe(driveDir.normalize('NFC'));

    // Xuất và nhập tại gốc mới chứng minh bridge đã đổi đường dẫn/cache thực sự.
    await expect.poll(() => fs.existsSync(nextBrief)).toBe(true);
    expect(fs.readFileSync(nextBrief, 'utf8')).toContain('Dự án Drive');
    expect(fs.existsSync(path.join(nfdDriveDir, 'du-an-rieng'))).toBe(false);
    const beforeIds = new Set((hq.store.db.tickets as TicketRow[]).map((t) => t.id));
    const feedbackName = 'phan-hoi-unicode-moi.md';
    fs.writeFileSync(
      path.join(nextProjectDir, 'hoi', feedbackName),
      '# Phản hồi đường dẫn Unicode mới\nĐã đồng bộ tại thư mục NFD mới.',
    );
    scanTwice();
    const created = (hq.store.db.tickets as TicketRow[]).filter((t) => !beforeIds.has(t.id));
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ projectId: 'du-an-drive', assignee: 'cto' });
    expect(created[0].body).toContain('Đã đồng bộ tại thư mục NFD mới.');
    expect(fs.existsSync(path.join(nextProjectDir, 'hoi', 'da-giao', feedbackName))).toBe(true);
    expect(fs.existsSync(path.join(nextProjectDir, 'hoi', feedbackName))).toBe(false);

    await page.locator('#nav a[data-tab="lookups"]').click();
    await expect(page.locator('#drive-status')).toContainText('Đang bật');

    const statusResp = await page.request.get(`${baseUrl}/hq/api/drive/status`);
    expect(statusResp.status()).toBe(200);
    const statusJson = await statusResp.json();
    expect(statusJson.ok).toBe(true);
    expect(statusJson.error).toBe('');
    expect(statusJson.enabled).toBe(true);
    expect(statusJson.path).toBe(nfdDriveDir);
    expect(statusJson.projectIds).toEqual(['du-an-drive']);
    expect(statusJson.lastSyncAt).toBeGreaterThan(0);
    expect(statusJson.pendingFiles).toBe(0);
    await snap(page, testInfo, '08-lookups-unicode-new-root.png');
  });
});
