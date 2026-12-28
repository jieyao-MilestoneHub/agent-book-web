/**
 * 一次模型呼叫照哪一組單價算（docs/assistant-security.md 的 R10）。
 *
 * 單價是設定值，帳是照設定算的，不是照 OpenAI 的帳單。所以 OpenAI 回報的模型名稱跟這一種呼叫設定的不同時，
 * 不能假設它比較便宜：照主模型和檢查模型兩組單價裡比較貴的算。帳本的結算（pipeline.ts 的 budgeted）
 * 和畫面上每一步的花費都從這裡拿單價，兩邊的數字才對得上。
 */
import type { Pricing } from '../../src/lib/assistant/pricing';
import type { ModelCallKind } from '../../src/lib/assistant/types';
import { tierOf, type Config } from './config';

/** 兩組單價每一項各取貴的。 */
const dearer = (a: Pricing, b: Pricing): Pricing => ({
  inputPerM: Math.max(a.inputPerM, b.inputPerM),
  cachedInputPerM: Math.max(a.cachedInputPerM, b.cachedInputPerM),
  outputPerM: Math.max(a.outputPerM, b.outputPerM),
});

/** reportedModel 是 API 回應裡寫的模型名稱。 */
export const pricingFor = (kind: ModelCallKind, reportedModel: string, config: Config): Pricing => {
  const tier = tierOf(kind, config);
  return reportedModel === tier.model ? tier.pricing : dearer(config.pricing, config.checks.pricing);
};
