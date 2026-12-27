/**
 * 換頁後把存下來的對話重畫一次：每一輪照原本收到的事件順序再走一遍，畫面跟現場收到時一樣。
 * 這裡只管順序和收尾；一輪怎麼掛上去、一個事件怎麼畫，由 assistant-panel.ts 傳進來。
 * 存檔的外層和視窗會讀的欄位先由 store.ts 的 parseSaved 檢查，這裡是最後一道。
 */
import type { AssistantEvent } from '../../lib/assistant/types';
import type { SavedTurn } from './store';

/** 重畫一輪需要碰到的東西。 */
interface Replayed {
  /** 這一輪在對話區裡的那一塊。 */
  turn: HTMLElement;
  /** 回答；畫完之後標成不是進行中。 */
  article: HTMLElement;
  /** 過程區塊：收尾時要 finish()，裡面的計時才會停。 */
  trace: { finish(): void };
}

/**
 * 回傳每一輪的畫面。有一個事件畫不出來（存檔被改過，或舊版留下的），就不留半套對話：
 * 已經畫的全部收掉，回傳 null，由呼叫的人從開場重新開始。
 * mount 出錯不算存檔的問題，照常往外丟。
 */
export function replay<View extends Replayed>(
  turns: SavedTurn[],
  mount: (record: SavedTurn) => View,
  draw: (view: View, event: AssistantEvent) => void,
): View[] | null {
  const views: View[] = [];
  for (const record of turns) {
    const view = mount(record);
    views.push(view);
    let drawn = true;
    try {
      for (const event of record.events) draw(view, event);
    } catch {
      // 畫到一半的那一輪也要收尾，所以先記下來，下面一起處理
      drawn = false;
    }
    view.trace.finish();
    view.article.setAttribute('aria-busy', 'false');
    if (drawn) continue;
    for (const { turn } of views) turn.remove();
    return null;
  }
  return views;
}
