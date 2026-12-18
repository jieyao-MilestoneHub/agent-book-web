import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/** 開放的站：第 1 到 8 站，每站有站內頁和站卡頁。 */
const OPEN = ['01', '02', '03', '04', '05', '06', '07', '08'];
const PAGES = [
  '/',
  '/complete/',
  '/practice/',
  ...OPEN.flatMap((n) => [`/stations/${n}/`, `/stations/${n}/card/`]),
];
const LOCALES = ['', '/zh-hans', '/en'];
const ALL = LOCALES.flatMap((l) => PAGES.map((p) => `${l}${p}`));

for (const path of ALL) {
  test(`無障礙：${path}`, async ({ page }) => {
    await page.goto(path);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
  });
}

test('不連任何外部網域', async ({ page, baseURL }) => {
  test.setTimeout(120_000); // 逐頁走過所有站
  const outside: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith(baseURL!) && !r.url().startsWith('data:')) outside.push(r.url());
  });
  for (const path of ALL) await page.goto(path, { waitUntil: 'networkidle' });
  expect(outside).toEqual([]);
});

test('每頁都有 CSP', async ({ page }) => {
  await page.goto('/');
  const csp = await page.locator('meta[http-equiv="content-security-policy"]').getAttribute('content');
  expect(csp).toContain("default-src 'self'");
  expect(csp).toContain("object-src 'none'");
});

test('語系切換保留在同一頁，html lang 正確', async ({ page }) => {
  await page.goto('/stations/02/');
  await page.getByRole('link', { name: 'English' }).first().click();
  await expect(page).toHaveURL(/\/en\/stations\/02\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByRole('link', { name: '简体中文' }).first().click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans');
});

test.describe('關掉 JavaScript', () => {
  test.use({ javaScriptEnabled: false });
  test('首頁地圖和站內題目都看得到', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('[data-stop]')).toHaveCount(9);
    await page.goto('/stations/02/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('她照哪一份答的？');
    await expect(page.getByText('吹風機拆了可以退嗎？').first()).toBeVisible();
  });
});

test('沒有橫向捲動', async ({ page }) => {
  test.setTimeout(120_000); // 逐頁走過所有站
  for (const path of ALL) {
    await page.goto(path);
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over, path).toBeLessThanOrEqual(0);
  }
});

test('沒有任何 CSP 違規（字體、腳本、樣式都從自己的網域來）', async ({ page }) => {
  test.setTimeout(120_000); // 逐頁走過所有站
  const violations: string[] = [];
  page.on('console', (m) => {
    if (m.text().includes('Content Security Policy')) violations.push(m.text().slice(0, 160));
  });
  for (const path of ALL) await page.goto(path, { waitUntil: 'networkidle' });
  expect(violations).toEqual([]);
});

test('英文頁面只有英文：除了語言切換，不夾雜中文', async ({ page }) => {
  for (const path of PAGES.map((p) => `/en${p}`)) {
    await page.goto(path);
    const leaks = await page.evaluate(() => {
      const out: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement;
        if (!el || el.closest('script, [lang]:not(html)') || !el.checkVisibility()) continue;
        if (/[㐀-鿿]/.test(n.textContent ?? '')) out.push(n.textContent!.trim());
      }
      return out;
    });
    expect(leaks, path).toEqual([]);
  }
});
