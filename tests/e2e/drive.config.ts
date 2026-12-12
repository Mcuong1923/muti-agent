import path from 'node:path';
import { defineConfig } from '@playwright/test';

// Cấu hình Playwright độc lập cho Drive Bridge: dùng createHq cô lập (cổng 0, autoRun false),
// không khởi động server/index.mjs và không cần bản build .next-e2e.
// Bàn giao T-151: 6 ca bắt buộc, fixture giả sinh lúc chạy; ảnh được đính kèm test.
// M-740: ca 5 kiểm lỗi cụ thể với hunk âm tính hợp lệ; ca 6 đọc lại cấu hình,
// kiểm xuất/nhập tại gốc Unicode mới và đính kèm 08-lookups-unicode-new-root.png.
// Kiểm T-151: Node 24 tsc --noEmit --incremental false và ESLint hai tệp;
// Playwright/Chromium và ảnh thực tế dành cho QA ngoài sandbox sau tích hợp.
// QA sau tích hợp: npx playwright test --config tests/e2e/drive.config.ts
const OUT = path.resolve(process.cwd(), process.env.E2E_OUT || 'test-results/drive');

export default defineConfig({
  testDir: '.',
  testMatch: ['drive.spec.ts'],
  outputDir: OUT,
  timeout: 60_000,
  retries: 0,
  fullyParallel: false,
  workers: 1,
  expect: { timeout: 15_000 },
  use: {
    browserName: 'chromium',
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
