/**
 * 智能客服視窗的鍵盤操作（UIUX 線）：回答下方的過程（trace 線畫的）每一層展開之後的無障礙，
 * 以及只用鍵盤走完一輪、手機抽屜裡焦點不會跑到背後的頁面。
 * 桌機和手機兩種畫面各跑一次，都不會呼叫任何模型。共用的動作在 assistant-window-helpers.ts。
 */
import { expect, test, type Page } from '@playwright/test';
import { SEL } from '../../src/lib/assistant/contract';
import {
  TEST_TIMEOUT_MS,
  axe,
  isOpen,
  openByLauncher,
  overflowX,
  panel,
  send,
  settled,
  TURN_TIMEOUT_MS,
  turnDone,
  visit,
} from './assistant-window-helpers';

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });

test.describe('展開的過程與鍵盤', () => {
  /** 過程的第一層：點開「走過的路」，再點第一個參考來源。 */
  const openPath = async (page: Page) => {
    const trace = page.locator(SEL.trace).last();
    await trace.locator('summary').first().click();
    const chip = trace.locator('button[aria-expanded="false"]:visible').first();
    if (await chip.count()) await chip.click();
    await settled(page);
    return trace;
  };

  for (const path of ['/', '/stations/02/', '/en/']) {
    test(`無障礙：過程每一層都展開 ${path}`, async ({ page, isMobile }) => {
      await visit(page, `${path}?af=return-shoes`);
      await openByLauncher(page);
      await send(page, '我要退 QY2611110146 的鞋子。');
      await page.locator(SEL.confirmYes).click();
      await expect(page.locator(SEL.answer)).toContainText('R1117001');
      await settled(page);
      const trace = await openPath(page);
      const steps = trace.locator('details.at-step');
      const count = await steps.count();
      expect(count).toBeGreaterThan(0);
      const openSections = (scope: string) =>
        page.evaluate((sel) => {
          for (const d of document.querySelectorAll<HTMLDetailsElement>(sel)) d.open = true;
        }, scope);
      if (isMobile) {
        // 手機上一步的細節整片滑出、同時只開一步：頭尾各開一步來檢查
        expect(await axe(page), '走過的路').toEqual([]);
        for (const i of [...new Set([0, count - 1])]) {
          await steps.nth(i).locator('summary').first().click();
          await openSections(`${SEL.trace} details.at-step[open] details`);
          await settled(page);
          expect(await axe(page), `第 ${i + 1} 步`).toEqual([]);
          await steps.nth(i).locator('[data-at-back]').click();
        }
      } else {
        await openSections(`${SEL.trace} details`);
        await settled(page);
        expect(await trace.locator('details:not([open])').count()).toBe(0);
        expect(await axe(page), '全部展開').toEqual([]);
        expect(await overflowX(page)).toBeLessThanOrEqual(0);
      }
    });
  }

  /** 現在的焦點在哪個元素上、有沒有看得見的焦點框。 */
  const focus = (page: Page) =>
    page.evaluate((root) => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return { where: 'body', inPanel: false, ring: true };
      const s = getComputedStyle(el);
      const names = [...el.attributes].filter((a) => a.name.startsWith('data-')).map((a) => a.name);
      return {
        where: `${el.tagName.toLowerCase()}.${el.className} ${names.join(' ')}`.trim(),
        inPanel: !!el.closest(root),
        ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2,
      };
    }, SEL.panel);

  /** 一直按同一個鍵，直到焦點落在要找的元素上；途中每一站都要有焦點框。回傳經過的元素。 */
  const tabTo = async (page: Page, key: 'Tab' | 'Shift+Tab', target: string, max: number) => {
    const seen: string[] = [];
    for (let i = 0; i < max; i++) {
      await page.keyboard.press(key);
      const at = await focus(page);
      seen.push(at.where);
      expect(at.ring, `焦點框：${at.where}`).toBe(true);
      if (await page.evaluate((sel) => !!document.activeElement?.matches(sel), target)) return seen;
    }
    throw new Error(`按了 ${max} 次 ${key} 還沒走到 ${target}：${seen.slice(-8).join(' → ')}`);
  };

  test('只用鍵盤走完一輪：打開、問、展開過程、確認、關閉，焦點回到泡泡角', async ({ page }) => {
    await visit(page, '/practice/?af=return-shoes');
    // 打開：Tab 到泡泡角，按 Enter
    await tabTo(page, 'Tab', SEL.launcher, 150);
    await page.keyboard.press('Enter');
    await isOpen(page);
    await expect(page.locator(SEL.input)).toBeFocused();
    // 問：打字，按 Enter
    await page.keyboard.type('我要退 QY2611110146 的鞋子。');
    await page.keyboard.press('Enter');
    await expect(page.locator(SEL.confirmYes)).toBeVisible({ timeout: TURN_TIMEOUT_MS });
    await expect(page.locator(SEL.answer)).toHaveAttribute('aria-busy', 'false');
    // 展開過程：往回 Tab 到過程的開關，按 Enter
    await tabTo(page, 'Shift+Tab', `${SEL.trace} summary`, 40);
    await page.keyboard.press('Enter');
    await expect(page.locator(`${SEL.trace} details[open]`).first()).toBeVisible();
    // 確認：再往回 Tab 到「確認」，按 Enter；焦點回到輸入框，同一則回答接下去
    await tabTo(page, 'Shift+Tab', SEL.confirmYes, 40);
    await page.keyboard.press('Enter');
    await expect(page.locator(SEL.answer)).toContainText('R1117001', { timeout: TURN_TIMEOUT_MS });
    await expect(page.locator(SEL.input)).toBeFocused();
    await expect(page.locator(SEL.answer)).toHaveCount(1);
    // 關閉：Esc，焦點回到泡泡角
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(page.locator(SEL.launcher)).toBeFocused();
    expect((await focus(page)).ring).toBe(true);
    // 再打開一次，這次走到關閉鈕按 Enter：一樣關得掉，焦點一樣回到泡泡角
    await page.keyboard.press('Enter');
    await isOpen(page);
    await expect(page.locator(SEL.input)).toBeFocused();
    await tabTo(page, 'Shift+Tab', SEL.close, 60);
    await page.keyboard.press('Enter');
    await expect(panel(page)).toBeHidden();
    await expect(page.locator(SEL.launcher)).toBeFocused();
  });

  test('手機抽屜：用鍵盤問、按確認，焦點一直在抽屜裡，最後回到輸入框', async ({ page, isMobile }) => {
    test.skip(!isMobile, '桌機的側欄不是模態，頁面照常可以操作');
    await visit(page, '/stations/02/?af=return-shoes');
    await openByLauncher(page);
    await expect(page.locator(SEL.input)).toBeFocused();
    await page.keyboard.type('我要退 QY2611110146 的鞋子。');
    await page.keyboard.press('Enter');
    await expect(page.locator(SEL.confirmYes)).toBeVisible({ timeout: TURN_TIMEOUT_MS });
    await turnDone(page);
    // 往回 Tab 走得到「確認」：中途可能經過瀏覽器自己的介面，但不會落在背後的頁面上
    await tabTo(page, 'Shift+Tab', SEL.confirmYes, 40);
    expect(await page.evaluate(() => document.querySelector('main')!.matches(':has(:focus)'))).toBe(false);
    await page.keyboard.press('Enter');
    await expect(page.locator(SEL.answer)).toContainText('R1117001', { timeout: TURN_TIMEOUT_MS });
    await expect(page.locator(SEL.input)).toBeFocused();
    expect(await page.evaluate(() => document.querySelector('main')!.matches(':has(:focus)'))).toBe(false);
  });

  test('手機抽屜：Tab 和 Shift+Tab 繞幾圈，焦點都不會跑到背後的頁面', async ({ page, isMobile }) => {
    test.skip(!isMobile, '桌機的側欄不是模態，頁面照常可以操作');
    await visit(page, '/stations/02/?af=shipping');
    await openByLauncher(page);
    await send(page, '運費多少？');
    const walk = async (key: 'Tab' | 'Shift+Tab', times: number, when: string) => {
      const stops = new Set<string>();
      for (let i = 0; i < times; i++) {
        await page.keyboard.press(key);
        const at = await focus(page);
        stops.add(at.where);
        expect(at.inPanel || at.where === 'body', `${when} ${key} 第 ${i + 1} 次：${at.where}`).toBe(true);
      }
      return stops;
    };
    // 繞得夠久：視窗裡每個可以停的地方都走過不只一次
    expect((await walk('Tab', 40, '收著')).size).toBeGreaterThan(3);
    await walk('Shift+Tab', 40, '收著');
    // 背後的頁面點不到、也 Tab 不到
    expect(await page.evaluate(() => document.querySelector('main')!.matches(':has(:focus)'))).toBe(false);
    // 過程展開、其中一步整片滑出時也一樣；Esc 只收那一步，不關整個視窗
    const trace = await openPath(page);
    await trace.locator('details.at-step summary').first().click();
    await expect(trace.locator('details.at-step[open] [data-at-back]')).toBeFocused();
    await walk('Tab', 25, '一步滑出');
    await walk('Shift+Tab', 25, '一步滑出');
    await trace.locator('details.at-step[open] [data-at-back]').focus();
    await page.keyboard.press('Escape');
    await expect(trace.locator('details.at-step[open]')).toHaveCount(0);
    await isOpen(page);
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(page.locator(SEL.launcher)).toBeFocused();
  });
});
