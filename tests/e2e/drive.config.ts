import path from 'node:path';
import { defineConfig } from '@playwright/test';

// Cấu hình Playwright độc lập cho Drive Bridge: dùng createHq cô lập (cổng 0, autoRun false),
// không khởi động server/index.mjs và không cần bản build .next-e2e.
// Bàn giao T-151: 6 ca bắt buộc, fixture giả sinh lúc chạy; ảnh được đính kèm test.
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
