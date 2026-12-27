/**
 * 智能客服視窗的版面和無障礙（UIUX 線）：axe、各種寬度下視窗和泡泡角的位置、手機的底部抽屜、英文頁不漏中文。
 * 桌機和手機兩種畫面各跑一次，都不會呼叫任何模型。共用的動作在 assistant-window-helpers.ts。
 */
import { expect, test } from '@playwright/test';
import { SEL } from '../../src/lib/assistant/contract';
import {
  TEST_TIMEOUT_MS,
  axe,
  isOpen,
  openByLauncher,
  overflowX,
  overlap,
  panel,
  select,
  send,
  visit,
} from './assistant-window-helpers';

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });

test.describe('版面與無障礙', () => {
  for (const path of ['/', '/stations/02/', '/en/']) {
    test(`無障礙：視窗打開時 ${path}`, async ({ page }) => {
      await visit(page, `${path}?af=return-shoes`);
      await openByLauncher(page);
      expect(await axe(page), '開場').toEqual([]);
      await send(page, '我要退 QY2611110146 的鞋子。');
      expect(await axe(page), '確認中').toEqual([]);
      await page.locator(SEL.confirmYes).click();
      await expect(page.locator(SEL.answer)).toContainText('R1117001');
      expect(await axe(page), '回答完成').toEqual([]);
    });
  }

  for (const [width, height] of [
    [1280, 900],
    [1440, 900],
    [1920, 1080],
    [500, 900],
    [360, 740],
  ] as const) {
    for (const path of ['/?af=over-budget', '/en/stations/02/?af=return-shoes'])
      test(`版面：${width}px ${path} 視窗打開時沒有橫向捲動，視窗沒有被切掉`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await visit(page, path);
        await openByLauncher(page);
        await send(page, '運費多少？');
        expect(await overflowX(page), path).toBeLessThanOrEqual(0);
        const box = (await panel(page).boundingBox())!;
        expect(box.x, path).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, path).toBeLessThanOrEqual(width);
        expect(box.y, path).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, path).toBeLessThanOrEqual(height);
        // 視窗裡面每一塊都沒有超出視窗的左右
        const spill = await page.evaluate((sel) => {
          const host = document.querySelector(sel)!;
          const edge = host.getBoundingClientRect();
          return [...host.querySelectorAll('*')]
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && (r.left < edge.left - 1 || r.right > edge.right + 1);
            })
            .map((el) => el.className || el.tagName);
        }, SEL.panel);
        expect(spill, path).toEqual([]);
        // 關閉鈕和輸入框都在畫面裡
        for (const sel of [SEL.close, SEL.input, SEL.send]) await expect(page.locator(sel)).toBeInViewport();
      });
  }

  test('泡泡角：在畫面裡，不跟站頁的引導列重疊（頁首、揭曉時、捲到頁尾）', async ({ page }) => {
    await visit(page, '/stations/02/');
    const launcher = page.locator(SEL.launcher);
    const guide = page.locator('[data-guide]');
    const check = async (when: string) => {
      const a = (await launcher.boundingBox())!;
      const b = await guide.boundingBox();
      const { width, height } = page.viewportSize()!;
      expect(overlap(a, b), when).toBe(false);
      expect(a.x + a.width, when).toBeLessThanOrEqual(width);
      expect(a.y, when).toBeGreaterThanOrEqual(0);
      expect(a.y + a.height, when).toBeLessThanOrEqual(height);
    };
    await check('頁首');
    // 引導列的按鈕點得到，沒有被泡泡角擋住
    for (let i = 0; i < 3; i++) {
      await page.locator('[data-guide] [data-primary]').click();
      await check(`第 ${i + 1} 拍`);
    }
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    // 泡泡角的位置在捲動事件裡更新：等兩個畫格
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    await check('頁尾');
  });

  test('泡泡角：揭曉和過關時，不蓋住結果的字', async ({ page }) => {
    // 第 1 站的第一關每一拍都有主按鈕，可以一路按到過關
    await visit(page, '/stations/01/');
    const seen = new Set<string>();
    // 一路按引導列的主按鈕走完第一關；每到揭曉或過關，量泡泡角有沒有壓到結果區的字
    for (let i = 0; i < 14; i++) {
      const { beat, hits } = await page.evaluate((sel) => {
        const a = document.querySelector(sel)!.getBoundingClientRect();
        const hits: string[] = [];
        for (const region of document.querySelectorAll('[data-region="tries"], [data-region="result"]')) {
          const walker = document.createTreeWalker(region, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (!n.textContent?.trim() || !n.parentElement?.checkVisibility()) continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const r of range.getClientRects())
              if (
                Math.min(a.right, r.right) - Math.max(a.left, r.left) > 1 &&
                Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top) > 1
              )
                hits.push(n.textContent.trim().slice(0, 12));
          }
        }
        return { beat: document.querySelector<HTMLElement>('[data-app]')!.dataset.beat!, hits };
      }, SEL.launcher);
      seen.add(beat);
      if (beat === 'reveal' || beat === 'done') expect(hits, beat).toEqual([]);
      if (beat === 'done') break;
      await page.locator('[data-guide] [data-primary]').click();
    }
    expect([...seen]).toEqual(expect.arrayContaining(['reveal', 'done']));
  });

  test('較窄的桌機：側欄浮在上面，停在引導列上方，引導列的按鈕照常可以按', async ({ page, isMobile }) => {
    test.skip(isMobile, '手機是模態的底部抽屜，打開時本來就蓋住整個頁面');
    await page.setViewportSize({ width: 1100, height: 800 });
    await visit(page, '/stations/02/');
    await openByLauncher(page);
    const a = (await panel(page).boundingBox())!;
    const b = (await page.locator('[data-guide]').boundingBox())!;
    expect(a.y + a.height).toBeLessThanOrEqual(b.y + 1);
    expect(a.width).toBeLessThanOrEqual(400);
    expect(await page.evaluate(() => getComputedStyle(document.body).paddingRight)).toBe('0px');
    const label = page.locator('[data-guide-label]');
    const before = await label.textContent();
    await page.locator('[data-guide] [data-primary]').click();
    await expect(label).not.toHaveText(before!);
    await isOpen(page);
  });

  for (const width of [1280, 1440])
    test(`夠寬的桌機 ${width}px：打開時站頁讓出位置，內容和引導列都不在側欄底下；關掉就還原`, async ({
      page,
      isMobile,
    }) => {
      test.skip(isMobile, '手機是底部抽屜');
      await page.setViewportSize({ width, height: 900 });
      await visit(page, '/stations/02/');
      await openByLauncher(page);
      const side = (await panel(page).boundingBox())!;
      expect(side.height, String(width)).toBe(900);
      // 頁面上每一塊看得見的內容，右緣都在側欄左邊
      const under = await page.evaluate(
        ([sel, left]) =>
          [...document.querySelectorAll('main *, [data-guide] *, header *')]
            .filter((el) => !el.closest(sel as string) && el.checkVisibility())
            .filter((el) => el.getBoundingClientRect().right > (left as number) + 1)
            .map((el) => el.className || el.tagName)
            .slice(0, 5),
        [SEL.root, side.x] as const,
      );
      expect(under, String(width)).toEqual([]);
      expect(await overflowX(page), String(width)).toBeLessThanOrEqual(0);
      const label = page.locator('[data-guide-label]');
      const before = await label.textContent();
      await page.locator('[data-guide] [data-primary]').click();
      await expect(label).not.toHaveText(before!);
      await page.locator(SEL.close).click();
      await expect(panel(page)).toBeHidden();
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).paddingRight)).toBe('0px');
    });

  // 首頁的地圖（site.css）照視窗寬度排版，不知道頁面讓出了 400px：在 1640px 以下讓位，
  // 英文站名會被切成兩行、簡中站名會超出站卡。所以首頁到 104rem 才讓位，在那之前側欄浮在上面。
  for (const [width, pushed] of [
    [1280, false],
    [1700, true],
  ] as const)
    test(`首頁 ${width}px：${pushed ? '讓出側欄的位置' : '地圖擠不下，側欄浮在上面'}`, async ({
      page,
      isMobile,
    }) => {
      test.skip(isMobile, '手機是底部抽屜');
      await page.setViewportSize({ width, height: 900 });
      await visit(page, '/');
      await openByLauncher(page);
      expect(await page.evaluate(() => getComputedStyle(document.body).paddingRight), String(width)).toBe(
        pushed ? '400px' : '0px',
      );
      expect(await overflowX(page), String(width)).toBeLessThanOrEqual(0);
    });

  for (const path of ['/?af=shipping', '/en/?af=shipping', '/zh-hans/?af=shipping'])
    test(`標題列 ${path}：一行，角色名稱不折行；模式出現後也不擠到關閉鈕`, async ({ page }) => {
      await visit(page, path);
      await openByLauncher(page);
      const lines = () =>
        page.locator(SEL.role).evaluate((el) => {
          // 只量文字：圖示的底邊跟文字不在同一個高度，算進去會多出一行
          const range = document.createRange();
          range.selectNodeContents(el.lastChild!);
          return new Set(
            [...range.getClientRects()].filter((r) => r.width > 1).map((r) => Math.round(r.bottom)),
          ).size;
        });
      expect(await lines(), path).toBe(1);
      // 開場：標題列就是一行（44px 的關閉鈕加上下留白；手機的抽屜上緣多一個把手）
      const head = (await panel(page).locator('header').boundingBox())!;
      expect(head.height, path).toBeLessThanOrEqual(64);
      await send(page, '運費多少？');
      expect(await lines(), path).toBe(1);
      const mode = (await page.locator(SEL.mode).boundingBox())!;
      const close = (await page.locator(SEL.close).boundingBox())!;
      expect(mode.x + mode.width, path).toBeLessThanOrEqual(close.x + 1);
    });

  test('手機：視窗是底部抽屜，高度約 85%', async ({ page, isMobile }) => {
    test.skip(!isMobile, '桌機是側欄');
    await visit(page, '/');
    await openByLauncher(page);
    const box = (await panel(page).boundingBox())!;
    const { width, height } = page.viewportSize()!;
    expect(box.width).toBe(width);
    expect(Math.abs(box.y + box.height - height)).toBeLessThanOrEqual(1);
    expect(box.height / height).toBeGreaterThan(0.8);
    expect(box.height / height).toBeLessThan(0.9);
    // 抽屜的樣子：上緣圓角
    expect(
      await panel(page).evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius)),
    ).toBeGreaterThanOrEqual(12);
    // 上方變暗的那一塊也關得掉
    await page.mouse.click(width / 2, 20);
    await expect(panel(page)).toBeHidden();
  });

  test('英文頁：視窗關著和打開時，沒有 lang 屬性的元素裡不出現中文', async ({ page }) => {
    const leaks = () =>
      page.evaluate(() => {
        const out: string[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const el = n.parentElement;
          if (!el || el.closest('script, [lang]:not(html)') || !el.checkVisibility()) continue;
          // 範例串流的內容是繁中寫的，事件裡沒有標語言；過程區塊原樣帶出的那幾段不算在視窗的字串裡。
          // 真的跑對話時英文頁有沒有標好語言，由 assistant.spec.ts 的英文頁測試檢查。
          if (el.closest('[data-assistant-trace] [data-at-raw]')) continue;
          if (/[㐀-鿿]/.test(n.textContent ?? '')) out.push(n.textContent!.trim());
        }
        return out;
      });
    await visit(page, '/en/?af=return-shoes');
    await expect(page.locator(SEL.launcher)).toBeVisible();
    await expect(page.locator(SEL.launcher)).toHaveAccessibleName('Ask Xiao Qing');
    expect(await leaks(), '關著').toEqual([]);
    await select(page, '#hero-title');
    await expect(page.locator(SEL.askSelection)).toHaveText('Ask Xiao Qing about this');
    expect(await leaks(), '選字').toEqual([]);
    await page.locator(SEL.askSelection).click();
    await isOpen(page);
    expect(await leaks(), '開場').toEqual([]);
    // 確認框裡工具的參數是中文原文，要標出語言
    await page.locator(SEL.input).fill('I want to return the shoes.');
    await page.locator(SEL.send).click();
    await expect(page.locator(SEL.confirmYes)).toHaveText('Confirm');
    expect(await leaks(), '確認中').toEqual([]);
  });
});
