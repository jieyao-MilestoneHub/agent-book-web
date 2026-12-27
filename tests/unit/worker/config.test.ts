/** Worker 的設定：入口與出口檢查可以換模型，沒設定時跟主模型相同。 */
import { describe, expect, it } from 'vitest';
import { GPT_5_5_PRICING } from '../../../src/lib/assistant/pricing';
import type { ModelCallKind } from '../../../src/lib/assistant/types';
import { CHECK_KINDS, configOf, tierOf } from '../../../worker/src/config';

const KINDS: ModelCallKind[] = ['entry', 'agent', 'exit', 'wants', 'compact'];
const MINI = { inputPerM: 0.75, cachedInputPerM: 0.075, outputPerM: 4.5 };

describe('檢查模型的設定', () => {
  it('什麼都沒設定：檢查模型和單價跟主模型相同', () => {
    const config = configOf({});
    expect(config.checks).toEqual({ model: 'gpt-5.5-2026-04-23', pricing: GPT_5_5_PRICING });
    for (const kind of KINDS)
      expect(tierOf(kind, config)).toEqual({ model: config.model, pricing: config.pricing });
  });

  it('只換了主模型和它的單價：檢查模型跟著主模型走', () => {
    const config = configOf({
      OPENAI_MODEL: 'some-model',
      PRICE_INPUT_PER_M: '2',
      PRICE_CACHED_INPUT_PER_M: '0.2',
      PRICE_OUTPUT_PER_M: '12',
    });
    expect(config.checks).toEqual({
      model: 'some-model',
      pricing: { inputPerM: 2, cachedInputPerM: 0.2, outputPerM: 12 },
    });
  });

  it('設定了檢查模型和三個單價：只有入口和出口用它', () => {
    const config = configOf({
      OPENAI_MODEL_CHECKS: 'gpt-5.4-mini-2026-03-17',
      PRICE_CHECKS_INPUT_PER_M: '0.75',
      PRICE_CHECKS_CACHED_INPUT_PER_M: '0.075',
      PRICE_CHECKS_OUTPUT_PER_M: '4.5',
    });
    expect(CHECK_KINDS).toEqual(['entry', 'exit']);
    expect(tierOf('entry', config)).toEqual({ model: 'gpt-5.4-mini-2026-03-17', pricing: MINI });
    expect(tierOf('exit', config)).toEqual({ model: 'gpt-5.4-mini-2026-03-17', pricing: MINI });
    for (const kind of ['agent', 'wants', 'compact'] as const)
      expect(tierOf(kind, config)).toEqual({ model: 'gpt-5.5-2026-04-23', pricing: GPT_5_5_PRICING });
    expect(config.model).toBe('gpt-5.5-2026-04-23');
    expect(config.pricing).toEqual(GPT_5_5_PRICING);
  });

  it('三個單價各自退回：沒寫或寫壞的那一項用主模型的', () => {
    const config = configOf({
      OPENAI_MODEL_CHECKS: 'gpt-5.4-mini-2026-03-17',
      PRICE_CHECKS_INPUT_PER_M: '0.75',
      PRICE_CHECKS_CACHED_INPUT_PER_M: '',
      PRICE_CHECKS_OUTPUT_PER_M: 'abc',
    });
    expect(config.checks.pricing).toEqual({ inputPerM: 0.75, cachedInputPerM: 0.5, outputPerM: 30 });
  });

  it('檢查模型寫成空字串：當成沒設定', () => {
    expect(configOf({ OPENAI_MODEL_CHECKS: '' }).checks.model).toBe('gpt-5.5-2026-04-23');
  });
});
