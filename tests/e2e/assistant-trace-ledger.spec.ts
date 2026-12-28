/**
 * 透視窗（trace 線）：視窗底部整段對話的花費列。
 * 用 e2e 建置才有的範例串流（網址帶 ?af=<名稱>），不會呼叫任何模型。
 * 在真的視窗裡跑：桌機是 400px 的側欄，手機是底部抽屜（展開一步時細節整片滑出）。共用的動作在 assistant-trace-helpers.ts。
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { SEL } from '../../src/lib/assistant/contract';
import { FIXTURES, type FixtureName } from '../../src/lib/assistant/fixtures';
import { secs, usd, usdCap, usdCents } from '../../src/scripts/assistant-trace/format';
import { fill } from '../../src/scripts/assistant-trace/strings';
import {
  TEST_TIMEOUT_MS,
  ask,
  downloaded,
  events,
  run,
  sameAsRecord,
  savedSteps,
  savedTotals,
  stringsOf,
  watchCsp,
} from './assistant-trace-helpers';

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });
watchCsp();

test.describe('整段對話：視窗底部的花費列', () => {
  test('合計、今天全站的額度和進度條', async ({ page }) => {
    await run(page, 'shipping');
    const ledger = page.locator(SEL.ledger);
    await expect(ledger.locator('[data-al="conversation"]')).toHaveText('這段對話 US$0.0031，4.2 秒');
    await expect(ledger.locator('[data-al="budget"]')).toHaveText('今天全站已用 US$0.37／1.00');
    const bar = ledger.locator('progress');
    await expect(bar).toHaveAttribute('aria-label', '今天全站的額度用了多少');
    expect(await bar.evaluate((p: HTMLProgressElement) => [p.value, p.max])).toEqual([0.3731, 1]);
    await expect(ledger.locator('[data-al="fallback"]')).toBeHidden();
    // 額度是一條跟整列一樣寬的細量表；左邊這段對話，右邊今天全站
    const sum = (await ledger.locator('.al__sum').boundingBox())!;
    const meter = (await bar.boundingBox())!;
    expect(meter.width).toBeGreaterThan(sum.width - 2);
    expect(meter.height).toBeLessThanOrEqual(6);
    const left = (await ledger.locator('[data-al="conversation"]').boundingBox())!;
    const right = (await ledger.locator('[data-al="budget"]').boundingBox())!;
    expect(left.x).toBeLessThan(right.x);
    expect(Math.abs(left.y - right.y)).toBeLessThan(2);
  });

  test('停在等確認時，合計是到目前為止的步驟；按下確認後換成整輪的合計', async ({ page }) => {
    await ask(page, 'return-shoes');
    const ledger = page.locator(SEL.ledger);
    await expect(page.locator('.at')).toHaveAttribute('data-at-state', 'waiting');
    await expect(ledger.locator('[data-al="conversation"]')).toHaveText('這段對話 US$0.0038，4.0 秒');
    await expect(ledger.locator('[data-al="budget"]')).toHaveText('還沒有今天的額度資料');
    await page.locator(SEL.confirmYes).click();
    await expect(ledger.locator('[data-al="conversation"]')).toHaveText('這段對話 US$0.0072，13.0 秒');
    await expect(ledger.locator('[data-al="budget"]')).toHaveText('今天全站已用 US$0.42／1.00');
  });

  test('額度用完：直接說明為什麼現在沒有接模型', async ({ page }) => {
    await run(page, 'over-budget');
    const ledger = page.locator(SEL.ledger);
    await expect(ledger.locator('[data-al="fallback"]')).toHaveText(
      '今天全站的額度用完了。現在沒有接模型，每一步由固定規則決定。',
    );
    await expect(ledger.locator('[data-al="conversation"]')).toHaveText('這段對話 US$0，0.01 秒');
    await expect(ledger.locator('[data-al="budget"]')).toHaveText('今天全站已用 US$0.99／1.00');
    await expect(ledger.locator('[data-al="fallback"]')).toBeVisible();
    expect(await ledger.locator('progress').evaluate((p: HTMLProgressElement) => p.value)).toBe(0.9912);
  });

  for (const name of Object.keys(FIXTURES) as FixtureName[]) {
    test(`${name}：畫面上每一列、合計、花費列的數字，都等於下載的 JSON 裡的數字`, async ({ page }) => {
      const trace = await run(page, name);
      await trace.locator('.at__toggle').click();
      const saved = await downloaded(page);
      const totals = savedTotals(saved);
      await sameAsRecord(trace, savedSteps(saved), totals);
      const S = await stringsOf('zh-hant');
      const ledger = page.locator(SEL.ledger);
      await expect(ledger.locator('[data-al="conversation"]')).toHaveText(
        fill(S.ledger.conversation, { cost: usd(totals.costUsd), secs: secs(S, totals.ms) }),
      );
      const budget = saved.findLast((e) => e.type === 'budget');
      await expect(ledger.locator('[data-al="budget"]')).toHaveText(
        budget?.type === 'budget'
          ? fill(S.ledger.budget, { spent: usdCents(budget.spentUsd), cap: usdCap(budget.capUsd) })
          : S.ledger.noBudget,
      );
    });
  }

  for (const name of ['shipping', 'return-shoes', 'guide'] as const) {
    test(`${name}：下載的 JSON 等於餵進來的事件`, async ({ page }) => {
      await run(page, name);
      const ledger = page.locator(SEL.ledger);
      await ledger.locator('.al__sum').click();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        ledger.locator('[data-al="download"]').click(),
      ]);
      expect(download.suggestedFilename()).toBe('ask-xiaoqing-trace.json');
      const saved: unknown = JSON.parse(await readFile(await download.path(), 'utf8'));
      expect(saved).toEqual(JSON.parse(JSON.stringify(events(name))));
    });
  }
});
