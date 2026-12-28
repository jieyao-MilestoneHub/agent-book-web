/**
 * 智能客服視窗的幾支瀏覽器測試（assistant-entry、-window、-layout、-keyboard、-conversation、-backend）
 * 共用的時限和動作：開一頁、打開視窗、送一句話、等一輪結束、跑 axe、量位置。
 * 這裡沒有測試，檔名不是 .spec.ts，Playwright 不會把它當成測試檔。
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { SEL, SESSION_KEY } from '../../src/lib/assistant/contract';

// 下面幾個時限都是「最多等多久」，不是產品的規則：平常幾百毫秒就過。
// 十個 worker 同時跑時，一頁要搶著下載好幾 MB 的字體，實測最慢的一支跑了 78 秒。
/** 一支測試的時限。一支最多開兩頁（換頁還原的那幾支），所以不用再更長。 */
export const TEST_TIMEOUT_MS = 120_000;
/** 開一頁之後，等入口的程式跑起來。 */
export const LAUNCHER_TIMEOUT_MS = 30_000;
/** 視窗的程式第一次打開時才下載，排在字體後面：實測忙的時候超過 20 秒。 */
export const OPEN_TIMEOUT_MS = 60_000;
/** 一輪回答（範例串流或瀏覽器裡的固定規則）結束。 */
export const TURN_TIMEOUT_MS = 20_000;
/** 「等待」那支測試把範例串流放慢：每個事件隔這麼久，機器再忙，檢查時也還在這一輪裡。 */
export const SLOW_EVENT_GAP_MS = 800;
/** 放慢的那一輪大約十幾個事件，全部走完的時限。 */
export const SLOW_TURN_TIMEOUT_MS = 40_000;
/** 確認「沒有出現」之前先等一下：選字的按鈕在選取停下來之後才出現。 */
export const ABSENT_WAIT_MS = 400;
/** 輸入框一句話的字數上限，跟 assistant-panel.ts 的 MAX_MESSAGE_CHARS 一致。 */
export const MAX_MESSAGE_CHARS = 500;
/** 十二輪的存檔不該超過這麼多字元：sessionStorage 的上限大約是五百萬。 */
export const MAX_SAVED_CHARS = 1_000_000;

/**
 * 開一頁：不等字體和圖片全部下載完（load），等到入口的程式跑起來（泡泡角出現）就開始。
 * 同一個分頁裡先前留下的對話先清掉；要測換頁後還原的測試用 keep。
 */
export const visit = async (page: Page, path: string, keep = false) => {
  if (!keep && page.url().startsWith('http'))
    await page.evaluate((key) => sessionStorage.removeItem(key), SESSION_KEY);
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page.locator(SEL.launcher)).toBeVisible({ timeout: LAUNCHER_TIMEOUT_MS });
  // 預覽伺服器是 HTTP/1.1，一次只下載六個檔案：視窗的程式是點了才載入的，會排在字體後面。
  // 先等這一頁用到的字體下載完，後面打開視窗、量位置才不受下載順序影響
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
};

/** 量位置之前：字體載入完、視窗裡沒有還在跑的動畫、版面過了兩個畫格。 */
export const settled = (page: Page) =>
  page.evaluate(async (sel) => {
    await document.fonts.ready;
    const host = document.querySelector(sel);
    await Promise.all((host?.getAnimations({ subtree: true }) ?? []).map((a) => a.finished.catch(() => {})));
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, SEL.panel);

export const panel = (page: Page) => page.locator(SEL.panel);
export const isOpen = (page: Page) =>
  expect(panel(page)).toHaveAttribute('data-open', 'true', { timeout: OPEN_TIMEOUT_MS });

export const openByLauncher = async (page: Page) => {
  await page.locator(SEL.launcher).click();
  await isOpen(page);
  await settled(page);
};

/** 這一輪結束了：最後一則回答不再是進行中（回答完，或停在確認），版面也停下來。 */
export const turnDone = async (page: Page) => {
  await expect(page.locator(SEL.answer).last()).toHaveAttribute('aria-busy', 'false', {
    timeout: TURN_TIMEOUT_MS,
  });
  await settled(page);
};

/** 送出一句話，等這一輪結束。 */
export const send = async (page: Page, text: string) => {
  await page.locator(SEL.input).fill(text);
  await page.locator(SEL.send).click();
  await turnDone(page);
};

/** 對話區。契約的 SEL 沒有這一個，這支測試自己取名。 */
export const LOG = '[role="log"]';

export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
/** 跑一次 axe，回傳違規的規則和元素；沒有就是空的。 */
export const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`,
  );

/** 用 Selection API 選取一個元素裡的文字（手機上的長按選字也是走 selectionchange）。 */
export const select = (page: Page, selector: string, from = 0, to?: number) =>
  page.evaluate(
    ([sel, a, b]) => {
      const el = document.querySelector(sel as string)!;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node && !node.textContent?.trim()) node = walker.nextNode();
      const text = node!.textContent!;
      const lead = text.length - text.trimStart().length;
      const range = document.createRange();
      range.setStart(node!, lead + (a as number));
      range.setEnd(node!, b === null ? text.trimEnd().length : lead + (b as number));
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
      const box = range.getBoundingClientRect();
      return { text: selection.toString(), bottom: box.bottom };
    },
    [selector, from, to ?? null] as const,
  );

/** 資料說明裡平常收起來的那一段。 */
export const MORE = '跟這本書有關的問題，後端會去掉個人資料後記下來';

/** a 完整落在 b 裡面（上下左右各容許 1px）。 */
export const within = async (page: Page, a: string, b: string) => {
  const [x, y] = [(await page.locator(a).last().boundingBox())!, (await page.locator(b).boundingBox())!];
  return (
    x.y >= y.y - 1 &&
    x.y + x.height <= y.y + y.height + 1 &&
    x.x >= y.x - 1 &&
    x.x + x.width <= y.x + y.width + 1
  );
};

export const overflowX = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

export const overlap = (a: { x: number; y: number; width: number; height: number } | null, b: typeof a) =>
  !!a &&
  !!b &&
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 0 &&
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 0;
