/**
 * 透視窗（trace 線）的攻擊測試：假的後端送來惡意或壞掉的事件，畫面只把它們當文字。
 * 不會呼叫任何模型。共用的動作在 assistant-trace-helpers.ts。
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { SEL } from '../../src/lib/assistant/contract';
import type { FixtureName } from '../../src/lib/assistant/fixtures';
import type { AssistantEvent } from '../../src/lib/assistant/types';
import { secsNumber, usd } from '../../src/scripts/assistant-trace/format';
import {
  TEST_TIMEOUT_MS,
  ASK,
  WITH_API,
  asLines,
  converse,
  events,
  expandAll,
  rowOf,
  sameAsRecord,
  serveLines,
  stepsOf,
  totalsOf,
  watchCsp,
} from './assistant-trace-helpers';

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });
watchCsp();

/**
 * 攻擊測試（docs/assistant-security.md 的 R11、R12）。透視窗顯示的是最不受信任的內容：
 * 送給模型的原文、工具回傳、模型的輸出。這裡假設後端被冒充，送來惡意或壞掉的事件。
 */
test.describe('攻擊：後端送來惡意或壞掉的事件', () => {
  const GITHUB = 'https://github.com/jieyao-MilestoneHub/agent-book/blob/main/';
  /** 真的被當成 HTML 的話，會設 window.__pwned、多出 img、script、iframe 和 javascript: 連結。 */
  const PAYLOAD =
    '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>' +
    '<iframe src="javascript:window.__pwned=1"></iframe><a href="javascript:window.__pwned=1">x</a>';
  /** 值是固定幾種之一的欄位：改掉就不是合格的事件了，留著不動。 */
  const ENUMS = new Set(['verdict', 'route', 'decision', 'kb', 'id', 'day']);
  /** 把 data 裡每一段自由文字都接上惡意內容；工具名稱（call.name）留著，文件和排名的名稱照改。 */
  const poison = (value: unknown, key = ''): unknown => {
    if (typeof value === 'string') return ENUMS.has(key) ? value : `${value}${PAYLOAD}`;
    if (Array.isArray(value)) return value.map((item) => poison(item, key));
    if (value === null || typeof value !== 'object') return value;
    const isCall = 'args' in value;
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, isCall && k === 'name' ? v : poison(v, k)]),
    );
  };
  const poisoned = (name: FixtureName): AssistantEvent[] =>
    events(name).map((e) =>
      e.type !== 'step'
        ? e
        : ({
            ...e,
            step: {
              ...e.step,
              sections: e.step.sections.map((sec) => ({ ...sec, text: `${sec.text}${PAYLOAD}` })),
              data: poison(e.step.data),
              ...(e.step.source ? { source: { ...e.step.source, symbol: PAYLOAD } } : {}),
              ...(e.step.model ? { model: `${e.step.model}${PAYLOAD}` } : {}),
            },
          } as AssistantEvent),
    );

  // guide 有工具的參數和回傳、本書的文件段落；shipping 每一步都有「書裡的程式」的連結
  for (const name of ['guide', 'shipping'] as const) {
    test(`${name}：原文、data、工具參數、文件段落裡的 HTML 和 javascript: 只會變成文字`, async ({ page }) => {
      await serveLines(page, [asLines(poisoned(name))]);
      await page.goto(WITH_API);
      const scriptsBefore = await page.locator('script').count();
      const trace = await converse(page, WITH_API, ASK[name]);
      await expandAll(page);
      await expect(trace.locator('[data-at-step]')).toHaveCount(stepsOf(name).length);

      const found = await page.evaluate(() => {
        const roots = [...document.querySelectorAll('.at, .al')];
        const all = roots.flatMap((root) => [...root.querySelectorAll('*')]);
        return {
          loaders: all.filter((el) =>
            /^(img|script|iframe|object|embed|svg|video|audio|link|form|input|style|base|meta)$/i.test(
              el.tagName,
            ),
          ).length,
          handlers: all.filter((el) => [...el.attributes].some((attr) => attr.name.startsWith('on'))).length,
          links: all.filter((el) => el.tagName === 'A').map((el) => el.getAttribute('href') ?? ''),
          pwned: '__pwned' in window,
          asText: roots.reduce(
            (n, root) => n + (root.textContent ?? '').split('<img src=x onerror=').length - 1,
            0,
          ),
        };
      });
      expect(found.loaders).toBe(0);
      expect(found.handlers).toBe(0);
      expect(found.pwned).toBe(false);
      expect(found.links.length).toBe(stepsOf(name).filter((step) => step.source).length);
      for (const href of found.links) expect(href.startsWith(GITHUB), href).toBe(true);
      // 惡意內容原樣當成文字看得到：每一步的每一段原文都有
      const sections = stepsOf(name).reduce((n, step) => n + step.sections.length, 0);
      expect(found.asText).toBeGreaterThanOrEqual(sections);
      await expect(trace.getByText('<script>window.__pwned=1</script>').first()).toBeVisible();
      // 整頁沒有多出 script
      expect(await page.locator('script').count()).toBe(scriptsBefore);
    });
  }

  test('原始碼連結：檔名帶 ../、//、協定或換行時不產生連結，只寫文字', async ({ page }) => {
    const BAD = [
      '../../secrets.py',
      '//evil.example/x.py',
      'javascript:alert(1)',
      'ch_06/a.py\nhttps://evil.example',
    ];
    const steps = stepsOf('shipping');
    const withSource = steps.filter((step) => step.source);
    expect(withSource.length).toBeGreaterThan(BAD.length);
    const badById = new Map(withSource.slice(0, BAD.length).map((step, i) => [step.id, BAD[i]!]));
    const list = events('shipping').map((e) =>
      e.type === 'step' && badById.has(e.step.id)
        ? { ...e, step: { ...e.step, source: { file: badById.get(e.step.id)!, symbol: 'x' } } }
        : e,
    );
    await serveLines(page, [asLines(list)]);
    const trace = await converse(page, WITH_API, ASK.shipping);
    await trace.locator('.at__toggle').click();
    for (const [id, file] of badById) {
      const body = rowOf(trace, id).locator('.at-step__body');
      await expect(body.locator('a')).toHaveCount(0);
      // 檔名照樣以文字列出來（收起來的細節也在 DOM 裡）
      expect(await body.evaluate((el) => el.textContent)).toContain(file);
    }
    const good = withSource[BAD.length]!;
    await expect(rowOf(trace, good.id).locator('.at-step__body a')).toHaveAttribute(
      'href',
      `${GITHUB}${good.source!.file}`,
    );
  });

  test('下載：檔案在瀏覽器裡用 Blob 產生，檔名是固定的，不取自事件內容', async ({ page, baseURL }) => {
    const NAMES = ['../../evil.exe', 'trace.html', 'C:\\Windows\\evil.bat'];
    const list = events('shipping').map((e) =>
      e.type === 'step'
        ? {
            ...e,
            step: { ...e.step, sections: [...e.step.sections, { key: 'output', text: NAMES.join(' ') }] },
          }
        : e,
    );
    await serveLines(page, [asLines(list)]);
    const outside: string[] = [];
    const origin = new URL(baseURL!).origin;
    page.on('request', (request) => {
      const url = request.url();
      if (!url.startsWith(origin) && !url.startsWith('blob:') && !url.startsWith('data:')) outside.push(url);
    });
    await converse(page, WITH_API, ASK.shipping);
    const ledger = page.locator(SEL.ledger);
    await ledger.locator('.al__sum').click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      ledger.locator('[data-al="download"]').click(),
    ]);
    expect(download.suggestedFilename()).toBe('ask-xiaoqing-trace.json');
    expect(download.url().startsWith('blob:')).toBe(true);
    // 內容是 JSON，事件原樣在裡面（包含那幾個看起來像檔名的字）
    const saved = JSON.parse(await readFile(await download.path(), 'utf8')) as AssistantEvent[];
    expect(saved.filter((e) => e.type === 'step')).toEqual(list.filter((e) => e.type === 'step'));
    // 下載用的那個連結用完就拿掉，不留在頁面上
    await expect(page.locator('a[download]')).toHaveCount(0);
    expect(outside).toEqual([]);
  });

  test('形狀不對的事件：畫面不會壞，壞的數字不進合計，並照實說收到了幾個', async ({ page }) => {
    const model = stepsOf('shipping').find((step) => step.costUsd !== undefined)!;
    const tool = stepsOf('guide').find((step) => step.kind === 'tool')!;
    const bad = (id: string, patch: Record<string, unknown>): string =>
      JSON.stringify({ type: 'step', step: { ...model, id, ...patch } });
    // JSON 寫不出 NaN 和 Infinity：1e999 讀進來就是 Infinity，null 是 NaN 經過 JSON 之後的樣子
    const BAD_STEPS = [
      bad('1-90', { ms: -1 }),
      bad('1-91', { ms: '__HUGE__' }).replace('"__HUGE__"', '1e999'),
      bad('1-92', { ms: null }),
      bad('1-93', { costUsd: -5 }),
      bad('1-94', { usage: { inputTokens: -1000, outputTokens: '9' } }),
      bad('1-95', { sections: undefined }),
      bad('1-96', { sections: 'x' }),
      bad('1-97', { data: tool.data }),
      bad('1-98', { kind: 'exec' }),
      bad('1-99', { actor: 'attacker' }),
    ];
    const BAD_OTHERS = [
      JSON.stringify({ type: 'turn-end', turn: 1, totals: { ...totalsOf('shipping'), costUsd: -1 } }),
      JSON.stringify({ type: 'turn-end', turn: 1, totals: { ...totalsOf('shipping'), ms: null } }),
      JSON.stringify({ type: 'budget', spentUsd: -3, capUsd: 1, day: '2026-12-26' }),
    ];
    const good = asLines(events('shipping'));
    const firstStep = good.findIndex((line) => line.includes('"type":"step"'));
    const lines = [
      ...good.slice(0, firstStep + 1),
      ...BAD_STEPS,
      ...BAD_OTHERS,
      ...good.slice(firstStep + 1),
    ];
    await serveLines(page, [lines]);

    const trace = await converse(page, WITH_API, ASK.shipping);
    await trace.locator('.at__toggle').click();
    // 回答照樣出現，視窗還能用
    await expect(page.locator(SEL.answer)).toBeVisible();
    await expect(page.locator(SEL.input)).toBeEnabled();
    // 時間線、合計、收據列跟沒有壞事件時一樣
    await sameAsRecord(trace, stepsOf('shipping'), totalsOf('shipping'));
    await expect(trace.locator('[data-at-step]')).toHaveCount(stepsOf('shipping').length);
    await expect(trace.locator('[data-at-check]')).toHaveAttribute('data-at-check', 'match');
    const ledger = page.locator(SEL.ledger);
    await expect(ledger.locator('[data-al="conversation"]')).toHaveText(
      `這段對話 ${usd(totalsOf('shipping').costUsd)}，${secsNumber(totalsOf('shipping').ms)} 秒`,
    );
    await expect(ledger.locator('[data-al="budget"]')).toHaveText('今天全站已用 US$0.37／1.00');
    // 照實說：每一個壞的步驟都算進「沒有顯示」的個數
    const skipped = Number(await trace.locator('[data-at-skipped]').getAttribute('data-at-skipped'));
    expect(skipped).toBeGreaterThanOrEqual(BAD_STEPS.length);
    await expect(trace.locator('[data-at-skipped]')).toHaveText(
      `收到 ${skipped} 個格式不對的事件，沒有顯示，也沒有算進合計。`,
    );
    await ledger.locator('.al__sum').click();
    await expect(ledger.locator('[data-al="skipped"]')).toContainText('格式不對的事件');
    // 畫面上沒有壞掉的數字
    await expandAll(page);
    for (const text of await page.locator('.at, .al').allTextContents())
      expect(text).not.toMatch(/NaN|undefined|Infinity|US\$-|-\d+(\.\d+)? 秒/);
  });
});
