import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  // 预先登录并保存会话，避免逐用例登录撞上登录限流。
  globalSetup: './e2e/global-setup.ts',
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://127.0.0.1:5173',
    // 默认用 Playwright 自带 Chromium；需要系统 Chrome 时再设 PLAYWRIGHT_CHANNEL=chrome。
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    // 离线或内网机器无法下载浏览器时，用 PLAYWRIGHT_EXECUTABLE 指向本机已安装的 Chromium。
    launchOptions: process.env.PLAYWRIGHT_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE }
      : undefined,
    trace: 'retain-on-failure',
  },
  reporter: 'list',
});
