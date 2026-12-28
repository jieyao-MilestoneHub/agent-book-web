/**
 * 智能客服接了後端時的視窗（UIUX 線）：簽章對不上、從頭開始的說明、後端送來惡意內容。
 * 網址帶 ?aapi=：視窗照正式的路連後端，由 page.route 回假串流；不呼叫模型，不連任何外部網域。
 * 桌機和手機兩種畫面各跑一次，都不會呼叫任何模型。共用的動作在 assistant-window-helpers.ts。
 */
import { expect, test, type Page } from '@playwright/test';
import { E2E_API_PARAM, SEL, SESSION_KEY } from '../../src/lib/assistant/contract';
import { FIXTURES } from '../../src/lib/assistant/fixtures';
import type { AssistantEvent, ConversationState } from '../../src/lib/assistant/types';
import {
  TEST_TIMEOUT_MS,
  LOG,
  openByLauncher,
  overflowX,
  panel,
  send,
  TURN_TIMEOUT_MS,
  turnDone,
  visit,
} from './assistant-window-helpers';

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });

test.describe('後端回假串流', () => {
  /** e2e 建置時網址帶 ?aapi=<這個路徑>，視窗就把它當成後端。 */
  const API = '/__assistant';
  const withApi = (path = '/') => `${path}?${E2E_API_PARAM}=${encodeURIComponent(API)}`;
  /** 後端一次的回應：連不上，或一串事件（測試會故意放不合型別的內容，所以是 unknown）。 */
  type Reply = 'down' | readonly unknown[];
  /** 視窗送給後端的內容裡，這幾支測試會看的欄位。 */
  interface Posted {
    message: string;
    state: unknown;
  }
  /** 假的後端：第 n 次被呼叫照 replies[n] 回，超過就重複最後一個。回傳每一次收到的內容。 */
  const backend = async (page: Page, replies: Reply[]) => {
    const posted: Posted[] = [];
    await page.route(`**${API}/chat`, (route) => {
      const reply = replies[Math.min(posted.length, replies.length - 1)]!;
      posted.push(route.request().postDataJSON() as Posted);
      if (reply === 'down') return route.abort('connectionrefused');
      return route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        body: reply.map((event) => `${JSON.stringify(event)}\n`).join(''),
      });
    });
    return posted;
  };
  /** 範例串流的第一段，照 change 換掉其中幾個事件。 */
  const stream = (
    name: keyof typeof FIXTURES,
    change: (event: AssistantEvent) => unknown = (event) => event,
  ): unknown[] => FIXTURES[name][0]!.map(change);
  /** 後端簽過的狀態：範例的狀態加上簽章。 */
  const signed = (sig: string) => (event: AssistantEvent) =>
    event.type === 'state' ? { ...event, state: { ...event.state, sig } } : event;
  const stateOf = (events: unknown[]): ConversationState | undefined =>
    (events as AssistantEvent[]).flatMap((e) => (e.type === 'state' ? [e.state] : []))[0];

  // ---- 簽章（R5）：視窗不能動後端簽過的狀態 ----

  test('簽過的狀態：下一句送出的狀態跟上一次收到的完全相同，換頁還原後也一樣', async ({ page }) => {
    const first = stream('shipping', signed('1893456000000.aaaa'));
    const second = stream('shipping', signed('1893456000000.bbbb'));
    const posted = await backend(page, [first, second]);
    await visit(page, withApi());
    await openByLauncher(page);
    await send(page, '運費多少？');
    await send(page, '吹風機拆了可以退嗎？');
    expect(posted).toHaveLength(2);
    // 字串相同：沒有少欄位、沒有多欄位、順序也沒有動
    expect(JSON.stringify(posted[1]!.state)).toBe(JSON.stringify(stateOf(first)));

    await visit(page, withApi('/stations/02/'), true);
    await openByLauncher(page);
    await expect(page.locator(SEL.ask)).toHaveCount(2);
    await send(page, '我的訂單到哪了');
    expect(posted).toHaveLength(3);
    expect(JSON.stringify(posted[2]!.state)).toBe(JSON.stringify(stateOf(second)));
  });

  // ---- 重新開始的說明 ----

  const restartedStream = () =>
    stream('shipping', (event) => (event.type === 'turn-start' ? { ...event, restarted: true } : event));

  for (const [path, ask, line] of [
    ['/', '運費多少？', '從這一句起接上模型。先前沒接模型時查到的資料、辦好的單據，模型看不到。'],
    ['/zh-hans/', '运费多少？', '从这一句起接上模型。先前没接模型时查到的资料、办好的单据，模型看不到。'],
    [
      '/en/',
      'How much is shipping?',
      'A model is connected from this message on. It cannot see what was looked up or filed earlier, while no model was connected.',
    ],
  ] as const)
    test(`重新開始 ${path}：後端把這一句當成新對話時，那一輪上方有一行介面的說明，不是泡泡`, async ({
      page,
    }, testInfo) => {
      // 第一句後端連不上（沒接模型），第二句連上了：瀏覽器手上的狀態沒有簽章
      await backend(page, ['down', restartedStream()]);
      await visit(page, withApi(path));
      await openByLauncher(page);
      await send(page, ask);
      await expect(panel(page).locator('.aq-restarted')).toHaveCount(0);
      await send(page, ask);
      const turns = panel(page).locator('.aq-turn');
      await expect(turns).toHaveCount(2);
      await expect(turns.nth(0).locator('.aq-restarted')).toHaveCount(0);
      const note = turns.nth(1).locator('.aq-restarted');
      await expect(note).toHaveText(line);
      await expect(note).toBeInViewport();
      await expect(note).not.toHaveClass(/bubble/);
      // 在這一輪的最上面：讀者那句話之前
      expect(await turns.nth(1).evaluate((el) => el.firstElementChild?.className)).toContain('aq-restarted');
      await expect(page.locator(SEL.mode)).toHaveAttribute('data-mode', 'live');
      expect(await overflowX(page)).toBeLessThanOrEqual(0);
      // 給人看的截圖，放在 Playwright 的輸出資料夾，不提交
      await panel(page).screenshot({ path: testInfo.outputPath('restarted.png') });
    });

  test('重新開始：換頁後那一行還在同一輪上方', async ({ page }) => {
    await backend(page, ['down', restartedStream()]);
    await visit(page, withApi());
    await openByLauncher(page);
    await send(page, '運費多少？');
    await send(page, '運費多少？');
    await visit(page, withApi('/stations/02/'), true);
    await openByLauncher(page);
    const turns = panel(page).locator('.aq-turn');
    await expect(turns).toHaveCount(2);
    await expect(turns.nth(0).locator('.aq-restarted')).toHaveCount(0);
    await expect(turns.nth(1).locator('.aq-restarted')).toHaveCount(1);
    await expect(panel(page).locator('.aq-restarted')).toBeInViewport();
  });

  test('重新開始：先前是導覽在回答，後端從頭開始由小晴回答時，標題列跟著換，那一輪上方也寫一次', async ({
    page,
  }) => {
    // 第一句後端連不上，瀏覽器裡的固定規則把它分給導覽；第二句後端從頭開始，範例串流裡沒有換角色的事件
    await backend(page, ['down', restartedStream()]);
    await visit(page, withApi());
    await openByLauncher(page);
    await send(page, '這本書在講什麼？');
    await expect(page.locator(SEL.role)).toHaveAttribute('data-role', 'guide');
    await send(page, '運費多少？');
    const turns = panel(page).locator('.aq-turn');
    await expect(page.locator(SEL.role)).toHaveAttribute('data-role', 'shop');
    await expect(turns.nth(1).locator('.aq-rolechange')).toHaveCount(1);

    // 換頁還原後一樣：標題列是小晴，兩輪各寫一次換成誰
    await visit(page, withApi('/stations/02/'), true);
    await openByLauncher(page);
    await expect(page.locator(SEL.role)).toHaveAttribute('data-role', 'shop');
    await expect(panel(page).locator('.aq-rolechange')).toHaveCount(2);
  });

  // ---- 退回的原因 ----

  const UNSIGNED = { type: 'fallback', reason: 'unsigned' } as const;

  test('unsigned：回覆確認時後端不接，標題列寫出原因，回答照固定規則接下去；換頁後對話還在', async ({
    page,
  }) => {
    // 第一句後端連不上，停在確認；按確認時後端連上了，但狀態沒有簽章
    await backend(page, ['down', [UNSIGNED]]);
    await visit(page, withApi());
    await openByLauncher(page);
    await send(page, '我要退 QY2611110146 的鞋子。');
    await expect(page.locator(SEL.mode)).toHaveText('沒有接模型：連不上後端');
    await page.locator(SEL.confirmYes).click();
    await expect(page.locator(SEL.answer)).toContainText('R1117001', { timeout: TURN_TIMEOUT_MS });
    await turnDone(page);
    const line = '沒有接模型：這段對話有一輪沒接模型，這一步照固定規則接著做';
    await expect(page.locator(SEL.mode)).toHaveText(line);
    await expect(page.locator(SEL.mode)).toHaveAttribute('data-mode', 'offline');

    await visit(page, withApi('/stations/02/'), true);
    await openByLauncher(page);
    await expect(page.locator(SEL.ask)).toHaveText('我要退 QY2611110146 的鞋子。');
    await expect(page.locator(SEL.answer)).toContainText('R1117001');
    await expect(page.locator(SEL.mode)).toHaveText(line);
  });

  test('後端一開始就說不接：標題列留著它給的原因，不被瀏覽器接手的那一輪蓋掉', async ({ page }) => {
    await backend(page, [[{ type: 'fallback', reason: 'unconfigured' }]]);
    await visit(page, withApi());
    await openByLauncher(page);
    await send(page, '運費多少？');
    await expect(page.locator(SEL.mode)).toHaveText('沒有接模型：這個網站還沒接上後端');
  });

  for (const [path, ask, line] of [
    ['/', '運費多少？', '沒有接模型：這段對話有一輪沒接模型，這一步照固定規則接著做'],
    ['/zh-hans/', '运费多少？', '没有接模型：这段对话有一轮没接模型，这一步照固定规则接着做'],
    [
      '/en/',
      'How much is shipping?',
      'No model connected: one turn of this conversation ran without a model, so fixed rules carry on from here',
    ],
  ] as const)
    for (const width of [0, 360])
      test(`unsigned 的說明 ${path}${width ? ` ${width}px` : ''}：標題列全文看得到，不壓到關閉鈕，不撐寬視窗`, async ({
        page,
      }, testInfo) => {
        if (width) await page.setViewportSize({ width, height: 740 });
        // 只看排版：讓後端在第一句就回這個原因，三種語言都走得到
        await backend(page, [[UNSIGNED]]);
        await visit(page, withApi(path));
        await openByLauncher(page);
        await send(page, ask);
        const mode = page.locator(SEL.mode);
        await expect(mode).toHaveText(line);
        await expect(mode).toBeInViewport({ ratio: 1 });
        const fit = await mode.evaluate((el, closeSel) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const text = range.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          const head = el.closest('header')!.getBoundingClientRect();
          const close = el.closest('dialog')!.querySelector(closeSel)!.getBoundingClientRect();
          return {
            textInside: text.left >= box.left - 1 && text.right <= box.right + 1,
            insideHead: box.top >= head.top - 1 && box.bottom <= head.bottom + 1,
            clearOfClose: box.right <= close.left + 1,
            clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
          };
        }, SEL.close);
        expect(fit).toEqual({ textInside: true, insideHead: true, clearOfClose: true, clipped: false });
        await expect(page.locator(SEL.close)).toBeInViewport({ ratio: 1 });
        // 標題列變高之後，對話區還留得下回答的開頭
        expect((await page.locator(LOG).boundingBox())!.height).toBeGreaterThan(160);
        expect(await overflowX(page)).toBeLessThanOrEqual(0);
        // 給人看的截圖，放在 Playwright 的輸出資料夾，不提交
        await panel(page).screenshot({ path: testInfo.outputPath('unsigned.png') });
      });

  // ---- 惡意內容（R11、R12）：後端或模型回什麼，畫面上都只是字 ----

  /** 每一段都想變成會執行的東西；onerror 和 javascript: 跑起來的話會留下 window.__aqPwned。 */
  const EVIL = {
    img: '<img src=x onerror="window.__aqPwned=1">',
    script: '<script>window.__aqPwned=2</script>',
    iframe: '<iframe src="javascript:window.__aqPwned=3"></iframe>',
    link: '<a href="javascript:window.__aqPwned=4">點我</a>',
    markdown: '[點我](javascript:window.__aqPwned=5)',
  } as const;
  /** 不該多出來的元素。 */
  const FORBIDDEN = ['img', 'script', 'iframe', 'a[href^="javascript" i]', '[onerror]'];
  const census = (page: Page) =>
    page.evaluate((selectors) => selectors.map((sel) => document.querySelectorAll(sel).length), FORBIDDEN);
  /** 站號：只有 2（存在、可以玩）變成連結；9 存在但還沒開放；其他的都不是站。 */
  const STATION_NUMS = [2, 9, 99, 0, -1, 2.5, '2', 'javascript:window.__aqPwned=6', null];

  const evilAnswer = (event: AssistantEvent): unknown =>
    event.type !== 'answer'
      ? event
      : {
          ...event,
          answer: {
            ...event.answer,
            text: `${EVIL.img}${EVIL.markdown}`,
            papers: [
              { kind: 'doc', title: EVIL.script, text: EVIL.iframe },
              { kind: 'tool', title: EVIL.link, text: EVIL.img },
            ],
            actions: STATION_NUMS.map((num) => ({ type: 'open-station', num })),
          },
        };
  const evilCall = {
    id: 'call_2',
    name: EVIL.script,
    args: { order_number: EVIL.img, [EVIL.iframe]: EVIL.link },
  };
  const evilConfirm = (event: AssistantEvent): unknown => {
    if (event.type === 'confirm') return { ...event, calls: [evilCall] };
    if (event.type === 'state' && event.state.pending)
      return { ...event, state: { ...event.state, pending: { ...event.state.pending, calls: [evilCall] } } };
    return event;
  };

  test('回答、紙、確認框、前往某一站的按鈕帶標籤和 javascript: 連結：只出現文字，換頁還原後也一樣', async ({
    page,
  }) => {
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });
    await backend(page, [stream('guide', evilAnswer), stream('return-shoes', evilConfirm)]);
    await visit(page, withApi());
    await openByLauncher(page);
    const before = await census(page);
    await send(page, '哪一站在講 RAG？');
    await send(page, '我要退 QY2611110146 的鞋子。');

    const check = async (when: string, baseline: number[]) => {
      const first = page.locator(SEL.answer).first().locator('.aq-answer__body');
      // 原樣當成字畫出來
      await expect(first.locator('.bubble'), when).toHaveText(`${EVIL.img}${EVIL.markdown}`);
      for (const text of [EVIL.script, EVIL.iframe, EVIL.link, EVIL.img])
        await expect(first.locator('.paper'), when).toContainText(text);
      const box = page.locator(SEL.answer).last().locator('.aq-confirm');
      for (const text of [EVIL.script, EVIL.img, EVIL.iframe, EVIL.link])
        await expect(box, when).toContainText(text);
      // 沒有多出會載入網址或執行程式的元素
      expect(await census(page), when).toEqual(baseline);
      expect(await page.evaluate(() => '__aqPwned' in window), when).toBe(false);
      expect(dialogs, when).toEqual([]);
      // 站號：只有第 2 站是連結，第 9 站寫還沒開放，其他的什麼都不畫
      const actions = first.locator('.aq-actions');
      await expect(actions.locator('> *'), when).toHaveCount(2);
      await expect(actions.locator('a'), when).toHaveAttribute('href', '/stations/02/');
      await expect(actions.locator('.aq-note'), when).toHaveText('第 9 站「上線之後」還沒開放。');
      // 回答裡的連結都指向站內的站頁。過程區塊有它自己連到書的原始碼的連結，由 assistant-trace-attack.spec.ts 管
      const hrefs = await panel(page)
        .locator('.aq-answer__body a')
        .evaluateAll((links) => links.map((a) => a.getAttribute('href')));
      for (const href of hrefs) expect(href, when).toMatch(/^\/stations\/0[1-9]\/$/);
    };
    await check('現場', before);

    // 換到另一頁：那一頁原本有幾個就是幾個，還原對話不能讓它變多
    await visit(page, withApi('/practice/'), true);
    const beforeRestore = await census(page);
    await openByLauncher(page);
    await expect(page.locator(SEL.ask)).toHaveCount(2);
    await check('換頁後', beforeRestore);
    await expect(page.locator(SEL.confirmYes)).toBeVisible();
  });

  test('存檔裡的站號被改成不存在的站：還原後不出現連結，也不出現「第 99 站」', async ({ page }) => {
    await backend(page, [stream('guide')]);
    await visit(page, withApi());
    await openByLauncher(page);
    await send(page, '哪一站在講 RAG？');
    await expect(page.locator(`${SEL.answer} .aq-actions a`)).toHaveCount(1);
    await page.evaluate((key) => {
      const stored = JSON.parse(sessionStorage.getItem(key)!) as {
        turns: { events: { answer?: { actions: { num: unknown }[] } }[] }[];
      };
      for (const event of stored.turns[0]!.events) if (event.answer) event.answer.actions[0]!.num = 99;
      sessionStorage.setItem(key, JSON.stringify(stored));
    }, SESSION_KEY);
    await visit(page, withApi('/stations/02/'), true);
    await openByLauncher(page);
    await expect(page.locator(SEL.ask)).toHaveCount(1);
    await expect(page.locator(`${SEL.answer} .aq-answer__body a`)).toHaveCount(0);
    await expect(page.locator(`${SEL.answer} .aq-answer__body`)).not.toContainText('99');
  });
});
