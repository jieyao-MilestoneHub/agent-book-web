/**
 * 花費的計算，以及預留額度用的 token 上界（docs/assistant-security.md 的 R7）。
 *
 * 預留看的是「最壞會有多少 token」，不是估計值：估計值偏低，預留就不夠，實際花的可能超過每日上限。
 * 分詞器切出來的每個 token 至少佔一個位元組，所以 UTF-8 的位元組數一定不小於 token 數。
 */
import { describe, expect, it } from 'vitest';
import {
  costOf,
  estimateTokens,
  GPT_5_5_PRICING,
  maxRequestTokens,
  maxTokens,
  MESSAGE_OVERHEAD_TOKENS,
  worstCaseUsd,
} from '../../../src/lib/assistant/pricing';
import type { ModelRequest } from '../../../src/lib/assistant/types';

const request = (content: string): ModelRequest => ({
  kind: 'agent',
  system: '',
  messages: [{ role: 'user', content }],
});

describe('token 的上界', () => {
  it('英文：一個位元組最多一個 token', () => {
    expect(maxTokens('free shipping')).toBe(13);
  });

  it('中文：一個字 3 個位元組，上界是 3', () => {
    expect(maxTokens('運費')).toBe(6);
  });

  it('空字串是 0（邊界）', () => {
    expect(maxTokens('')).toBe(0);
  });

  it.each([
    ['一長串數字', '7'.repeat(2000)],
    ['一長串標點', '!?#%'.repeat(500)],
    ['泰文', 'ค่าจัดส่ง'.repeat(200)],
    ['表情符號', '😀'.repeat(500)],
    ['罕見的漢字', '𠮷'.repeat(500)],
  ])('有人故意塞%s：上界不低於一個字元一個 token，也不低於顯示用的估計值', (_name, text) => {
    expect(maxTokens(text)).toBeGreaterThanOrEqual([...text].length);
    expect(maxTokens(text)).toBeGreaterThanOrEqual(estimateTokens(text));
  });

  it('密集的數字：顯示用的估計只有四分之一，預留用的上界是全部', () => {
    const digits = '7'.repeat(2000);
    expect(estimateTokens(digits)).toBe(500);
    expect(maxTokens(digits)).toBe(2000);
  });

  it('一次請求的上界：系統提示、每一則訊息（各加固定的格式開銷）、工具定義', () => {
    const tools = [{ type: 'function' as const, function: { name: 'f', description: 'd', parameters: {} } }];
    const full: ModelRequest = {
      kind: 'agent',
      system: 'abc',
      messages: [
        { role: 'user', content: '運費' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'f', args: {} }] },
      ],
      tools,
    };
    expect(maxRequestTokens(full)).toBe(
      3 +
        MESSAGE_OVERHEAD_TOKENS +
        (6 + MESSAGE_OVERHEAD_TOKENS) +
        (maxTokens(JSON.stringify(full.messages[1]?.toolCalls)) + MESSAGE_OVERHEAD_TOKENS) +
        maxTokens(JSON.stringify(tools)),
    );
  });
});

describe('預留的最壞金額', () => {
  it('輸入照上界、不算快取折扣，輸出用滿上限', () => {
    const r = request('a'.repeat(1000));
    const inputTokens = maxRequestTokens(r);
    expect(worstCaseUsd(r, 500, GPT_5_5_PRICING)).toBeCloseTo((inputTokens * 5 + 500 * 30) / 1_000_000, 12);
  });

  it('有人故意塞滿數字和標點：預留的金額不低於「每個字元一個 token」實際會花的錢', () => {
    const text = '7!'.repeat(8000);
    const actualUsd = costOf({ inputTokens: text.length, outputTokens: 500 }, GPT_5_5_PRICING);
    expect(worstCaseUsd(request(text), 500, GPT_5_5_PRICING)).toBeGreaterThanOrEqual(actualUsd);
  });

  it('輸出上限是 0、沒有內容（邊界）：只剩格式開銷的錢', () => {
    const empty: ModelRequest = { kind: 'entry', system: '', messages: [] };
    expect(worstCaseUsd(empty, 0, GPT_5_5_PRICING)).toBeCloseTo(
      (MESSAGE_OVERHEAD_TOKENS * 5) / 1_000_000,
      12,
    );
  });
});
