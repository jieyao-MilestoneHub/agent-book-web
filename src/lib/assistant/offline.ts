/**
 * 沒接模型的一輪對話：同一個 graph.ts，模型換成 mock-model.ts 的固定規則。
 * 花費是 0，每一步都寫明「沒有呼叫模型」。回答只有文件原文、工具回傳、書裡寫死的回覆、書裡實測的原話。
 */
import { finishTurn, runGraph } from './graph';
import { isResume, openTrace } from './scratch';
import type { GraphDeps } from './turn';
import type { Knowledge } from './kb';
import { createMockModel, RULES_MODEL } from './mock-model';
import type { AssistantEvent, FallbackReason, TurnInput } from './types';

export interface OfflineOptions {
  signal?: AbortSignal;
  /** 為什麼這一輪沒接模型；有給就先發一個 fallback 事件。 */
  fallback?: FallbackReason;
  /** Worker 已經替這一輪發過 turn-start（額度一開始就用完時），這裡就不再發。 */
  turnStarted?: boolean;
  /** 這一輪已經用掉的步驟編號（Worker 先發過幾步時），編號從下一個接下去。 */
  seq?: number;
  /** 測試用。 */
  deps?: Partial<GraphDeps>;
}

export type OfflineTurn = (
  input: TurnInput,
  onEvent: (event: AssistantEvent) => void,
  options?: OfflineOptions,
) => Promise<void>;

export const createOfflineTurn = (knowledge: Knowledge): OfflineTurn => {
  const model = createMockModel(knowledge);
  return async (input, onEvent, options = {}) => {
    const trace = openTrace(input, onEvent, options.deps?.now);
    trace.seq = Math.max(trace.seq, options.seq ?? 0);
    if (!isResume(input) && !options.turnStarted)
      onEvent({ type: 'turn-start', turn: trace.turn, mode: 'offline', model: RULES_MODEL });
    if (options.fallback) onEvent({ type: 'fallback', reason: options.fallback });
    const result = await runGraph(
      input,
      {
        mode: 'offline',
        model,
        knowledge,
        ...(options.signal ? { signal: options.signal } : {}),
        ...options.deps,
      },
      trace,
    );
    finishTurn(trace, result);
  };
};
