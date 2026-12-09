import { expect, test, type Page } from '@playwright/test';

// 減少動態：透視窗不播動畫，直接到底，測試才穩定
test.use({ reducedMotion: 'reduce' });

const ready = (page: Page) => expect(page.locator('html.js')).toHaveCount(1);
const tabToPeek = async (page: Page) => {
  await ready(page);
  const tab = page.getByRole('tab', { name: '透視窗' });
  if (await tab.isVisible()) await tab.click();
};
const tabToLevel = async (page: Page) => {
  await ready(page);
  const tab = page.getByRole('tab', { name: '關卡' });
  if (await tab.isVisible()) await tab.click();
};

test('走完第 2 站：三關、先猜再看、拿站卡，回地圖進度更新', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-count]')).toHaveText('0');
  await page.getByRole('link', { name: '進入第 2 站：找資料' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('她照哪一份答的？');

  // 第 1 關：先點錯，看到提示；再點中舊文案
  await tabToPeek(page);
  await page.locator('[data-line="use"]').click();
  await tabToLevel(page);
  await expect(page.getByText('不是這行喔。')).toBeVisible();
  await tabToPeek(page);
  await page.locator('[data-line="old"]').click();
  await expect(page.getByText('解鎖新詞')).toBeVisible();
  await page.getByRole('button', { name: '下一關' }).click();

  // 第 2 關：選 FAQ，先猜，猜錯會說差在哪
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('兩份文件打架，聽誰的？');
  await page.getByRole('button', { name: '聽 FAQ 的' }).click();
  await tabToPeek(page);
  await expect(page.getByText('你猜她這次會怎麼答？')).toBeVisible();
  await expect(page.locator('[data-tries] [data-kind="pending"]')).toHaveCount(3);
  await page.getByRole('button', { name: '✓ 可以退' }).click();
  await expect(page.getByText('跟你猜的不一樣。')).toBeVisible();
  await expect(page.locator('[data-tries] [data-kind="unsure"]')).toHaveCount(3);
  await tabToLevel(page);
  await page.getByRole('button', { name: '下一關' }).click();

  // 第 3 關：改文件，猜對
  await page.getByRole('button', { name: '劃掉舊文案，改成跟 FAQ 一致' }).click();
  await tabToPeek(page);
  await page.getByRole('button', { name: '✓ 可以退' }).click();
  await expect(page.getByText('跟你猜的一樣。')).toBeVisible();
  await expect(page.locator('[data-pieces]')).toHaveText('碎片 3 / 3');
  await tabToLevel(page);
  await page.getByRole('link', { name: '補上這塊拼圖，拿站卡' }).click();

  // 站卡
  await expect(page.getByRole('heading', { level: 1 })).toContainText('找資料');
  await page.getByRole('link', { name: '前往第 3 站：工具' }).click();

  // 回到地圖：第 2 站走過，詞庫有 RAG，第 3 站預覽出現回顧題
  await expect(page.locator('[data-count]')).toHaveText('1');
  await expect(page.locator('[data-stop="2"]')).toHaveAttribute('data-status', 'done');
  await expect(page.locator('[data-term="02-1"]')).toBeVisible();
  await expect(page.locator('#preview-03 .recall')).toBeVisible();
  await expect(page.locator('#preview-03')).toContainText('這站還在製作中');

  // 清除進度，可以復原
  await page.getByRole('button', { name: '清除進度' }).click();
  await expect(page.locator('[data-count]')).toHaveText('0');
  await page.getByRole('button', { name: '復原' }).click();
  await expect(page.locator('[data-count]')).toHaveText('1');
});

test('還沒過的關卡鎖著', async ({ page }) => {
  await page.goto('/stations/02/');
  const third = page.locator('.level-btn[data-level="2"]');
  await expect(third).toHaveAttribute('aria-disabled', 'true');
  await ready(page);
  await third.click({ force: true });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('她照哪一份答的？');
});

test('只用鍵盤也能過第 1 關', async ({ page, isMobile }) => {
  test.skip(isMobile, '鍵盤流程在桌面版測');
  await page.goto('/stations/02/');
  await page.locator('[data-line="old"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.result__lesson')).toBeFocused();
});
