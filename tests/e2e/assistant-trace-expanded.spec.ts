/**
 * 透視窗（trace 線）：每一層都展開之後的無障礙、鍵盤、點擊範圍，以及英文頁的標籤。
 * 用 e2e 建置才有的範例串流（網址帶 ?af=<名稱>），不會呼叫任何模型。
 * 在真的視窗裡跑：桌機是 400px 的側欄，手機是底部抽屜（展開一步時細節整片滑出）。共用的動作在 assistant-trace-helpers.ts。
 */
import { expect, test } from '@playwright/test';
import { SEL } from '../../src/lib/assistant/contract';
import { FIXTURES, type FixtureName } from '../../src/lib/assistant/fixtures';
import {
  TEST_TIMEOUT_MS,
  axeViolations,
  expandAll,
  isSheet,
  openSections,
  openStep,
  overflow,
  run,
  stepsOf,
  untagged,
  watchCsp,
} from './assistant-trace-helpers';

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });
watchCsp();

test.describe('全部展開', () => {
  for (const name of Object.keys(FIXTURES) as FixtureName[]) {
    test(`${name}：無障礙（axe）`, async ({ page }) => {
      await run(page, name);
      await expandAll(page);
      await expect(page.locator('.at-step__body').first()).toBeVisible();
      expect(await axeViolations(page)).toEqual([]);
    });
  }

  for (const prefix of ['', '/en']) {
    test(`${prefix || '/'} 標籤收成「+N」：點開列出全部標籤的那一段也過 axe，英文頁沒有沒標 lang 的中文`, async ({
      page,
    }) => {
      // 寬 360px 時退鞋子的四顆標籤一行放不下，一定有「+N」
      await page.setViewportSize({ width: 360, height: 780 });
      const trace = await run(page, 'return-shoes', { prefix });
      const more = trace.locator('[data-at-chip="more"]');
      await expect(more).toBeVisible();
      await more.click();
      await expect(trace.locator('.at__all [data-at-chip]')).toHaveCount(4);
      expect(await axeViolations(page)).toEqual([]);
      if (prefix) expect(await untagged(page)).toEqual([]);
    });
  }

  test('手機 return-shoes：十二步逐一整片滑出，每一層各跑一次 axe', async ({ page }) => {
    test.skip(!isSheet(page), '桌機全部展開時，上面那一條已經一次檢查完十二步');
    const trace = await run(page, 'return-shoes');
    await trace.locator('.at__toggle').click();
    const ids = stepsOf('return-shoes').map((s) => s.id);
    expect(ids).toHaveLength(12);
    for (const id of ids) {
      const row = await openStep(trace, id);
      await openSections(row);
      // 收據列和花費列上面那一條檢查過了，這裡只看滑出來的這一步
      expect(await axeViolations(page, `[data-at-step="${id}"]`), id).toEqual([]);
      await row.locator('> details').evaluate((d: HTMLDetailsElement) => (d.open = false));
    }
  });

  for (const width of [360, 400]) {
    for (const name of ['shipping', 'return-shoes', 'over-budget'] as const) {
      test(`${name}：寬 ${width}px 沒有橫向捲動，每一樣東西都在視窗裡`, async ({ page }) => {
        await page.setViewportSize({ width, height: 780 });
        await run(page, name);
        await expandAll(page);
        await expect(page.locator('.at-step__body:visible').first()).toBeVisible();
        expect(await overflow(page)).toBeLessThanOrEqual(0);
        const outside = await page.evaluate((limit) => {
          const out: string[] = [];
          for (const el of document.querySelectorAll('.at *, .al *')) {
            const box = el.getBoundingClientRect();
            if (box.width && (box.right > limit + 0.5 || box.left < -0.5))
              out.push(`${el.className || el.tagName} ${Math.round(box.left)}–${Math.round(box.right)}`);
          }
          return out;
        }, width);
        expect(outside).toEqual([]);
        // 長的原文在紙裡面換行，不撐寬紙
        const wide = await page
          .locator('.at-paper')
          .evaluateAll((list) => list.filter((el) => el.scrollWidth > el.clientWidth).length);
        expect(wide).toBe(0);
      });
    }
  }

  test('鍵盤走得到每一層：Tab 到「看過程」按 Enter 展開，再展開一步', async ({ page }) => {
    const trace = await run(page, 'shipping');
    await trace.locator('.at__toggle').focus();
    await page.keyboard.press('Enter');
    await expect(trace.locator('.at__steps')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(trace.locator('[data-at-step="1-1"] > details > summary')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(trace.locator('[data-at-step="1-1"] .at-step__body')).toBeVisible();
  });

  for (const name of ['shipping', 'return-shoes', 'over-budget'] as const) {
    test(`${name}：在視窗裡全部展開，沒有東西跑出視窗、沒有重疊到輸入框`, async ({ page }) => {
      await run(page, name);
      await expandAll(page);
      await expect(page.locator('.at-step__body:visible').first()).toBeVisible();
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      const outside = await page.locator(SEL.panel).evaluate((panel) => {
        const frame = panel.getBoundingClientRect();
        const out: string[] = [];
        for (const el of panel.querySelectorAll('.at *, .al *')) {
          const box = el.getBoundingClientRect();
          if (box.width && (box.right > frame.right + 0.5 || box.left < frame.left - 0.5))
            out.push(`${el.className || el.tagName} ${Math.round(box.left)}–${Math.round(box.right)}`);
        }
        return out;
      });
      expect(outside).toEqual([]);
      // 對話區自己不能橫向捲動
      const log = page.locator(SEL.panel).locator('[role="log"]');
      expect(await log.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    });
  }

  test('可以點的元素點擊範圍至少 44px 高', async ({ page }) => {
    await run(page, 'return-shoes');
    await expandAll(page);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll('.at button, .at summary, .at a, .al button, .al summary')]
        .filter((el) => (el as HTMLElement).checkVisibility())
        .map((el) => ({ name: el.className, height: el.getBoundingClientRect().height }))
        .filter((x) => x.height < 44),
    );
    expect(small).toEqual([]);
  });
});

test.describe('/en/：透視窗自己的標籤沒有中文', () => {
  for (const name of Object.keys(FIXTURES) as FixtureName[]) {
    test(name, async ({ page }) => {
      const trace = await run(page, name, { prefix: '/en' });
      await expandAll(page);
      // 原文（文件、提示、模型輸出、工具回傳）是中文的都標了 lang，不算；其餘都是這條線寫的字
      const leaks = await untagged(page);
      expect(leaks).toEqual([]);
      // lang 的值要是瀏覽器認得的語言代碼（axe 的 valid-lang），其餘規則在英文頁也照過
      expect(await axeViolations(page)).toEqual([]);
      await expect(trace.locator('.at__toggle')).toHaveText('Show the steps');
      await expect(trace.locator('.at-total strong')).toHaveText('Total');
      await expect(trace.locator('.at-step__sum .at-who').first()).toHaveText('Program');
    });
  }

  test('收據列和花費列讀起來是英文', async ({ page }) => {
    const trace = await run(page, 'over-budget', { prefix: '/en' });
    await expect(trace.locator('.at__row [data-at-total="time"]')).toHaveText('0.01 s');
    await trace.locator('.at__toggle').click();
    await expect(trace.locator('[data-at-step="1-4"] [data-at-tag="rules"]')).toHaveText('Fixed rules');
    const ledger = page.locator(SEL.ledger);
    await expect(ledger.locator('[data-al="conversation"]')).toHaveText('This conversation US$0, 0.01 s');
    await expect(ledger.locator('[data-al="budget"]')).toHaveText('Site-wide today US$0.99 of 1.00');
    await expect(ledger.locator('[data-al="fallback"]')).toHaveText(
      'Today’s site-wide budget is spent. No model is connected now, and fixed rules decide each step.',
    );
  });
});
