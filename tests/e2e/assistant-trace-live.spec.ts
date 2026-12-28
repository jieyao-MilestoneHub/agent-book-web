/**
 * 透視窗（trace 線）：真的對話（網址不帶 ?af=，沒接模型，在瀏覽器裡跑），
 * 以及「跑到一半退回」和「不接續沒有簽章的紀錄」（?aapi= 加假的後端）。都不會呼叫任何模型。
 * 共用的動作在 assistant-trace-helpers.ts。
 */
import { expect, test } from '@playwright/test';
import { SEL } from '../../src/lib/assistant/contract';
import type { AssistantEvent } from '../../src/lib/assistant/types';
import { secsNumber, usd } from '../../src/scripts/assistant-trace/format';
import { MIN_DRAWABLE_TURN_MS, sumSteps } from '../../src/scripts/assistant-trace/model';
import {
  TEST_TIMEOUT_MS,
  ASK,
  WITH_API,
  asLines,
  axeViolations,
  converse,
  cutParts,
  downloaded,
  events,
  expandAll,
  overflow,
  run,
  sameAsRecord,
  savedSteps,
  savedTotals,
  serveLines,
  slot,
  stepsOf,
  stringsOf,
  untagged,
  watchCsp,
} from './assistant-trace-helpers';

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });
watchCsp();

