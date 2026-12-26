/**
 * 用範例串流假裝跑一輪對話：每呼叫一次，照順序播下一段。只在 e2e 建置裡載入。
 * 屬於契約的一部分，只在整合分支上修改。
 */
import type { RunTurn } from './contract';
import { FIXTURES, type FixtureName } from './fixtures';

export const isFixtureName = (name: string): name is FixtureName => name in FIXTURES;

export const fixtureRunTurn = (name: FixtureName, delayMs = 0): RunTurn => {
  const segments = FIXTURES[name];
  let next = 0;
  return async (_input, onEvent, options) => {
    const events = segments[Math.min(next, segments.length - 1)] ?? [];
    next += 1;
    for (const event of events) {
      if (options?.signal?.aborted) return;
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      onEvent(event);
    }
  };
};
