/**
 * 視窗的程式第一次打開時才下載（src/scripts/assistant-boot.ts）。這裡測下載失敗的那一次：
 * 讀者再按一次入口要能打開，不用重新整理頁面。
 */
import { expect, test } from '@playwright/test';
import { SEL } from '../../src/lib/assistant/contract';

test.use({ reducedMotion: 'reduce' });

/** 等入口出現、視窗打開的時限：視窗的程式排在字體後面下載，機器忙的時候要幾十秒。 */
const OPEN_TIMEOUT_MS = 60_000;
/** 建置後視窗那一包的檔名：assistant-panel.<雜湊>.js。 */
const PANEL_CHUNK = /\/assistant-panel\.[\w-]+\.js$/;

test('視窗的程式第一次下載失敗：再按一次入口會重新下載並打開', async ({ page }) => {
  test.setTimeout(120_000);
  let attempts = 0;
  // 第一次要這一包時當成斷線，之後照常給
  await page.route(PANEL_CHUNK, (route) => {
    attempts += 1;
    return attempts === 1 ? route.abort('internetdisconnected') : route.continue();
  });
  await page.goto('/');
  const launcher = page.locator(SEL.launcher);
  await expect(launcher).toBeVisible({ timeout: OPEN_TIMEOUT_MS });

  await launcher.click();
  await expect.poll(() => attempts, { timeout: OPEN_TIMEOUT_MS }).toBe(1);
  // 視窗還沒建出來：頁面上沒有打開的視窗
  await expect(page.locator(`${SEL.panel}[data-open="true"]`)).toHaveCount(0);

  await launcher.click();
  await expect(page.locator(SEL.panel)).toHaveAttribute('data-open', 'true', { timeout: OPEN_TIMEOUT_MS });
  expect(attempts).toBe(2);
  await expect(page.locator(SEL.input)).toBeVisible();
});
