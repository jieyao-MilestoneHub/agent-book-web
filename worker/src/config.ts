/**
 * Worker 的設定：全部從 wrangler.toml 的 [vars] 和 secrets 讀進來，值都是字串。
 * 金鑰（OPENAI_API_KEY、ADMIN_TOKEN）只放 secrets，不寫進任何檔案。
 */
import { GPT_5_5_PRICING, type Pricing } from '../../src/lib/assistant/pricing';
import type { ModelCallKind } from '../../src/lib/assistant/types';

/** Worker 收到的環境：vars 與 secrets。帳本的 Durable Object 綁定另外宣告在 entry.ts。 */
export interface Env {
  OPENAI_API_KEY?: string;
  ADMIN_TOKEN?: string;
  DAILY_BUDGET_USD?: string;
  OPENAI_MODEL?: string;
  OPENAI_REASONING_EFFORT?: string;
  PRICE_INPUT_PER_M?: string;
  PRICE_CACHED_INPUT_PER_M?: string;
  PRICE_OUTPUT_PER_M?: string;
  ALLOWED_ORIGIN?: string;
  RATE_PER_MINUTE?: string;
}

export interface Config {
  capUsd: number;
  model: string;
  reasoningEffort: string;
  pricing: Pricing;
  /** 允許呼叫的網站來源；可以用逗號分開寫好幾個。 */
  allowedOrigins: string[];
  /** 同一個 IP 一分鐘最多幾次。 */
  ratePerMinute: number;
}

const num = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
};

export const configOf = (env: Env): Config => ({
  capUsd: num(env.DAILY_BUDGET_USD, 1),
  model: env.OPENAI_MODEL || 'gpt-5.5-2026-04-23',
  reasoningEffort: env.OPENAI_REASONING_EFFORT || 'low',
  pricing: {
    inputPerM: num(env.PRICE_INPUT_PER_M, GPT_5_5_PRICING.inputPerM),
    cachedInputPerM: num(env.PRICE_CACHED_INPUT_PER_M, GPT_5_5_PRICING.cachedInputPerM),
    outputPerM: num(env.PRICE_OUTPUT_PER_M, GPT_5_5_PRICING.outputPerM),
  },
  allowedOrigins: (env.ALLOWED_ORIGIN ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  ratePerMinute: num(env.RATE_PER_MINUTE, 10),
});

/** 一則訊息最多幾個字。 */
export const MAX_MESSAGE_CHARS = 500;
/** 一次請求（訊息加上瀏覽器帶上來的對話狀態）最多幾個位元組。 */
export const MAX_BODY_BYTES = 256 * 1024;
/** 一輪最多呼叫幾次模型。 */
export const MAX_MODEL_CALLS = 6;
/** 對話歷史估計超過這麼多 token 就整理記憶。 */
export const COMPACT_OVER_TOKENS = 6000;
/** 整理記憶時原樣留下最近幾個回合。 */
export const KEEP_TURNS = 4;

/** 每一種模型呼叫的輸出上限（含推理 token）。預留額度時輸出照這個上限算。 */
export const MAX_OUTPUT_TOKENS: Record<ModelCallKind, number> = {
  entry: 500,
  agent: 1500,
  exit: 500,
  wants: 300,
  compact: 800,
};
