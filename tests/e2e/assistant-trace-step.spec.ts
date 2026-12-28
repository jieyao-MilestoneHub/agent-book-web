/**
 * 透視窗（trace 線）第 2 層：一步的全部細節。
 * 用 e2e 建置才有的範例串流（網址帶 ?af=<名稱>），不會呼叫任何模型。
 * 在真的視窗裡跑：桌機是 400px 的側欄，手機是底部抽屜（展開一步時細節整片滑出）。共用的動作在 assistant-trace-helpers.ts。
 */
import { expect, test } from '@playwright/test';
import { SEL } from '../../src/lib/assistant/contract';
import {
  TEST_TIMEOUT_MS,
  isSheet,
  openStep,
  overflow,
  rowOf,
  run,
  sectionText,
  stepsOf,
  watchCsp,
} from './assistant-trace-helpers';

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });
watchCsp();

test.describe('第 2 層：這一步的全部細節', () => {
  test('模型的步驟：兩欄的重點數字、一行算式、收起的原文段落', async ({ page }) => {
    const trace = await run(page, 'shipping');
    await trace.locator('.at__toggle').click();
    await expect(rowOf(trace, '1-4').locator('.at-step__body')).toBeHidden();
    const row = await openStep(trace, '1-4');

    await expect(row.locator('.at-sec .at-sec__t')).toHaveText([
      '系統提示',
      '放進 context 的文件',
      '對話紀錄',
      '工具定義',
      '原始輸出',
    ]);
    // 送進模型的四段預設收起，標題列帶 token 數；這一步的結果預設打開
    for (const key of ['system', 'passages', 'history', 'tools']) {
      const sec = row.locator(`details[data-at-section="${key}"]`);
      await expect(sec, key).not.toHaveAttribute('open', /.*/);
      await expect(sec.locator('.at-paper'), key).toBeHidden();
    }
    await expect(row.locator('[data-at-section="system"] .at-sec__tok')).toHaveText('約 74 token');
    await expect(row.locator('[data-at-section="tools"] .at-sec__tok')).toHaveText('約 944 token');
    await expect(row.locator('[data-at-section="output"] .at-sec__tok')).toHaveCount(0);
    await expect(row.locator('[data-at-section="output"] .at-paper')).toBeVisible();
    // 點標題展開：原文一字不差，放在透視窗那張紙上，沒有框
    await row.locator('[data-at-section="system"] > summary').click();
    const system = row.locator('[data-at-section="system"] .at-paper');
    await expect(system).toBeVisible();
    for (const key of ['system', 'passages', 'history', 'tools', 'output'])
      expect(await row.locator(`[data-at-section="${key}"] .at-paper`).textContent(), key).toBe(
        sectionText('shipping', '1-4', key),
      );
    const look = await system.evaluate((el) => {
      const probe = document.createElement('span');
      probe.style.setProperty('background-color', 'var(--color-paper-2)');
      el.append(probe);
      const want = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const cs = getComputedStyle(el);
      return { same: cs.backgroundColor === want, border: cs.borderTopWidth, overflow: cs.overflowY };
    });
    expect(look).toEqual({ same: true, border: '0px', overflow: 'auto' });

    const facts = row.locator('.at-kv');
    await expect(facts.locator('dt')).toHaveText([
      '誰做的',
      '狀態',
      '模型版本',
      '延遲',
      '其中的推理 token',
      '花費',
      '書裡的程式',
      '決定',
      '要呼叫的工具',
    ]);
    await expect(facts.locator('dd')).toContainText([
      '模型',
      '完成',
      'gpt-5.5-2026-04-23',
      '2.7 秒（2,740 毫秒）',
      '32',
      '輸入 1,220 + 輸出 96 token，花費 US$0.0019',
      'ch_06/code/xiaoqing.py',
      '直接回答',
      '沒有',
    ]);
    await expect(facts).toContainText('事件沒有帶單價');
    // 兩欄：短的值並排，算式佔整列而且只有一行
    const cells = await facts.locator('> div').evaluateAll((list) =>
      list.map((el) => {
        const box = el.getBoundingClientRect();
        return { x: box.x, y: box.y, wide: el.hasAttribute('data-wide') };
      }),
    );
    expect(cells[0]!.y).toBeCloseTo(cells[1]!.y, 0);
    expect(cells[1]!.x).toBeGreaterThan(cells[0]!.x + 100);
    expect(cells.filter((c) => !c.wide).every((c) => c.x === cells[0]!.x || c.x === cells[1]!.x)).toBe(true);
    const formula = facts.locator('dd .at-n', { hasText: '花費 US$0.0019' });
    expect((await formula.boundingBox())!.height).toBeLessThan(26);
    // 等寬字只給模型版本、檔案路徑這類識別名稱
    const link = facts.locator('a');
    await expect(link).toHaveClass(/mono/);
    await expect(link).toHaveText('ch_06/code/xiaoqing.py');
    await expect(link).toHaveAttribute(
      'href',
      'https://github.com/jieyao-MilestoneHub/agent-book/blob/main/ch_06/code/xiaoqing.py',
    );
    await expect(link).toHaveAttribute('rel', 'noopener');
  });

  test('手機：展開一步，細節整片滑出；「回到過程」和 Esc 收起，視窗不關', async ({ page }) => {
    test.skip(!isSheet(page), '桌機的側欄就地展開');
    const trace = await run(page, 'shipping');
    await trace.locator('.at__toggle').click();
    const row = await openStep(trace, '1-4');
    const body = row.locator('.at-step__body');
    const back = row.locator('[data-at-back]');
    // 蓋住整個視窗
    const sheet = (await body.boundingBox())!;
    const panel = (await page.locator(SEL.panel).boundingBox())!;
    expect(Math.abs(sheet.x - panel.x)).toBeLessThan(1);
    expect(Math.abs(sheet.width - panel.width)).toBeLessThan(1);
    expect(sheet.y - panel.y).toBeLessThan(4);
    expect(Math.abs(sheet.y + sheet.height - (panel.y + panel.height))).toBeLessThan(1);
    await expect(back).toHaveText('回到過程');
    await expect(back).toBeFocused();
    await expect(row.locator('.at-sheet__title')).toHaveText('模型寫回答');
    // 用鍵盤：Esc 只收這一層
    await page.keyboard.press('Escape');
    await expect(body).toBeHidden();
    await expect(page.locator(SEL.panel)).toHaveAttribute('data-open', 'true');
    await expect(row.locator('> details > summary')).toBeFocused();
    // 再開另一步，用按鈕回來
    const other = await openStep(trace, '1-3');
    await expect(body).toBeHidden();
    await other.locator('[data-at-back]').click();
    await expect(other.locator('.at-step__body')).toBeHidden();
    await expect(other.locator('> details > summary')).toBeFocused();
    await expect(trace.locator('.at__steps')).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test('桌機：側欄裡就地展開，沒有「回到過程」', async ({ page }) => {
    test.skip(isSheet(page), '手機是整片滑出');
    const trace = await run(page, 'shipping');
    await trace.locator('.at__toggle').click();
    const a = await openStep(trace, '1-3');
    const b = await openStep(trace, '1-4');
    await expect(a.locator('.at-step__body')).toBeVisible();
    await expect(b.locator('[data-at-back]')).toBeHidden();
    // 細節跟每一列的內容對齊，留在側欄裡
    const panel = (await page.locator(SEL.panel).boundingBox())!;
    const body = (await b.locator('.at-step__body').boundingBox())!;
    const title = (await b.locator('.at-step__head').boundingBox())!;
    expect(Math.abs(body.x - title.x)).toBeLessThan(1);
    expect(body.x + body.width).toBeLessThanOrEqual(panel.x + panel.width);
  });

  test('找資料的步驟：問句切出的詞、放進 context 的原文、全部片段的排名', async ({ page }) => {
    const trace = await run(page, 'shipping');
    await trace.locator('.at__toggle').click();
    const row = await openStep(trace, '1-3');
    await expect(row.locator('.at-toks li')).toHaveText(['運費', '費多', '多少']);
    await expect(row.locator('.at-rank caption')).toHaveText('全部 3 段的排名');
    const lines = row.locator('.at-rank tbody tr');
    await expect(lines).toHaveCount(3);
    await expect(lines.nth(0).locator('td')).toHaveText(['1', '運費說明・運費放進 context', '4.21']);
    await expect(lines.nth(1).locator('td')).toHaveText(['2', '退貨 FAQ・退貨放進 context', '1.37']);
    await expect(lines.nth(2).locator('td')).toHaveText(['3', '退貨 FAQ・滿額贈品', '0.00']);
    await expect(row.locator('.at-rank tr[data-top]')).toHaveCount(2);
    const step = stepsOf('shipping').find((s) => s.id === '1-3');
    if (step?.kind !== 'retrieve') throw new Error('1-3 不是找資料');
    expect(await row.locator('[data-at-section="passage"] .at-paper').allTextContents()).toEqual(
      step.data.top.map((p) => p.text),
    );
    await expect(row.locator('[data-at-section="rule"] .at-paper')).toHaveText(
      sectionText('shipping', '1-3', 'rule'),
    );
  });

  test('程式的步驟：工具的參數和回傳原文', async ({ page }) => {
    const trace = await run(page, 'return-shoes');
    await trace.locator('.at__toggle').click();
    const row = await openStep(trace, '1-5');
    for (const key of ['args', 'result'])
      expect(await row.locator(`[data-at-section="${key}"] .at-paper`).textContent()).toBe(
        sectionText('return-shoes', '1-5', key),
      );
    await expect(row.locator('.at-kv a')).toHaveText('ch_06/code/shop.py');
    await expect(row.locator('.at-kv')).toContainText('run_tool');
    await expect(row.locator('.at-kv')).toContainText('程式執行，沒有呼叫模型');
    await expect(row.locator('.at-kv')).toContainText('沒有呼叫模型，花費 US$0');
  });
});
