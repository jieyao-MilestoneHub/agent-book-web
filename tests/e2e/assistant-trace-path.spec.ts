/**
 * 透視窗（trace 線）第 1 層：走過的路、時間軸、每一列的花費和合計。
 * 用 e2e 建置才有的範例串流（網址帶 ?af=<名稱>），不會呼叫任何模型。
 * 在真的視窗裡跑：桌機是 400px 的側欄，手機是底部抽屜（展開一步時細節整片滑出）。共用的動作在 assistant-trace-helpers.ts。
 */
import { expect, test } from '@playwright/test';
import { FIXTURES, type FixtureName } from '../../src/lib/assistant/fixtures';
import { count, secsNumber, usd } from '../../src/scripts/assistant-trace/format';
import {
  MIN_BAR_SHARE,
  MIN_DRAWABLE_TURN_MS,
  sumSteps,
  waterfall,
} from '../../src/scripts/assistant-trace/model';
import {
  TEST_TIMEOUT_MS,
  openStep,
  rowOf,
  run,
  stepsOf,
  totalsOf,
  watchCsp,
} from './assistant-trace-helpers';

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });
watchCsp();

test.describe('第 1 層：走過的路', () => {
  for (const name of Object.keys(FIXTURES) as FixtureName[]) {
    test(`${name}：每個步驟一列，標出程式或模型，合計等於 turn-end.totals`, async ({ page }) => {
      const trace = await run(page, name);
      await trace.locator('.at__toggle').click();
      const steps = stepsOf(name);
      const rows = trace.locator('[data-at-step]');
      await expect(rows).toHaveCount(steps.length);
      expect(await rows.evaluateAll((list) => list.map((li) => li.getAttribute('data-at-step')))).toEqual(
        steps.map((s) => s.id),
      );
      await expect(rows.locator('.at-step__sum .at-who')).toHaveText(
        steps.map((s) => (s.actor === 'model' ? '模型' : '程式')),
      );
      // 每一列的秒數，以及模型那幾步的花費
      await expect(rows.locator('[data-at-num="t"]')).toHaveText(steps.map((s) => `${secsNumber(s.ms)} 秒`));
      for (const s of steps.filter((x) => x.costUsd !== undefined))
        await expect(trace.locator(`[data-at-step="${s.id}"] [data-at-num="c"]`)).toHaveText(usd(s.costUsd!));
      // 節點的形狀：程式和模型不一樣，旁邊有文字
      expect(await rows.evaluateAll((list) => list.map((li) => li.getAttribute('data-node')))).toEqual(
        steps.map((s) =>
          s.status === 'blocked' || s.status === 'failed'
            ? 'cross'
            : s.kind === 'confirm'
              ? 'pause'
              : s.actor,
        ),
      );

      const totals = totalsOf(name);
      const total = trace.locator('.at__totals');
      await expect(total.locator('strong')).toHaveText('合計');
      await expect(total.locator('[data-at-total="calls"]')).toHaveText(`模型呼叫 ${totals.modelCalls} 次`);
      await expect(total.locator('[data-at-total="input"]')).toHaveText(
        `輸入 ${count(totals.inputTokens)} token`,
      );
      await expect(total.locator('[data-at-total="output"]')).toHaveText(
        `輸出 ${count(totals.outputTokens)} token`,
      );
      await expect(total.locator('[data-at-total="cost"]')).toHaveText(usd(totals.costUsd));
      await expect(total.locator('[data-at-total="time"]')).toHaveText(`${secsNumber(totals.ms)} 秒`);
      // 收據列上的數字跟合計是同一組
      await expect(trace.locator('.at__row [data-at-total="cost"]')).toHaveText(usd(totals.costUsd));
      await expect(trace.locator('.at__row [data-at-total="time"]')).toHaveText(
        `${secsNumber(totals.ms)} 秒`,
      );
    });
  }

  test('問運費：合計對齊每一列的欄位，並跟各步驟加起來核對', async ({ page }) => {
    const trace = await run(page, 'shipping');
    await trace.locator('.at__toggle').click();
    await expect(trace.locator('.at-total')).toHaveText('合計4.2 秒US$0.0031');
    await expect(trace.locator('.at-total__usage')).toHaveText(
      '模型呼叫 3 次，輸入 2,737 token，輸出 158 token',
    );
    await expect(trace.locator('[data-at-check]')).toHaveText('這幾個數字跟各步驟加起來一致。');
    await expect(trace.locator('[data-at-check]')).toHaveAttribute('data-at-check', 'match');
    // 合計的秒數和花費，跟上面每一列的同一欄對齊
    for (const kind of ['time', 'cost']) {
      const total = (await trace.locator(`.at-total [data-at-total="${kind}"]`).boundingBox())!;
      const cell = (await rowOf(trace, '1-4')
        .locator(`[data-at-num="${kind === 'time' ? 't' : 'c'}"]`)
        .boundingBox())!;
      expect(Math.abs(total.x + total.width - (cell.x + cell.width)), kind).toBeLessThan(1);
    }
  });

  test('瀑布圖：所有步驟共用一條時間軸，起點是它開始的時間，長度是它花的時間', async ({ page }) => {
    const trace = await run(page, 'return-shoes');
    await trace.locator('.at__toggle').click();
    const steps = stepsOf('return-shoes');
    const want = waterfall(steps, totalsOf('return-shoes').ms, MIN_BAR_SHARE);
    const got = await trace.locator('[data-at-step]').evaluateAll((list) =>
      list.map((li) => {
        const track = li.querySelector('.at-wf')!.getBoundingClientRect();
        const bar = li.querySelector('.at-wf__bar')!.getBoundingClientRect();
        return {
          id: li.getAttribute('data-at-step'),
          start: Number((li as HTMLElement).style.getPropertyValue('--at-start')),
          len: Number((li as HTMLElement).style.getPropertyValue('--at-len')),
          trackX: track.x,
          trackW: track.width,
          barX: bar.x,
          barW: bar.width,
        };
      }),
    );
    expect(got.map((g) => g.id)).toEqual(steps.map((s) => s.id));
    got.forEach((g, i) => {
      // 自訂屬性是算出來的比例
      expect(g.start, g.id!).toBeCloseTo(want[i]!.start, 3);
      expect(g.len, g.id!).toBeCloseTo(want[i]!.len, 3);
      // 每一列的軸在同一個位置、同一個寬度
      expect(Math.abs(g.trackX - got[0]!.trackX), g.id!).toBeLessThan(0.5);
      expect(Math.abs(g.trackW - got[0]!.trackW), g.id!).toBeLessThan(0.5);
      // 畫出來的橫條就在那個位置，沒有超出軸
      expect(Math.abs(g.barX - (g.trackX + g.start * g.trackW)), g.id!).toBeLessThan(1);
      expect(Math.abs(g.barW - g.len * g.trackW), g.id!).toBeLessThan(1);
      expect(g.barX + g.barW, g.id!).toBeLessThanOrEqual(g.trackX + g.trackW + 0.5);
    });
    // 一步接一步：後一步的起點不早於前一步
    for (let i = 1; i < got.length; i += 1)
      expect(got[i]!.barX).toBeGreaterThanOrEqual(got[i - 1]!.barX - 0.5);
    // 最久的是等讀者按確認的那 6.2 秒；軸的兩端標著 0 和整輪的秒數
    const longest = got.reduce((a, b) => (b.barW > a.barW ? b : a));
    expect(longest.id).toBe('1-8');
    await expect(trace.locator('.at-axis span')).toHaveText(['0', '13.0 秒']);
    expect(got[0]!.trackW).toBeGreaterThan(250);
  });

  test('花費：每一列寫數字，合計列用一條依比例分段的橫條', async ({ page }) => {
    const trace = await run(page, 'return-shoes');
    await trace.locator('.at__toggle').click();
    const paid = stepsOf('return-shoes').filter((s) => (s.costUsd ?? 0) > 0);
    const segs = trace.locator('.at-split__seg');
    await expect(segs).toHaveCount(paid.length);
    const widths = await segs.evaluateAll((list) => list.map((el) => el.getBoundingClientRect().width));
    const sum = paid.reduce((a, s) => a + s.costUsd!, 0);
    const whole = widths.reduce((a, b) => a + b, 0);
    paid.forEach((s, i) => expect(widths[i]! / whole, s.id).toBeCloseTo(s.costUsd! / sum, 1));
    await expect(trace.locator('[data-at-split]')).toHaveText(
      '花費分給 5 次模型呼叫，最多的是「寫回答」，佔 33%。',
    );
    await expect(trace.locator('.at-split')).toHaveAttribute('aria-label', '每次模型呼叫佔這一輪花費的比例');
    // 每一列沒有花費的橫條了
    await expect(trace.locator('.at-step__sum .at-bar')).toHaveCount(0);
  });

  test('數字用內文字體和等寬數字；時間一律用秒，毫秒只在單步細節出現一次', async ({ page }) => {
    const trace = await run(page, 'return-shoes');
    await trace.locator('.at__toggle').click();
    for (const sel of [
      '.at__row [data-at-total="cost"]',
      '[data-at-num="t"]',
      '.at-total [data-at-total="time"]',
    ]) {
      const font = await trace
        .locator(sel)
        .first()
        .evaluate((el) => {
          const cs = getComputedStyle(el);
          return { family: cs.fontFamily, nums: cs.fontVariantNumeric };
        });
      expect(font.family, sel).not.toContain('Mono');
      expect(font.nums, sel).toContain('tabular-nums');
    }
    // 合計對不上：只說差多少，用秒，不把兩個毫秒數並排
    await expect(trace.locator('[data-at-check]')).toHaveText(
      '時間：各步驟加起來比這一輪回傳的合計多 0.008 秒。',
    );
    await expect(trace.locator('[data-at-check]')).toHaveAttribute('data-at-check', 'mismatch');
    const outside = await trace.evaluate((root) => {
      const copy = root.cloneNode(true) as HTMLElement;
      for (const body of copy.querySelectorAll('.at-step__body')) body.remove();
      return copy.textContent ?? '';
    });
    expect(outside).not.toContain('毫秒');
    const row = await openStep(trace, '1-10');
    expect((await row.locator('.at-step__body').textContent())!.match(/毫秒/g)).toHaveLength(1);
    await expect(row.locator('.at-kv')).toContainText('2.2 秒（2,210 毫秒）');
  });

  test('被擋下：那一列寫明擋下，花費照算', async ({ page }) => {
    const trace = await run(page, 'blocked');
    await trace.locator('.at__toggle').click();
    const entry = trace.locator('[data-at-step="1-2"]');
    await expect(entry.locator('.at-step__title')).toHaveText('入口檢查與分流');
    await expect(entry.locator('.at-step__mark')).toHaveText('擋下');
    await expect(entry).toHaveAttribute('data-node', 'cross');
    await expect(entry.locator('.at-step__out')).toHaveText('擋下這句話，不往下走');
    await expect(entry.locator('[data-at-num="c"]')).toHaveText('US$0.0005');
    await expect(trace.locator('[data-at-step="1-3"] .at-step__out')).toHaveText('沒有記錄這句話');
  });

  test('固定規則決定的步驟：用文字寫明沒有呼叫模型，花費是 US$0', async ({ page }) => {
    const trace = await run(page, 'over-budget');
    await expect(trace.locator('.at__row [data-at-total="cost"]')).toHaveText('US$0');
    await trace.locator('.at__toggle').click();
    await expect(trace.locator('[data-at-step="1-1"] .at-step__mark')).toHaveText('擋下');
    await expect(trace.locator('[data-at-step="1-1"] .at-step__out')).toContainText('這一輪不呼叫模型');
    for (const id of ['1-2', '1-4']) {
      const row = trace.locator(`[data-at-step="${id}"]`);
      await expect(row.locator('.at-step__sum .at-who')).toHaveText('程式');
      await expect(row.locator('[data-at-tag="rules"]')).toHaveText('固定規則');
      await expect(row.locator('[data-at-num="c"]')).toHaveText('US$0');
    }
    // 沒有花費的那一輪不畫佔比
    await expect(trace.locator('.at-split')).toHaveCount(0);
    await expect(trace.locator('.at-total__usage')).toContainText('模型呼叫 0 次');
    const facts = (await openStep(trace, '1-4')).locator('.at-kv');
    await expect(facts).toContainText('固定規則，沒有呼叫模型');
    await expect(facts).toContainText('由固定規則決定，沒有呼叫模型，花費 US$0');
    await expect(trace.locator('.at-total [data-at-total="cost"]')).toHaveText('US$0');
  });
});

