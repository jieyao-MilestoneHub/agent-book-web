/** 整段對話的花費列：合計、今天全站的額度、為什麼沒有接模型。純函式。 */
import type { AssistantEvent, FallbackReason } from '../../lib/assistant/types';
import { emptyTurn, reduceTurn, shownTotals, type TurnModel } from './model';

export interface LedgerModel {
  costUsd: number;
  ms: number;
  budget?: { spentUsd: number; capUsd: number; day: string };
  fallback?: FallbackReason;
}

export function ledgerOf(events: readonly AssistantEvent[]): LedgerModel {
  // 每一輪各自整理，跟每則回答下面的那一行用同一個算法
  const turns = new Map<number, TurnModel>();
  let current: number | undefined;
  let budget: LedgerModel['budget'];
  let fallback: FallbackReason | undefined;
  for (const event of events) {
    if (event.type === 'budget') budget = { spentUsd: event.spentUsd, capUsd: event.capUsd, day: event.day };
    else if (event.type === 'fallback') fallback = event.reason;
    // 後面有一輪接上了模型，前面退回的原因就不再適用
    else if (event.type === 'turn-start' && event.mode === 'live') fallback = undefined;

    // fallback 不帶輪數：算在正在跑的那一輪
    if (event.type === 'step') current = event.step.turn;
    else if (event.type === 'turn-start' || event.type === 'turn-end') current = event.turn;
    else if (event.type !== 'fallback') continue;
    if (current === undefined) continue;
    turns.set(current, reduceTurn(turns.get(current) ?? emptyTurn(), event));
  }
  let costUsd = 0;
  let ms = 0;
  // 結束的那一輪用回報的合計；還沒結束的（例如停在等確認）用已經回報的步驟加起來
  for (const turn of turns.values()) {
    const { totals } = shownTotals(turn);
    costUsd += totals.costUsd;
    ms += totals.ms;
  }
  return { costUsd, ms, ...(budget ? { budget } : {}), ...(fallback ? { fallback } : {}) };
}
