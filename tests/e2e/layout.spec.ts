import { expect, test, type Page } from '@playwright/test';

/**
 * 版面：字不互相蓋住、不跑出畫面。
 * 2026-12-21 英文首頁的標題被右邊「Your progress」蓋住，只有回訪讀者看得到；
 * 這裡把三種語言、第一次來和回訪、從很窄的手機到桌機都掃一遍。
 * 同一天又發現首頁地圖的站卡變高、壓到下一排的標籤和轉彎；所以也比有框線或底色的方塊、
 * 字有沒有跑出自己的方塊、英文單字有沒有被切成兩行。
 * 比的是文字本身的框（Range.getClientRects），不是元素的框，所以行距和留白不會誤報。
 */

const RETURNING = JSON.stringify({
  v: 1,
  levels: { '01': [1, 2, 3], '02': [1, 2, 3], '03': [1, 2, 3] },
  done: { '01': '2026-12-18T00:00:00Z', '02': '2026-12-18T00:00:00Z', '03': '2026-12-18T00:00:00Z' },
  terms: ['01-1', '01-2', '01-3', '02-1', '02-1-1', '03-1', '03-2'],
});

/** 找出互相蓋住、或跑出視窗左右的文字。固定在畫面上的引導列只跟自己裡面的字比。 */
const scan = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1)
      out.push(`橫向溢出 ${document.documentElement.scrollWidth}>${vw}`);
    const pinned = (el: Element | null) => {
      for (let e = el; e; e = e.parentElement) {
        const p = getComputedStyle(e).position;
        if (p === 'fixed' || p === 'sticky') return e;
      }
      return null;
    };
    const shown = (el: Element) => {
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
      if (s.clipPath.includes('inset(50%')) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    const leaves = [...document.body.querySelectorAll('*')].filter(
      (el) =>
        !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName) &&
        [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()) &&
        shown(el) &&
        !el.closest('[hidden],[aria-hidden="true"]') &&
        !(el.closest('details:not([open])') && !el.closest('summary')),
    );
    const name = (el: Element) => `${el.tagName.toLowerCase()}「${el.textContent?.trim().slice(0, 16)}」`;
    const boxes = leaves.map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return {
        el,
        root: pinned(el),
        rects: [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1),
      };
    });
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        if (a.root !== b.root || a.el.contains(b.el) || b.el.contains(a.el)) continue;
        // 上下兩行的字框因為行距會碰到一點，重疊超過字高三分之一才算蓋住
        const hit = a.rects.some((r) =>
          b.rects.some((s) => {
            const ox = Math.min(r.right, s.right) - Math.max(r.left, s.left);
            const oy = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top);
            return ox > 3 && oy > 0.35 * Math.min(r.height, s.height);
          }),
        );
        if (hit) out.push(`重疊 ${name(a.el)} ↔ ${name(b.el)}`);
      }
    for (const { el, rects } of boxes)
      if (rects.some((r) => r.right > vw + 1 || r.left < -1)) out.push(`出界 ${name(el)}`);

    // 有框線或底色的方塊互相壓到：例如站卡變高，壓到下一排的「第二部」標籤和轉彎的路線
    const painted = (el: Element) => {
      const s = getComputedStyle(el);
      if (
        s.display === 'none' ||
        s.display === 'inline' ||
        s.visibility === 'hidden' ||
        Number(s.opacity) === 0
      )
        return false;
      if (el.closest('[hidden]') || (el.closest('details:not([open])') && !el.closest('summary')))
        return false;
      const side = (k: 'Top' | 'Right' | 'Bottom' | 'Left') =>
        parseFloat(s.getPropertyValue(`border-${k.toLowerCase()}-width`)) > 0 &&
        s.getPropertyValue(`border-${k.toLowerCase()}-style`) !== 'none';
      const bg = s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent';
      return side('Top') || side('Right') || side('Bottom') || side('Left') || bg;
    };
    const blocks = [...document.body.querySelectorAll('*')]
      .filter((el) => painted(el))
      .map((el) => ({ el, r: el.getBoundingClientRect(), root: pinned(el) }))
      .filter(({ r }) => r.width >= 8 && r.height >= 3);
    for (let i = 0; i < blocks.length; i++)
      for (let j = i + 1; j < blocks.length; j++) {
        const a = blocks[i]!;
        const b = blocks[j]!;
        if (a.root !== b.root || a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (ox > 3 && oy > 3) out.push(`方塊壓到 ${name(a.el)} ↔ ${name(b.el)}`);
      }

    // 字跑出自己所在的方塊（例如站名比站卡寬）；行尾看不見的全形空白不算
    for (const { el, rects } of boxes) {
      if (getComputedStyle(el).position === 'absolute') continue;
      let host = el.parentElement;
      while (host && host !== document.body && !painted(host)) host = host.parentElement;
      if (!host || host === document.body) continue;
      const h = host.getBoundingClientRect();
      if (
        rects.some(
          (r) =>
            !(r.width < r.height && r.left >= h.right - r.width) &&
            (r.right > h.right + 1 || r.left < h.left - 1),
        )
      )
        out.push(`超出方塊 ${name(el)}`);
    }

    // 英文單字被切成兩行（sys-tem、Framework/s）
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || !leaves.includes(el)) continue;
      for (const m of (n.textContent ?? '').matchAll(/[A-Za-z][A-Za-z’']{3,}/g)) {
        const range = document.createRange();
        range.setStart(n, m.index!);
        range.setEnd(n, m.index! + m[0].length);
        const rs = [...range.getClientRects()].filter((r) => r.width > 0);
        if (rs.length > 1 && Math.abs(rs[0]!.top - rs[rs.length - 1]!.top) > 4) out.push(`斷字「${m[0]}」`);
      }
    }
    return [...new Set(out)];
  });

const PAGES = [
  '',
  'practice/',
  'stations/01/',
  'stations/04/',
  'stations/08/',
  'stations/05/card/',
  'stations/08/card/',
];
const LOCALES = ['', 'en/', 'zh-hans/'];

for (const locale of LOCALES) {
  test(`版面：${locale || 'zh-hant/'} 各頁字不重疊、不出界`, async ({ page }) => {
    for (const path of PAGES) {
      await page.goto(`/${locale}${path}`);
      expect(await scan(page), `/${locale}${path}`).toEqual([]);
    }
  });

  test(`版面：${locale || 'zh-hant/'} 回訪的首頁和完成頁`, async ({ page }) => {
    await page.addInitScript((v) => localStorage.setItem('agentmap:progress', v), RETURNING);
    for (const path of ['', 'complete/']) {
      await page.goto(`/${locale}${path}`);
      expect(await scan(page), `/${locale}${path}`).toEqual([]);
    }
  });
}

// 專案只有桌機和 Pixel 7；英文最長，另外補平板寬度和很窄的手機
for (const width of [320, 390, 1024, 1100, 1200, 1440]) {
  test(`版面：英文首頁（回訪）與第 4 站在 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((v) => localStorage.setItem('agentmap:progress', v), RETURNING);
    for (const path of ['en/', 'en/stations/04/', 'en/practice/']) {
      await page.goto(`/${path}`);
      expect(await scan(page), `/${path}@${width}`).toEqual([]);
    }
    // 走進透視窗，步驟名稱也不能擠在一起
    await page.goto('/en/stations/04/');
    for (let i = 0; i < 3; i++) await page.locator('[data-guide] [data-primary]').click();
    expect(await scan(page), `/en/stations/04/ step 3 @${width}`).toEqual([]);
  });
}
