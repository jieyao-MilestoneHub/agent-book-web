/** 一輪的事件整理成畫面要的資料。純函式，沒有 DOM。 */
import type {
  Actor,
  AssistantEvent,
  FallbackReason,
  Mode,
  StepKind,
  TraceStep,
  TurnTotals,
} from '../../lib/assistant/types';

/** running 進行中；waiting 停下來等讀者按確認；done 收到 turn-end；stopped 沒跑完就結束。 */
export type Phase = 'idle' | 'running' | 'waiting' | 'done' | 'stopped';

export interface Current {
  id: string;
  kind: StepKind;
  actor: Actor;
  tool?: string;
}

export interface TurnModel {
  phase: Phase;
  mode?: Mode;
  model?: string;
  /** 照發生的順序，同一個 id 只留最新的一份。 */
  steps: TraceStep[];
  /** 已經開始、還沒回報結果的那一步。 */
  current?: Current;
  /** turn-end 回報的合計。 */
  totals?: TurnTotals;
  fallback?: FallbackReason;
}

export const emptyTurn = (): TurnModel => ({ phase: 'idle', steps: [] });

const without = <T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> => {
  const copy = { ...value };
  delete copy[key];
  return copy;
};

export function reduceTurn(turn: TurnModel, event: AssistantEvent): TurnModel {
  // 收到任何事件都代表這一輪還在走（或接著走）；turn-end 之後才定住
  const base: TurnModel = turn.phase === 'done' ? turn : { ...turn, phase: 'running' };
  switch (event.type) {
    case 'turn-start':
      return {
        ...base,
        mode: event.mode,
        ...(event.model === undefined ? {} : { model: event.model }),
      };
    case 'fallback':
      return { ...base, fallback: event.reason };
    case 'step-start':
      return {
        ...base,
        current: {
          id: event.id,
          kind: event.kind,
          actor: event.actor,
          ...(event.tool === undefined ? {} : { tool: event.tool }),
        },
      };
    case 'step': {
      const { step } = event;
      const at = base.steps.findIndex((s) => s.id === step.id);
      const steps = at < 0 ? [...base.steps, step] : base.steps.map((s, i) => (i === at ? step : s));
      const cleared = base.current?.id === step.id || !base.current ? without(base, 'current') : base;
      const waiting = step.kind === 'confirm' && step.status === 'waiting';
      return { ...cleared, steps, phase: base.phase === 'done' ? 'done' : waiting ? 'waiting' : 'running' };
    }
    case 'confirm':
      return { ...without(base, 'current'), phase: 'waiting' };
    case 'turn-end':
      return { ...without(base, 'current'), phase: 'done', totals: event.totals };
    default:
      // role、answer、budget、state 不改變這一輪的過程；等確認時維持等確認
      return turn.phase === 'waiting' ? turn : base;
  }
}

/** finish()：等確認和已經結束的不動；其餘是沒跑完就停了。 */
export function stopTurn(turn: TurnModel): TurnModel {
  if (turn.phase !== 'running') return turn;
  return { ...without(turn, 'current'), phase: 'stopped' };
}

/** 真的呼叫了模型的步驟（固定規則的不算）。 */
export const isModelCall = (step: TraceStep): boolean => step.actor === 'model' && step.model !== 'rules';

/** 沒有呼叫模型、由固定規則決定的步驟。 */
export const isRules = (step: TraceStep): boolean => step.model === 'rules';

export function sumSteps(steps: readonly TraceStep[]): TurnTotals {
  const totals: TurnTotals = { modelCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, ms: 0 };
  for (const step of steps) {
    if (isModelCall(step)) totals.modelCalls += 1;
    totals.inputTokens += step.usage?.inputTokens ?? 0;
    totals.outputTokens += step.usage?.outputTokens ?? 0;
    totals.costUsd += step.costUsd ?? 0;
    totals.ms += step.ms;
  }
  return totals;
}

/** 畫面上的合計：有 turn-end 就用它回報的，沒有就用各步驟加起來的（partial）。 */
export function shownTotals(turn: TurnModel): { totals: TurnTotals; partial: boolean } {
  return turn.totals
    ? { totals: turn.totals, partial: false }
    : { totals: sumSteps(turn.steps), partial: true };
}

export type TotalField = keyof TurnTotals;
export interface Mismatch {
  field: TotalField;
  sum: number;
  total: number;
}

const FIELDS: TotalField[] = ['modelCalls', 'inputTokens', 'outputTokens', 'costUsd', 'ms'];

/** turn-end 的合計跟各步驟加起來核對，回傳對不上的欄位。 */
export function reconcile(turn: TurnModel): Mismatch[] {
  if (!turn.totals) return [];
  const sum = sumSteps(turn.steps);
  const out: Mismatch[] = [];
  for (const field of FIELDS) {
    const a = sum[field];
    const b = turn.totals[field];
    if (Math.abs(a - b) > 1e-9) out.push({ field, sum: a, total: b });
  }
  return out;
}

/** 把一串事件直接整理成一輪（測試和還原用）。 */
export const turnOf = (events: readonly AssistantEvent[]): TurnModel =>
  events.reduce(reduceTurn, emptyTurn());
