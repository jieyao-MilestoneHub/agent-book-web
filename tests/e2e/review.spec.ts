/**
 * 審查基準裡要在瀏覽器上看的部分（docs/review-criteria.md 的 A3）。
 * 桌機和手機兩種畫面各跑一次（playwright.config.ts 的 desktop、mobile）。
 */
import { expect, test, type Page } from '@playwright/test';

test.use({ reducedMotion: 'reduce' });

const LOCALES = ['', '/zh-hans', '/en'];

/** 走過第 1 到 3 站的讀者：回訪的首頁會換成進度卡。 */
const RETURNING = JSON.stringify({
  v: 1,
  levels: { '01': [1, 2, 3], '02': [1, 2, 3], '03': [1, 2, 3] },
  done: { '01': '2026-12-18T00:00:00Z', '02': '2026-12-18T00:00:00Z', '03': '2026-12-18T00:00:00Z' },
  terms: ['01-1', '01-2', '01-3', '02-1', '02-1-1', '03-1', '03-2'],
});

const inFirstScreen = async (page: Page, selector: string) => {
  const box = await page.locator(selector).first().boundingBox();
  const height = await page.evaluate(() => innerHeight);
  expect(box, `${selector} 要畫得出來`).not.toBeNull();
  expect(box!.y + box!.height, `${selector} 要在第一屏`).toBeLessThanOrEqual(height);
};

test('樣式真的載入了：設計用的顏色和字體都有套上', async ({ page }) => {
  // 樣式表的 @import 失效時，其他檢查都還會過，只有畫面整個變成沒排版的樣子
  for (const path of ['/', '/stations/01/', '/complete/', '/en/']) {
    await page.goto(path);
    const style = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const btn = document.querySelector('.btn');
      return {
        accent: root.getPropertyValue('--color-accent').trim(),
        font: getComputedStyle(document.body).fontFamily,
        btnBg: btn ? getComputedStyle(btn).backgroundColor : 'none',
      };
    });
    expect(style.accent, path).not.toBe('');
    expect(style.font, path).toContain('Noto Sans');
    expect(style.btnBg, path).not.toBe('rgba(0, 0, 0, 0)');
  }
});

for (const locale of LOCALES) {
  test(`首頁第一屏看得到標題和主按鈕：第一次來${locale || '（繁中）'}`, async ({ page }) => {
    await page.goto(`${locale}/`);
    await inFirstScreen(page, '#hero-title');
    await inFirstScreen(page, '[data-hero-cta]');
  });

  test(`首頁第一屏看得到標題和主按鈕：回訪${locale || '（繁中）'}`, async ({ page }) => {
    await page.goto(`${locale}/`);
    await page.evaluate((v) => localStorage.setItem('agentmap:progress', v), RETURNING);
    await page.reload();
    await expect(page.locator('[data-returning]')).toBeVisible();
    await inFirstScreen(page, '#hero-title');
    await inFirstScreen(page, '[data-hero-cta]');
    // 主按鈕帶去下一站，不是從第 1 站重來
    await expect(page.locator('[data-hero-cta]')).toHaveAttribute('href', /stations\/04\/$/);
  });
}

test('揭曉時結果不被底部的引導列蓋住', async ({ page }) => {
  await page.goto('/stations/02/');
  await page.evaluate(() =>
    localStorage.setItem(
      'agentmap:progress',
      JSON.stringify({ v: 1, levels: { '02': [1] }, done: {}, terms: [] }),
    ),
  );
  await page.reload();
  const guide = page.locator('[data-guide]');
  for (let i = 0; i < 8 && !(await guide.getByText('店長的決定').isVisible()); i++)
    await guide.locator('[data-primary]').click();
  await guide.getByRole('button', { name: '聽 FAQ 的', exact: true }).click();
  await guide.getByRole('button', { name: '猜她會怎麼答', exact: true }).click();
  await guide.getByRole('button', { name: '✓ 可以退', exact: true }).click();
  await expect(guide).toContainText('跟你猜的不一樣。');
  // 等捲動停下來
  await page.waitForTimeout(400);
  const tries = await page.locator('[data-tries]').boundingBox();
  const bar = await page.locator('.guide__bar').boundingBox();
  expect(tries!.y + tries!.height, '「問 3 次」的結果要在引導列上方').toBeLessThanOrEqual(bar!.y);
  expect(tries!.y, '結果要在畫面裡').toBeGreaterThanOrEqual(0);

  // 資訊量：引導列只放一句重點，實測細節摺在次數下面，打開才看得到
  const why = await page.locator('.guide__why').textContent();
  expect([...(why ?? '')].length, '引導列的 why 不超過 70 字').toBeLessThanOrEqual(70);
  const more = page.locator('[data-why-more]');
  await expect(more).toBeVisible();
  await expect(more).not.toHaveAttribute('open', '');
  await more.locator('summary').click();
  await expect(more.locator('p')).toContainText('篩掉');
  // 換到下一關，細節收起來、內容換掉
  await guide.getByRole('button', { name: '繼續', exact: true }).click();
  await guide.getByRole('button', { name: '下一關', exact: true }).click();
  await expect(more).toBeHidden();
});

test('需求卡練習：選完才揭曉，六題都分好才出現五條原則', async ({ page }) => {
  await page.goto('/practice/');
  const end = page.locator('[data-practice-end]');
  await expect(end).toBeHidden();
  const items = page.locator('[data-item]');
  const n = await items.count();
  for (let i = 0; i < n; i++) {
    const item = items.nth(i);
    await expect(item.locator('[data-reveal]')).toBeHidden();
    await item.locator('[data-pick="a"]').click();
    await expect(item.locator('[data-reveal]')).toBeVisible();
    await expect(item.locator('[data-verdict]')).not.toBeEmpty();
  }
  await expect(page.locator('[data-practice-count]')).toContainText(`${n} / ${n}`);
  await expect(end).toBeVisible();
});
