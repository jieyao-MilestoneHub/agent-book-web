/**
 * 智能客服的三個入口（UIUX 線）：右下角的泡泡角、頁面上的「問小晴」連結、選一段字之後出現的按鈕。
 * 桌機和手機兩種畫面各跑一次，都不會呼叫任何模型。共用的動作在 assistant-window-helpers.ts。
 * 跟 src/scripts/assistant-launcher.ts、assistant-boot.ts 配對。
 */
import { expect, test } from '@playwright/test';
import { SEL } from '../../src/lib/assistant/contract';
import {
  TEST_TIMEOUT_MS,
  ABSENT_WAIT_MS,
  isOpen,
  openByLauncher,
  overflowX,
  panel,
  select,
  visit,
} from './assistant-window-helpers';

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });

test.describe('三個入口', () => {
  test('泡泡角：打開視窗，焦點進輸入框；Esc 關閉，焦點回到泡泡角', async ({ page }) => {
    await visit(page, '/');
    const launcher = page.locator(SEL.launcher);
    await expect(launcher).toBeVisible();
    const box = (await launcher.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await launcher.click();
    await isOpen(page);
    await expect(page.locator(SEL.input)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveAttribute('data-open', 'false');
    await expect(panel(page)).toBeHidden();
    await expect(launcher).toBeFocused();
  });

  test('關閉鈕也關得掉', async ({ page }) => {
    await visit(page, '/');
    await openByLauncher(page);
    await page.locator(SEL.close).click();
    await expect(panel(page)).toBeHidden();
    await expect(page.locator(SEL.launcher)).toBeFocused();
  });

  test('/ 鍵：打開視窗；Esc 之後焦點回到原本的元素；在輸入框裡打 / 不被攔', async ({ page }) => {
    await visit(page, '/');
    const link = page.locator('main a[href]').first();
    await link.focus();
    await page.keyboard.press('/');
    await isOpen(page);
    const input = page.locator(SEL.input);
    await expect(input).toBeFocused();
    await page.keyboard.type('a/b');
    await expect(input).toHaveValue('a/b');
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(link).toBeFocused();
  });

  test('選一句話：按鈕出現在選取範圍下方；點了帶進輸入框，不自動送出', async ({ page }) => {
    await visit(page, '/');
    const ask = page.locator(SEL.askSelection);
    await expect(ask).toBeHidden();
    const picked = await select(page, '#hero-title');
    expect(picked.text.trim().length).toBeGreaterThanOrEqual(2);
    await expect(ask).toBeVisible();
    const box = (await ask.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(picked.bottom);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    await ask.click();
    await isOpen(page);
    await expect(page.locator(SEL.input)).toHaveValue(picked.text.replace(/\s+/g, ' ').trim());
    await expect(page.locator(SEL.input)).toBeFocused();
    // 沒有自動送出：沒有讀者的泡泡，也沒有回答
    await page.waitForTimeout(ABSENT_WAIT_MS);
    await expect(page.locator(SEL.ask)).toHaveCount(0);
    await expect(page.locator(SEL.answer)).toHaveCount(0);
    await expect(ask).toBeHidden();
  });

  test('選一句話：只選 1 個字、超過 200 字、在輸入框或客服視窗裡選，都不出現', async ({ page }) => {
    await visit(page, '/');
    const ask = page.locator(SEL.askSelection);
    const quiet = async () => {
      await page.waitForTimeout(ABSENT_WAIT_MS);
      await expect(ask).toBeHidden();
    };
    await select(page, '#hero-title', 0, 1);
    await quiet();
    // 超過 200 字：整個 main
    await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('main')!));
    await quiet();
    // 選取清掉，按鈕跟著消失
    await select(page, '#hero-title');
    await expect(ask).toBeVisible();
    await page.evaluate(() => getSelection()!.removeAllRanges());
    await expect(ask).toBeHidden();
    // 客服視窗裡的字
    await openByLauncher(page);
    await select(page, `${SEL.panel} .bubble`);
    await quiet();
    // 輸入框裡的字
    await page.locator(SEL.input).fill('這一句是我自己打的字');
    await page.locator(SEL.input).selectText();
    await quiet();
  });

  test('桌機：用滑鼠拖曳選字也會出現', async ({ page, isMobile }) => {
    test.skip(isMobile, '手機沒有滑鼠拖曳；手機的選字由上面 Selection API 的測試涵蓋');
    await visit(page, '/');
    const box = (await page.locator('#hero-title').boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 160, box.y + 20, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator(SEL.askSelection)).toBeVisible();
    await page.locator(SEL.askSelection).click();
    await isOpen(page);
    expect((await page.locator(SEL.input).inputValue()).length).toBeGreaterThanOrEqual(2);
  });
});
