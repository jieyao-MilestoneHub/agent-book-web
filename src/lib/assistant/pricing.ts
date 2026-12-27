/**
 * token × 單價算花費，以及送出前的 token 估計。單價是設定值，只寫在這裡和 worker/wrangler.toml。
 */
import type { ModelRequest, Usage } from './types';

/** 每一百萬 token 的美元單價。 */
export interface Pricing {
  inputPerM: number;
  cachedInputPerM: number;
  outputPerM: number;
}

/**
 * gpt-5.5 的單價，2026-12-26 對照 developers.openai.com/api/docs/models/gpt-5.5：
 * 輸入 5 美元、快取輸入 0.50 美元、輸出 30 美元（推理 token 算在輸出裡）。
 */
export const GPT_5_5_PRICING: Pricing = { inputPerM: 5, cachedInputPerM: 0.5, outputPerM: 30 };

/** 一次模型呼叫實際花的錢。outputTokens 已經包含推理 token。 */
export const costOf = (usage: Usage, pricing: Pricing): number => {
  const cached = Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens);
  return (
    ((usage.inputTokens - cached) * pricing.inputPerM +
      cached * pricing.cachedInputPerM +
      usage.outputTokens * pricing.outputPerM) /
    1_000_000
  );
};

/**
 * 粗估一段文字的 token 數：中日韓文字一個字算一個，其餘四個字元算一個。
 * 只用來顯示和決定什麼時候整理記憶；預留額度用 maxTokens，結算用 API 回報的數字。
 */
export const estimateTokens = (text: string): number => {
  let wide = 0;
  for (const ch of text) if (ch >= '\u2e80') wide += 1;
  return Math.ceil(wide + (text.length - wide) / 4);
};

/** 一次請求送進模型的 token 估計：系統提示、每一則訊息、工具定義。 */
export const estimateRequestTokens = (request: ModelRequest): number =>
  estimateTokens(request.system) +
  request.messages.reduce(
    (sum, m) =>
      sum + 4 + estimateTokens(m.content) + estimateTokens(m.toolCalls ? JSON.stringify(m.toolCalls) : ''),
    0,
  ) +
  estimateTokens(request.tools ? JSON.stringify(request.tools) : '');

const utf8 = new TextEncoder();

/**
 * 一段文字最多會是幾個 token：UTF-8 的位元組數。分詞器切出來的每個 token 至少佔一個位元組，
 * 所以不管文字是什麼（密集的數字、標點、罕見的字、表情符號），token 數都不會超過這個數字。
 * 預留額度用這個上界，不用上面的估計：估計偏低的話預留不夠，實際花的錢可能超過每日上限。
 */
export const maxTokens = (text: string): number => utf8.encode(text).length;

/** 每一則訊息（含系統提示）在內容之外的格式開銷，預留時每則多算這麼多 token。 */
export const MESSAGE_OVERHEAD_TOKENS = 8;

/** 一次請求送進模型最多幾個 token：系統提示、每一則訊息、工具定義，各自取上界。 */
export const maxRequestTokens = (request: ModelRequest): number =>
  maxTokens(request.system) +
  MESSAGE_OVERHEAD_TOKENS +
  request.messages.reduce(
    (sum, m) =>
      sum +
      MESSAGE_OVERHEAD_TOKENS +
      maxTokens(m.content) +
      maxTokens(m.toolCallId ?? '') +
      maxTokens(m.toolCalls ? JSON.stringify(m.toolCalls) : ''),
    0,
  ) +
  maxTokens(request.tools ? JSON.stringify(request.tools) : '');

/** 一次呼叫最壞會花多少：輸入照上界、全部照沒有快取的單價算，輸出用滿上限。 */
export const worstCaseUsd = (request: ModelRequest, maxOutputTokens: number, pricing: Pricing): number =>
  (maxRequestTokens(request) * pricing.inputPerM + maxOutputTokens * pricing.outputPerM) / 1_000_000;

/** 花費顯示到小數第 6 位就夠了，避免浮點數的尾巴。 */
export const roundUsd = (usd: number): number => Math.round(usd * 1e6) / 1e6;
