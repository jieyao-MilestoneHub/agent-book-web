import { expect, test, type Page } from '@playwright/test';

test.use({ reducedMotion: 'reduce' });

const guide = (page: Page) => page.locator('[data-guide]');
const press = (page: Page, name: string | RegExp) =>
  guide(page)
    .getByRole('button', { name, exact: typeof name === 'string' })
    .click();
/** 一路按引導列的主按鈕，直到出現「換你動手」的任務。 */
const walkToAct = async (page: Page, stop: string) => {
  for (let i = 0; i < 8; i++) {
    if (await guide(page).getByText(stop).isVisible()) return;
    await guide(page).locator('[data-primary]').click();
  }
};

test('第一次來：首頁只給一條路，右邊說明每站怎麼走', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-first-visit]')).toBeVisible();
  await expect(page.locator('[data-returning]')).toBeHidden();
  await expect(page.locator('.site-head .btn')).toHaveCount(0);
  // 開放的站不能標成製作中
  for (const n of [2, 3, 4, 5, 6])
    await expect(page.locator(`[data-stop="${n}"]`)).toHaveAttribute('data-status', 'open');
  await expect(page.locator('[data-stop="7"]')).toHaveAttribute('data-status', 'soon');
});

test('一步一步走完第 2 站，回地圖看到進度', async ({ page }) => {
  await page.goto('/stations/02/');

  // 先讀情境：只有對話是亮的
  await expect(guide(page)).toContainText('先讀情境');
  await expect(page.locator('[data-region="chat"]')).toHaveAttribute('data-focus', 'true');
  await expect(page.locator('[data-region="paper"]')).toHaveAttribute('data-focus', 'false');

  // 第一次完整走透視窗 5 步
  await press(page, '打開透視窗');
  await expect(guide(page)).toContainText('透視窗　第 1 步，共 5 步');
  for (let n = 2; n <= 5; n++) {
    await press(page, '下一步');
    await expect(guide(page)).toContainText(`第 ${n} 步`);
  }
  await expect(page.locator('[data-region="shelf"]')).toHaveAttribute('data-focus', 'false');
  await press(page, '換你動手');

  // 第 1 關：先點錯，引導列給提示；再點中
  await expect(guide(page)).toContainText('找出兇手');
  await expect(page.locator('[data-region="paper"]')).toHaveAttribute('data-focus', 'true');
  await page.locator('[data-line="use"]').click();
  await expect(guide(page)).toContainText('不是這行喔。');
  await page.locator('[data-line="old"]').click();
  await expect(guide(page)).toContainText('過關');
  await expect(page.locator('.result')).toContainText('解鎖新詞');
  await press(page, '下一關');

  // 第 2 關：透視窗從第 3 步看起；選 FAQ，先看新的紙，再猜
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('兩份文件打架，聽誰的？');
  await press(page, '打開透視窗');
  await expect(guide(page)).toContainText('第 3 步');
  await walkToAct(page, '店長的決定');
  await press(page, '聽 FAQ 的');
  await expect(guide(page)).toContainText('這次送進模型的紙換了');
  await expect(page.locator('[data-tries] [data-kind="pending"]')).toHaveCount(3);
  await press(page, '猜她會怎麼答');
  await press(page, '✓ 可以退');
  await expect(guide(page)).toContainText('跟你猜的不一樣。');
  await expect(page.locator('[data-tries] [data-kind="unsure"]')).toHaveCount(3);
  await press(page, '繼續');
  await press(page, '下一關');

  // 第 3 關：改文件，猜對
  await press(page, '打開透視窗');
  await walkToAct(page, '動手改文件');
  await press(page, '劃掉舊文案，改成跟 FAQ 一致');
  await press(page, '猜她會怎麼答');
  await press(page, '✓ 可以退');
  await expect(guide(page)).toContainText('跟你猜的一樣。');
  await press(page, '繼續');
  await expect(guide(page)).toContainText('三片碎片都拿到了');
  await guide(page).getByRole('link', { name: '補上這塊拼圖，拿站卡' }).click();

  // 站卡 → 回地圖
  await expect(page.getByRole('heading', { level: 1 })).toContainText('找資料');
  await expect(page.locator('details[open]')).toHaveCount(0);
  // 第 3 站已經開放：站卡的「前往第 3 站」直接進站
  await page.getByRole('link', { name: '前往第 3 站：工具' }).click();
  await expect(page).toHaveURL(/\/stations\/03\/$/);
  await page.goto('/?station=3');

  await expect(page.locator('[data-returning]')).toBeVisible();
  await expect(page.locator('[data-first-visit]')).toBeHidden();
  await expect(page.locator('[data-count]')).toHaveText('1');
  await expect(page.locator('[data-stop="2"]')).toHaveAttribute('data-status', 'done');
  await expect(page.locator('[data-term="02-1"]')).toBeVisible();
  await expect(page.locator('#preview-03 .recall')).toBeVisible();

  await page.getByRole('button', { name: '清除進度' }).click();
  await expect(page.locator('[data-count]')).toHaveText('0');
  await page.getByRole('button', { name: '復原' }).click();
  await expect(page.locator('[data-count]')).toHaveText('1');
});

