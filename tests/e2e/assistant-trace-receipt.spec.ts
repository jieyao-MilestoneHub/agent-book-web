/**
 * 透視窗（trace 線）第 0 層：回答下方的收據列。
 * 用 e2e 建置才有的範例串流（網址帶 ?af=<名稱>），不會呼叫任何模型。
 * 在真的視窗裡跑：桌機是 400px 的側欄，手機是底部抽屜（展開一步時細節整片滑出）。共用的動作在 assistant-trace-helpers.ts。
 */
import { expect, test } from '@playwright/test';
import { SEL } from '../../src/lib/assistant/contract';
import {
  TEST_TIMEOUT_MS,
  type Seen,
  ask,
  cutParts,
  overflow,
  run,
  sectionText,
  slot,
  stepsOf,
  watchCsp,
} from './assistant-trace-helpers';

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });
watchCsp();

test.describe('第 0 層：收據列', () => {
  test('收起來時，回答下方剛好一行：參考的文件、花費、秒數', async ({ page }) => {
    const trace = await run(page, 'shipping');
    await expect(page.locator('.at')).toHaveCount(1);
    await expect(trace.locator('.at__lead')).toHaveText('參考了');
    await expect(trace.locator('[data-at-chip="doc"]').first()).toHaveText('運費說明・運費');
    await expect(trace.locator('.at__row [data-at-total="cost"]')).toHaveText('US$0.0031');
    await expect(trace.locator('.at__row [data-at-total="time"]')).toHaveText('4.2 秒');
    // 「看過程」只露一個箭頭，名稱留給螢幕閱讀器；點擊範圍 44px
    const toggle = trace.locator('.at__toggle');
    await expect(toggle).toHaveText('看過程');
    await expect(toggle).toHaveAttribute('title', '看過程');
    const hit = (await toggle.boundingBox())!;
    expect(Math.round(hit.width)).toBe(44);
    expect(Math.round(hit.height)).toBe(44);
    // 第一顆文件標籤讀得到完整名稱，沒有被截掉
    expect(await cutParts(trace)).toEqual({ doc: false, sec: false });
    await expect(trace.locator('.at__path')).not.toHaveAttribute('open', /.*/);
    await expect(trace.locator('.at__steps')).toBeHidden();

    // 一行：整個容器就是 44px 高，行裡每一樣東西都在這 44px 裡
    const box = (await slot(page).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeLessThan(46);
    for (const part of ['[data-at-chip]:visible', '.at__nums', '.at__toggle']) {
      const inner = (await trace.locator(part).first().boundingBox())!;
      expect(inner.y, part).toBeGreaterThanOrEqual(box.y - 0.5);
      expect(inner.y + inner.height, part).toBeLessThanOrEqual(box.y + box.height + 0.5);
      expect(inner.x + inner.width, part).toBeLessThanOrEqual(box.x + box.width + 0.5);
    }
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test('標籤太多時維持一行，後面的收成「+N」', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const trace = await run(page, 'return-shoes');
    const more = trace.locator('[data-at-chip="more"]');
    await expect(more).toBeVisible();
    await expect(more).toHaveText(/^\+[1-3]$/);
    expect((await slot(page).boundingBox())!.height).toBeLessThan(46);
    // 窄到 360px，第一顆標籤還是完整的
    const pill = trace.locator('.at__chips [data-at-chip="doc"] .at-chip__pill').first();
    await expect(pill).toHaveText('退貨 FAQ・退貨');
    expect(await cutParts(trace)).toEqual({ doc: false, sec: false });

    // 點「+N」列出全部四項：兩段文件、兩個工具（工具名稱是頁面的語言）
    await more.click();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await expect(trace.locator('.at__all [data-at-chip]')).toHaveText([
      '退貨 FAQ・退貨',
      '退貨 FAQ・滿額贈品',
      '查退換貨資格',
      '建立退貨單',
    ]);
    // 點工具：程式送進去的參數和拿回來的原文
    await trace.locator('.at__all [data-at-chip="tool"]').last().click();
    await expect(trace.locator('.at__ref .line__tag')).toHaveText(['參數', '回傳']);
    expect(await trace.locator('.at__ref .line__body').last().textContent()).toBe(
      sectionText('return-shoes', '1-9', 'result'),
    );
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test('點文件標籤，就地展開一字不差的原文、名次、出處', async ({ page }) => {
    const trace = await run(page, 'shipping');
    const passage = stepsOf('shipping').flatMap((s) => (s.kind === 'retrieve' ? s.data.top : []))[0]!;
    const chip = trace.locator('[data-at-chip="doc"]').first();
    await expect(chip).toHaveAttribute('aria-expanded', 'false');
    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    const ref = trace.locator('.at__ref');
    await expect(ref).toBeVisible();
    // 跟全站那張紙同一種樣子：.paper 裡一行 .line，名稱加原文
    await expect(ref.locator('ol.paper > li > .line')).toHaveCount(1);
    await expect(ref.locator('.line__tag')).toHaveText('店內文件');
    await expect(ref.locator('.line__name')).toHaveText(passage.name);
    expect(await ref.locator('.line__body').textContent()).toBe(passage.name + passage.text);
    // 名次與出處：一行小字
    const meta = ref.locator('[data-at-meta]');
    await expect(meta).toHaveText('BM25 第 1 名，分數 4.21，出自運費說明');
    expect((await meta.boundingBox())!.height).toBeLessThan(26);
    await expect(ref).toBeInViewport();
    // 展開的是標籤下面那一段，過程還是收著
    await expect(trace.locator('.at__steps')).toBeHidden();
    await chip.click();
    await expect(ref).toBeHidden();
  });

  test('什麼都沒查，用文字說沒有查', async ({ page }) => {
    const trace = await run(page, 'blocked');
    await expect(trace.locator('.at__lead')).toHaveText('這一輪沒有查資料');
    await expect(trace.locator('[data-at-chip]')).toHaveCount(0);
    await expect(trace.locator('.at__row [data-at-total="cost"]')).toHaveText('US$0.0005');
    expect((await slot(page).boundingBox())!.height).toBeLessThan(46);
  });

  test('進行中看得到現在走到哪一步和已經過了幾秒；等確認與接下去在同一個畫面；結束後定住', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await ask(page, 'return-shoes', { delay: 200, watch: true });
    const trace = page.locator('.at');
    const status = trace.locator('.at__status');
    const time = trace.locator('.at__row [data-at-total="time"]');

    await expect(trace).toHaveAttribute('data-at-state', 'running');
    await expect(time).toHaveText(/^\d+\.\d 秒$/);
    expect((await slot(page).boundingBox())!.height).toBeLessThan(46);

    // 停下來等確認：寫明在等讀者，計時不再跳
    await expect(trace).toHaveAttribute('data-at-state', 'waiting');
    await expect(status).toHaveText('程式停下來，等你按確認');
    await expect(time).toBeHidden();
    await trace.locator('.at__toggle').click();
    await expect(trace.locator('[data-at-step]')).toHaveCount(8);
    await expect(trace.locator('[data-at-step="1-8"] .at-step__mark')).toHaveText('等你確認');
    await expect(trace.locator('[data-at-step="1-8"]')).toHaveAttribute('data-node', 'pause');
    await expect(trace.locator('.at-total strong')).toHaveText('到目前為止');

    // 按下確認：同一張透視窗接著跑，過程還開著，等確認那一列換成結果
    await page.locator(SEL.confirmYes).click();
    await expect(page.locator('.at')).toHaveCount(1);
    await expect(trace.locator('.at__path')).toHaveAttribute('open', /.*/);

    await expect(trace).toHaveAttribute('data-at-state', 'done', { timeout: 20_000 });
    await expect(status).toBeHidden();
    await expect(trace.locator('[data-at-step]')).toHaveCount(12);
    await expect(trace.locator('[data-at-step="1-8"]')).toContainText('你按了確認：「建立退貨單」');
    await expect(trace.locator('[data-at-step="1-8"] .at-step__mark')).toHaveCount(0);
    await expect(trace.locator('.at__row [data-at-total="cost"]')).toHaveText('US$0.0072');
    await expect(time).toHaveText('13.0 秒');
    await page.waitForTimeout(400);
    await expect(time).toHaveText('13.0 秒');
    // 一路上收據列說過的話，照順序：沒有 step-start 的步驟用不指明哪一步的說法
    const seen = await page.evaluate(() => (window as unknown as { seen: Seen }).seen);
    expect(seen.status).toEqual([
      '小晴正在處理這一輪',
      '模型正在想下一步',
      '小晴正在處理這一輪',
      '程式正在執行工具：查退換貨資格',
      '小晴正在處理這一輪',
      '程式停下來，等你按確認',
      '小晴正在處理這一輪',
      '程式正在執行工具：建立退貨單',
      '小晴正在處理這一輪',
    ]);
    // 進行中秒數一直在走，最後定在 turn-end 回報的數字
    expect(seen.time.length).toBeGreaterThan(10);
    expect(seen.time.at(-1)).toBe('13.0 秒');
    // 整條時間線落在最後那則回答下方
    await expect(page.locator(SEL.answer).last().locator('.at')).toHaveCount(1);
  });
});