test.describe('真的對話（網址不帶 ?af=，沒接模型）', () => {
  for (const [name, url, text] of [
    ['首頁問運費', '/', '運費多少？'],
    ['站頁問這本書', '/stations/02/', '哪一站在講 RAG？'],
  ] as const) {
    test(`${name}：畫面上的數字等於下載的 JSON；太短就不畫橫條`, async ({ page }) => {
      const trace = await converse(page, url, text);
      await trace.locator('.at__toggle').click();
      const saved = await downloaded(page);
      const steps = savedSteps(saved);
      const totals = savedTotals(saved);
      expect(steps.length).toBeGreaterThan(0);
      // 沒接模型：沒有任何一步呼叫模型，花費是 0
      expect(totals).toMatchObject({ modelCalls: 0, costUsd: 0 });
      await sameAsRecord(trace, steps, totals);
      await expect(page.locator(SEL.ledger).locator('[data-al="conversation"]')).toHaveText(
        `這段對話 ${usd(totals.costUsd)}，${secsNumber(totals.ms)} 秒`,
      );
      await expect(trace.locator('[data-at-check]')).toHaveAttribute('data-at-check', 'match');
      // 每一步只有幾毫秒：不把 1 毫秒的那一步放大成佔滿整條
      const flat = Math.max(totals.ms, sumSteps(steps).ms) < MIN_DRAWABLE_TURN_MS;
      await expect(trace).toHaveAttribute('data-at-flat', String(flat));
      if (flat) {
        await expect(trace.locator('[data-at-flat-note]')).toContainText('不畫時間的橫條');
        await expect(trace.locator('.at-wf').first()).toBeHidden();
        await expect(trace.locator('.at-axis')).toBeHidden();
      }
      expect(await overflow(page)).toBeLessThanOrEqual(0);
    });
  }

  test('退鞋子：合計不含等你按確認的時間，照實寫出來', async ({ page }) => {
    const trace = await converse(page, '/', '我要退 QY2611110146 的鞋子。', true);
    await trace.locator('.at__toggle').click();
    const saved = await downloaded(page);
    const steps = savedSteps(saved);
    const totals = savedTotals(saved);
    await sameAsRecord(trace, steps, totals);
    const wait = steps.find((s) => s.kind === 'confirm')!.ms;
    const check = trace.locator('[data-at-check]');
    if (sumSteps(steps).ms - totals.ms === wait && wait > 0)
      await expect(check).toHaveText(`時間：合計不含等你按確認的 ${secsNumber(wait)} 秒。`);
    else await expect(check).toHaveAttribute('data-at-check', /match|mismatch/);
  });

  test('站頁問這本書：第一顆文件標籤讀得到小標，收起時仍然一行', async ({ page }) => {
    const trace = await converse(page, '/stations/02/', '哪一站在講 RAG？');
    const pill = trace.locator('.at__chips [data-at-chip="doc"] .at-chip__pill').first();
    const name = (await pill.textContent())!;
    expect(name).toContain('・');
    // 小標那一半完整；完整名稱在提示文字裡
    await expect(pill.locator('.at-chip__sec')).toHaveText(name.slice(name.indexOf('・')));
    expect((await cutParts(trace)).sec).toBe(false);
    await expect(pill).toHaveAttribute('title', name);
    expect((await slot(page).boundingBox())!.height).toBeLessThan(46);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test('範例串流的本書導覽：標籤擠的時候截的是文件名，小標留著', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const trace = await run(page, 'guide');
    const pill = trace.locator('.at__chips [data-at-chip="doc"] .at-chip__pill').first();
    await expect(pill).toHaveText('九站在學什麼・02 找資料');
    await expect(pill.locator('.at-chip__sec')).toHaveText('・02 找資料');
    expect((await cutParts(trace)).sec).toBe(false);
    expect((await slot(page).boundingBox())!.height).toBeLessThan(46);
  });

  for (const [name, url, text] of [
    ['首頁問運費', '/en/', 'How much is shipping?'],
    ['站頁問這本書', '/en/stations/02/', 'Which station covers RAG?'],
  ] as const) {
    test(`/en/ ${name}：全部展開，沒有沒標 lang 的中文`, async ({ page }) => {
      const trace = await converse(page, url, text);
      await trace.locator('.at__toggle').click();
      const saved = await downloaded(page);
      await sameAsRecord(trace, savedSteps(saved), savedTotals(saved), 's');
      await expandAll(page);
      expect(await untagged(page)).toEqual([]);
      // 長的英文名稱：截的是文件名，小標留著
      if (await trace.locator('.at__chips [data-at-chip="doc"]').count())
        expect((await cutParts(trace)).sec).toBe(false);
    });
  }
});

test.describe('跑到一半才退回沒接模型的版本', () => {
  // 後端接了模型跑完額度檢查和入口檢查，接著回報出錯就斷了；剩下的由瀏覽器裡的固定規則接手
  const head = (): AssistantEvent[] => {
    const all = events('shipping');
    const start = all.find((e) => e.type === 'turn-start')!;
    const steps = stepsOf('shipping').slice(0, 2);
    return [
      start,
      ...steps.map((step) => ({ type: 'step', step }) as const),
      { type: 'fallback', reason: 'error' },
    ];
  };

  test('先前接模型的步驟留著，後面是程式的步驟；收據列、合計、花費列都算進前面的花費', async ({ page }) => {
    await serveLines(page, [asLines(head())]);
    const trace = await converse(page, WITH_API, '運費多少？');
    await trace.locator('.at__toggle').click();
    const saved = await downloaded(page);
    // 一輪只有一個 turn-start，後面只有 fallback
    expect(saved.filter((e) => e.type === 'turn-start')).toHaveLength(1);
    expect(saved.filter((e) => e.type === 'fallback')).toHaveLength(1);
    const steps = savedSteps(saved);
    const before = stepsOf('shipping').slice(0, 2);
    expect(steps.length).toBeGreaterThan(before.length);
    // 步驟編號接著往下，前兩步就是後端回報的那兩步
    expect(steps.map((s) => s.id)).toEqual(steps.map((_, i) => `1-${i + 1}`));
    expect(steps.slice(0, 2)).toEqual(JSON.parse(JSON.stringify(before)));
    const rows = trace.locator('[data-at-step]');
    await expect(rows).toHaveCount(steps.length);
    await expect(rows.locator('.at-step__sum .at-who')).toHaveText(
      steps.map((s) => (s.actor === 'model' ? '模型' : '程式')),
    );
    await expect(rows.nth(1)).toHaveAttribute('data-node', 'model');
    // 退回之後沒有任何一步呼叫模型
    for (const s of steps.slice(2)) expect(s.usage, s.id).toBeUndefined();

    // 合計是全部步驟加起來的：前面那一次模型呼叫的花費沒有漏掉
    const sum = sumSteps(steps);
    expect(sum.costUsd).toBeCloseTo(before[1]!.costUsd!, 9);
    expect(sum.costUsd).toBeGreaterThan(0);
    await sameAsRecord(trace, steps, sum);
    await expect(trace.locator('[data-at-total="calls"]')).toHaveText('模型呼叫 1 次');
    const check = trace.locator('[data-at-check]');
    if (savedTotals(saved).costUsd === 0) {
      // 接手的那一段從零算起，回傳的合計漏了前面的步驟：用一句話照實說
      await expect(check).toHaveAttribute('data-at-check', 'tail');
      await expect(check).toContainText('這裡的合計是全部步驟加起來的');
    } else await expect(check).toHaveAttribute('data-at-check', 'match');
    await expect(trace.locator('.at-split__seg')).toHaveCount(1);
    // 花費列：同一個數字，並寫出為什麼現在沒有接模型
    const ledger = page.locator(SEL.ledger);
    await expect(ledger.locator('[data-al="conversation"]')).toHaveText(
      `這段對話 ${usd(sum.costUsd)}，${secsNumber(sum.ms)} 秒`,
    );
    await expect(ledger.locator('[data-al="fallback"]')).toBeVisible();
    await expect(ledger.locator('[data-al="fallback"]')).toContainText('沒有接模型');
  });

  test('/en/：先前接模型的步驟帶著繁中原文，全部展開沒有沒標 lang 的中文；退回的原因是英文', async ({
    page,
  }) => {
    await serveLines(page, [asLines(head())]);
    const trace = await converse(page, `/en${WITH_API}`, 'How much is shipping?');
    await trace.locator('.at__toggle').click();
    const saved = await downloaded(page);
    await sameAsRecord(trace, savedSteps(saved), sumSteps(savedSteps(saved)), 's');
    await expandAll(page);
    expect(await untagged(page)).toEqual([]);
    await expect(page.locator(SEL.ledger).locator('[data-al="fallback"]')).toHaveText(
      (await stringsOf('en')).ledger.fallback.error,
    );
  });
});

test.describe('回覆確認時後端不接續沒有簽章的紀錄（unsigned）', () => {
  // 第一句後端出錯，瀏覽器裡的固定規則跑到等確認；按確認時後端只回 unsigned，剩下的也由固定規則做完
  const BATCHES = [
    asLines([{ type: 'fallback', reason: 'error' }]),
    asLines([{ type: 'fallback', reason: 'unsigned' }]),
  ];

  for (const [locale, prefix, unit] of [
    ['zh-hant', '', '秒'],
    ['en', '/en', 's'],
  ] as const) {
    test(`${locale}：花費列照字串原稿說明原因；等確認之前的步驟留著，數字等於下載的 JSON`, async ({
      page,
    }) => {
      await serveLines(page, BATCHES);
      const trace = await converse(page, `${prefix}${WITH_API}`, ASK['return-shoes'], true);
      await trace.locator('.at__toggle').click();
      const saved = await downloaded(page);
      const reasons = saved.flatMap((e) => (e.type === 'fallback' ? [e.reason] : []));
      expect(reasons).toEqual(['error', 'unsigned']);
      // 一輪只有一個 turn-start；按確認之後的步驟接在等確認的後面
      expect(saved.filter((e) => e.type === 'turn-start')).toHaveLength(1);
      const steps = savedSteps(saved);
      const confirmAt = steps.findIndex((s) => s.kind === 'confirm');
      expect(confirmAt).toBeGreaterThan(0);
      expect(steps.length).toBeGreaterThan(confirmAt + 1);
      expect(steps.map((s) => s.id)).toEqual(steps.map((_, i) => `1-${i + 1}`));
      // 整輪沒有任何一步呼叫模型
      expect(sumSteps(steps)).toMatchObject({ modelCalls: 0, costUsd: 0 });
      await sameAsRecord(trace, steps, savedTotals(saved), unit);

      const why = page.locator(SEL.ledger).locator('[data-al="fallback"]');
      await expect(why).toBeVisible();
      await expect(why).toHaveText((await stringsOf(locale)).ledger.fallback.unsigned);
      await expandAll(page);
      if (locale === 'en') expect(await untagged(page)).toEqual([]);
      expect(await axeViolations(page)).toEqual([]);
    });
  }
});