test('還沒過的關卡鎖著', async ({ page }) => {
  await page.goto('/stations/02/');
  await expect(page.locator('html.js')).toHaveCount(1);
  const third = page.locator('.level-btn[data-level="2"]');
  await expect(third).toHaveAttribute('aria-disabled', 'true');
  await third.click({ force: true });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('她照哪一份答的？');
});

test('只用鍵盤：按 Enter 一路往下走，焦點跟著引導列', async ({ page, isMobile }) => {
  test.skip(isMobile, '鍵盤流程在桌面版測');
  await page.goto('/stations/02/');
  await guide(page).locator('[data-primary]').focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('Enter');
  await expect(guide(page)).toContainText('找出兇手');
  await page.locator('[data-line="old"]').focus();
  await page.keyboard.press('Enter');
  await expect(guide(page).getByRole('button', { name: '下一關' })).toBeFocused();
});

test('換拍時畫面不跳：紙、問 3 次、引導列的位置和高度都不變', async ({ page }) => {
  await page.goto('/stations/02/');
  await expect(page.locator('html.js')).toHaveCount(1);
  // 紙和問 3 次：在頁面上的位置和高度；引導列固定在畫面底部，只比高度
  const layout = () =>
    page.evaluate(() => {
      const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      const doc = (sel: string) => `${Math.round(box(sel).top + scrollY)}/${Math.round(box(sel).height)}`;
      return [doc('[data-region="paper"]'), doc('[data-tries]'), Math.round(box('[data-guide]').height)].join(
        ' ',
      );
    });
  const first = await layout();
  for (let i = 0; i < 6; i++) {
    await guide(page).locator('[data-primary]').click();
    expect(await layout()).toBe(first);
  }
});

test('手機上揭曉時，畫面捲到「同一題問 10 次」', async ({ page, isMobile }) => {
  test.skip(!isMobile, '一欄的版面才會離得遠');
  await page.goto('/stations/01/');
  await expect(page.locator('html.js')).toHaveCount(1);
  // 一路按主按鈕（包括第 1 關的動手），直到要猜她怎麼答
  for (let i = 0; i < 15 && !(await guide(page).locator('[data-guess]').first().isVisible()); i++)
    await guide(page).locator('[data-primary]').click();
  await guide(page).locator('[data-guess="no"]').click();
  await expect(guide(page)).toContainText('揭曉');
  await expect(page.locator('[data-tries]')).toBeInViewport();
});

test('第 1 站：先猜開場那一題，第 1 關二選一', async ({ page }) => {
  await page.goto('/stations/01/');
  await expect(page.locator('html.js')).toHaveCount(1);
  const toGuess = async () => {
    for (let i = 0; i < 6 && !(await guide(page).locator('[data-guess]').first().isVisible()); i++)
      await guide(page).locator('[data-primary]').click();
  };

  // 開場：讀完她的回答，先猜她 10 次裡說出幾次天數
  await expect(guide(page)).toContainText('她會說出幾次退貨天數');
  await press(page, '7 次');
  await expect(guide(page)).toContainText('一次也沒有');
  await press(page, '打開透視窗');
  await walkToAct(page, '你是店長，替她選一個。');

  // 先選「讓模型先想一下」：她照樣說成店規，不過關
  await press(page, '讓模型先想一下再回答');
  await toGuess();
  await guide(page).locator('[data-guess="no"]').click();
  await expect(guide(page)).toContainText('跟你猜的一樣。');
  await press(page, '再選一次');

  // 改選接上那一句：過關
  await press(page, '在系統提示接上：不確定就說不知道');
  await toGuess();
  await guide(page).locator('[data-guess="unsure"]').click();
  await press(page, '繼續');
  await expect(guide(page)).toContainText('過關');
});
