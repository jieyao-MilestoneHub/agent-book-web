/** 整段對話的花費列：合計、今天全站的額度、為什麼沒有接模型。純函式。 */
import type { AssistantEvent, FallbackReason, TraceStep, TurnTotals } from '../../lib/assistant/types';
import { sumSteps } from './model';

export interface LedgerModel {
  costUsd: number;
  ms: number;
  budget?: { spentUsd: number; capUsd: number; day: string };
  fallback?: FallbackReason;
}

export function ledgerOf(events: readonly AssistantEvent[]): LedgerModel {
  const ended = new Map<number, TurnTotals>();
  const steps = new Map<number, Map<string, TraceStep>>();
  let budget: LedgerModel['budget'];
  let fallback: FallbackReason | undefined;
  for (const event of events) {
    if (event.type === 'turn-end') ended.set(event.turn, event.totals);
    else if (event.type === 'step') {
      const turn = steps.get(event.step.turn) ?? new Map<string, TraceStep>();
      turn.set(event.step.id, event.step);
      steps.set(event.step.turn, turn);
    } else if (event.type === 'budget')
      budget = { spentUsd: event.spentUsd, capUsd: event.capUsd, day: event.day };
    else if (event.type === 'fallback') fallback = event.reason;
    // 後面有一輪接上了模型，前面退回的原因就不再適用
    else if (event.type === 'turn-start' && event.mode === 'live') fallback = undefined;
  }
  let costUsd = 0;
  let ms = 0;
  for (const totals of ended.values()) {
    costUsd += totals.costUsd;
    ms += totals.ms;
  }
  // 還沒結束的那一輪（例如停在等確認）：用已經回報的步驟加起來
  for (const [turn, byId] of steps) {
    if (ended.has(turn)) continue;
    const sum = sumSteps([...byId.values()]);
    costUsd += sum.costUsd;
    ms += sum.ms;
  }
  return { costUsd, ms, ...(budget ? { budget } : {}), ...(fallback ? { fallback } : {}) };
}
