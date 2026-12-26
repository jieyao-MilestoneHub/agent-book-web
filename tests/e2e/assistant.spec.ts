/**
 * 智能客服跨三條線的檢查：入口、視窗、透視窗、跑對話接在一起之後還對不對。
 * 用 e2e 建置才有的範例串流（網址帶 ?af=<名稱>），不會呼叫任何模型。
 */
import { expect, test } from '@playwright/test';
import { SEL } from '../../src/lib/assistant/contract';

test.use({ reducedMotion: 'reduce' });

test('範例串流：打開、送出、看到回答和這一輪的事件', async ({ page }) => {
  await page.goto('/?af=shipping');
  await page.locator(SEL.launcher).click();
  await expect(page.locator(SEL.panel)).toHaveAttribute('data-open', 'true');
  await page.locator(SEL.input).fill('運費多少？');
  await page.locator(SEL.send).click();
  await expect(page.locator(SEL.answer)).toHaveAttribute('data-source', 'live');
  await expect(page.locator(SEL.answer)).toContainText('NT$990');
  await expect(page.locator(SEL.mode)).toHaveAttribute('data-mode', 'live');
  await expect(page.locator(SEL.trace)).not.toBeEmpty();
});

test('範例串流：會改資料的工具先等讀者按確認', async ({ page }) => {
  await page.goto('/?af=return-shoes');
  await page.locator(SEL.launcher).click();
  await page.locator(SEL.input).fill('我要退 QY2611110146 的鞋子。');
  await page.locator(SEL.send).click();
  await page.locator(SEL.confirmYes).click();
  await expect(page.locator(SEL.answer).last()).toContainText('R1117001');
});

test('沒有 JavaScript 時，入口不出現', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator(SEL.root)).toBeHidden();
  await context.close();
});
