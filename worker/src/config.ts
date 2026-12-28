/**
 * Worker 的設定：全部從 wrangler.toml 的 [vars] 和 secrets 讀進來，值都是字串。
 * 金鑰（OPENAI_API_KEY、ADMIN_TOKEN、STATE_KEY）只放 secrets，不寫進任何檔案。
 */
import { GPT_5_5_PRICING, type Pricing } from '../../src/lib/assistant/pricing';
import type { ModelCallKind } from '../../src/lib/assistant/types';

/** Worker 收到的環境：vars 與 secrets。帳本的 Durable Object 綁定另外宣告在 entry.ts。 */
export interface Env {
  OPENAI_API_KEY?: string;
  ADMIN_TOKEN?: string;
  /** 簽對話狀態用的金鑰。 */
  STATE_KEY?: string;
  DAILY_BUDGET_USD?: string;
  OPENAI_MODEL?: string;
  /** 入口與出口檢查用的模型；沒設定就跟 OPENAI_MODEL 相同。 */
  OPENAI_MODEL_CHECKS?: string;
  OPENAI_REASONING_EFFORT?: string;
  PRICE_INPUT_PER_M?: string;
  PRICE_CACHED_INPUT_PER_M?: string;
  PRICE_OUTPUT_PER_M?: string;
  /** 檢查模型的單價；各自沒設定就跟主模型的那一項相同。 */
  PRICE_CHECKS_INPUT_PER_M?: string;
  PRICE_CHECKS_CACHED_INPUT_PER_M?: string;
  PRICE_CHECKS_OUTPUT_PER_M?: string;
  ALLOWED_ORIGIN?: string;
  RATE_PER_MINUTE?: string;
}

/** 一個模型和它的單價。 */
export interface Tier {
  model: string;
  pricing: Pricing;
}

export interface Config {
  capUsd: number;
  model: string;
  reasoningEffort: string;
  pricing: Pricing;
  /** 入口與出口檢查用的模型和它的單價。 */
  checks: Tier;
  /** 允許呼叫的網站來源；可以用逗號分開寫好幾個。 */
  allowedOrigins: string[];
  /** 同一個 IP 一分鐘最多幾次。 */
  ratePerMinute: number;
}

const num = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
};

export const configOf = (env: Env): Config => {
  const model = env.OPENAI_MODEL || 'gpt-5.5-2026-04-23';
  const pricing: Pricing = {
    inputPerM: num(env.PRICE_INPUT_PER_M, GPT_5_5_PRICING.inputPerM),
    cachedInputPerM: num(env.PRICE_CACHED_INPUT_PER_M, GPT_5_5_PRICING.cachedInputPerM),
    outputPerM: num(env.PRICE_OUTPUT_PER_M, GPT_5_5_PRICING.outputPerM),
  };
  return {
    capUsd: num(env.DAILY_BUDGET_USD, 1),
    model,
    reasoningEffort: env.OPENAI_REASONING_EFFORT || 'low',
    pricing,
    checks: {
      model: env.OPENAI_MODEL_CHECKS || model,
      pricing: {
        inputPerM: num(env.PRICE_CHECKS_INPUT_PER_M, pricing.inputPerM),
        cachedInputPerM: num(env.PRICE_CHECKS_CACHED_INPUT_PER_M, pricing.cachedInputPerM),
        outputPerM: num(env.PRICE_CHECKS_OUTPUT_PER_M, pricing.outputPerM),
      },
    },
    allowedOrigins: (env.ALLOWED_ORIGIN ?? '')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    ratePerMinute: num(env.RATE_PER_MINUTE, 10),
  };
};

/** 哪幾種呼叫算「檢查」：入口和出口。其餘（想下一步、要不要轉真人、整理記憶）用主模型。 */
export const CHECK_KINDS: readonly ModelCallKind[] = ['entry', 'exit'];

/** 這一種呼叫用哪個模型、照哪組單價算。花費、預留、送給 OpenAI 的模型名稱都從這裡拿。 */
export const tierOf = (kind: ModelCallKind, config: Config): Tier =>
  CHECK_KINDS.includes(kind) ? config.checks : { model: config.model, pricing: config.pricing };

/** 一則訊息最多幾個字。 */
export const MAX_MESSAGE_CHARS = 500;
/**
 * 一次請求（訊息加上瀏覽器帶上來的對話狀態）最多幾個位元組（docs/assistant-security.md 的 R4）。
 * 一般長度的對話遠低於這個數字。量出來會超過的是每一則都寫滿的對話（tests/unit/worker/cost.test.ts）：
 * 讀者每一句都打滿 500 個字、回答每一則都用滿輸出上限時，最大到大約 39,500 個位元組。
 * 超過回 413，瀏覽器改跑沒接模型的版本。上限不為了這種對話放寬。
 */
export const MAX_BODY_BYTES = 32 * 1024;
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
