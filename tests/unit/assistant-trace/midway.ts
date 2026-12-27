/**
 * 測試用的事件：一輪跑到一半才退回沒接模型的版本。前兩步是接了模型跑的，fallback 之後由固定規則接手。
 * model.test.ts 和 ledger-model.test.ts 共用，兩邊才是同一個情況。步驟都取自範例串流，不另外編數字。
 */
import { FIXTURES } from '../../../src/lib/assistant/fixtures';
import type { AssistantEvent, TraceStep, TurnTotals } from '../../../src/lib/assistant/types';

const stepsIn = (events: readonly AssistantEvent[]): TraceStep[] =>
  events.flatMap((e) => (e.type === 'step' ? [e.step] : []));

const add = (steps: readonly TraceStep[]): TurnTotals => {
  const t: TurnTotals = { modelCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, ms: 0 };
  for (const s of steps) {
    if (s.usage) t.modelCalls += 1;
    t.inputTokens += s.usage?.inputTokens ?? 0;
    t.outputTokens += s.usage?.outputTokens ?? 0;
    t.costUsd += s.costUsd ?? 0;
    t.ms += s.ms;
  }
  return t;
};

/**
 * 「問運費」接了模型跑完額度檢查和入口檢查（1-1、1-2），接著退回；
 * 「額度用完」那段範例裡固定規則的步驟接在後面，編號接著往下（1-3 起）。
 * totals 是 'tail'：接手的那一段從零算起，只回報退回之後的步驟（現在 run.ts 的做法）；
 * 'whole'：回報的合計把前面接模型的步驟也算進去。
 */
export function midway(totals: 'tail' | 'whole' = 'tail'): {
  events: AssistantEvent[];
  head: TraceStep[];
  tail: TraceStep[];
} {
  const live = FIXTURES.shipping.flat();
  const start = live.find((e) => e.type === 'turn-start');
  const head = stepsIn(live).slice(0, 2);
  const rules = stepsIn(FIXTURES['over-budget'].flat()).filter((s) => s.kind !== 'budget');
  const tail = rules.map((s, i) => ({ ...s, turn: 1, id: `1-${head.length + i + 1}` }) as TraceStep);
  if (!start || head.length !== 2 || tail.length === 0) throw new Error('範例的形狀變了');
  const events: AssistantEvent[] = [
    start,
    ...head.map((step) => ({ type: 'step', step }) as const),
    { type: 'fallback', reason: 'error' },
    ...tail.map((step) => ({ type: 'step', step }) as const),
    { type: 'turn-end', turn: 1, totals: add(totals === 'tail' ? tail : [...head, ...tail]) },
  ];
  return { events, head, tail };
}