test.describe('整輪太短：不畫比例橫條', () => {
  test('額度用完的範例（整輪 0.01 秒）：沒有橫條和時間軸，改成一句說明，每一列照樣寫秒數', async ({
    page,
  }) => {
    const trace = await run(page, 'over-budget');
    await trace.locator('.at__toggle').click();
    expect(Math.max(totalsOf('over-budget').ms, sumSteps(stepsOf('over-budget')).ms)).toBeLessThan(
      MIN_DRAWABLE_TURN_MS,
    );
    await expect(trace).toHaveAttribute('data-at-flat', 'true');
    await expect(trace.locator('[data-at-flat-note]')).toHaveText(
      '整輪不到 0.05 秒，每一步都短到畫不出差別，所以不畫時間的橫條。',
    );
    await expect(trace.locator('.at-axis')).toBeHidden();
    await expect(trace.locator('.at-wf')).toHaveCount(stepsOf('over-budget').length);
    for (const bar of await trace.locator('.at-wf').all()) await expect(bar).toBeHidden();
    // 沒有被放大的比例寫在任何一列上
    expect(
      await trace
        .locator('[data-at-step]')
        .evaluateAll((list) => list.map((li) => (li as HTMLElement).style.getPropertyValue('--at-len'))),
    ).toEqual(stepsOf('over-budget').map(() => ''));
    await expect(trace.locator('[data-at-step] [data-at-num="t"]')).toHaveText(
      stepsOf('over-budget').map((s) => `${secsNumber(s.ms)} 秒`),
    );
  });

  test('接了模型的範例照畫：有時間軸，沒有那句說明', async ({ page }) => {
    const trace = await run(page, 'shipping');
    await trace.locator('.at__toggle').click();
    await expect(trace).toHaveAttribute('data-at-flat', 'false');
    await expect(trace.locator('[data-at-flat-note]')).toBeHidden();
    await expect(trace.locator('.at-axis')).toBeVisible();
    await expect(trace.locator('.at-wf').first()).toBeVisible();
  });
});
