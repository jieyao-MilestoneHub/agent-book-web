import { defineConfig, devices } from '@playwright/test';

// 幾個 worktree 同時跑測試時，各自設不同的 E2E_PORT，才不會測到別人的網站。
const port = Number(process.env.E2E_PORT) || 4322;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: `http://localhost:${port}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `npm run build && npx astro preview --port ${port} --ignore-lock`,
    url: `http://localhost:${port}`,
    // e2e 建置才載入範例串流（網址帶 ?af=<名稱>），正式建置沒有這一段
    env: { PUBLIC_ASSISTANT_E2E: '1' },
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
