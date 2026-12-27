/**
 * 標題列第二行的字（src/scripts/assistant-ui/mode.ts）：接了哪個模型，或為什麼沒接。
 * 退回的原因是後端送來的，所以也測後端送了不認得的原因時，畫面上不會出現 undefined。
 */
import { describe, expect, it } from 'vitest';
import en from '../../../src/content/en/assistant.json';
import hans from '../../../src/content/zh-hans/assistant.json';
import hant from '../../../src/content/zh-hant/assistant.json';
import type { FallbackReason } from '../../../src/lib/assistant/types';
import { modeLine } from '../../../src/scripts/assistant-ui/mode';

const s = hant.panel;
/** 寫成物件：契約多一個原因而這裡沒列，編譯就不過。 */
const REASONS = Object.keys({
  budget: true,
  unconfigured: true,
  unreachable: true,
  'rate-limited': true,
  unsigned: true,
  error: true,
} satisfies Record<FallbackReason, true>) as FallbackReason[];

describe('標題列：這一輪有沒有接模型', () => {
  it('第一輪開始之前還不知道：寫沒有接模型', () => {
    expect(modeLine(s, { mode: null })).toBe('沒有接模型');
  });

  it('接了模型：寫出是哪一個；後端沒說是哪一個就只寫接了', () => {
    expect(modeLine(s, { mode: 'live', model: 'gpt-5.5-2026-04-23' })).toBe('接了模型：gpt-5.5-2026-04-23');
    expect(modeLine(s, { mode: 'live' })).toBe('接了模型');
  });

  it('沒接模型而且沒有原因（這個網站本來就沒接）：只寫沒有接模型', () => {
    expect(modeLine(s, { mode: 'offline' })).toBe('沒有接模型');
  });

  it.each(REASONS)('退回的原因 %s：三個語系都有說法，接在「沒有接模型」後面', (reason) => {
    for (const strings of [hant.panel, hans.panel, en.panel]) {
      const line = modeLine(strings, { mode: 'offline', reason });
      expect(line).toContain(strings.fallback[reason]);
      expect(line).not.toBe(strings.mode.offline);
    }
  });

  it.each(['made-up', '', 'constructor', '__proto__', 'toString'])(
    '後端送了不認得的原因「%s」：只寫沒有接模型，不出現 undefined 或函式的原始碼',
    (reason) => {
      // 現場收到的事件沒有對照過列舉值，所以這裡故意傳型別以外的值
      const line = modeLine(s, { mode: 'offline', reason: reason as FallbackReason });
      expect(line).toBe('沒有接模型');
    },
  );
});
