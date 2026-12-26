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
  /** 跑到一半才退回沒接模型的版本：退回時已經回報了幾步。一開始就退回的沒有這一欄。 */
  stepsBeforeFallback?: number;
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
      return {
        ...base,
        fallback: event.reason,
        ...(base.steps.length > 0 ? { stepsBeforeFallback: base.steps.length } : {}),
      };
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

export type TotalField = keyof TurnTotals;
const FIELDS: TotalField[] = ['modelCalls', 'inputTokens', 'outputTokens', 'costUsd', 'ms'];
/** 模型用掉的量：次數、token、花費。時間不算在內，回報的時間照設計不含等確認的那一段。 */
const SPENT_FIELDS: TotalField[] = ['modelCalls', 'inputTokens', 'outputTokens', 'costUsd'];

/**
 * 跑到一半退回時，接手的那一段不知道退回之前花了多少：turn-end 回報的合計會漏掉前面接模型的步驟
 * （整段從零算起，或只接著確認之前的合計算）。所以有退回、而且回報的用量比各步驟加起來少，就算這種情況。
 * 沒有退回的一輪不適用：那種對不上要照實列出來，不能悄悄換成加起來的。
 */
export function tailOnly(turn: TurnModel): boolean {
  if (!turn.totals || !turn.stepsBeforeFallback) return false;
  const reported = turn.totals;
  const sum = sumSteps(turn.steps);
  return SPENT_FIELDS.some((field) => sum[field] - reported[field] > 1e-9);
}

export interface Shown {
  totals: TurnTotals;
  /** 還沒收到 turn-end，合計是目前各步驟加起來的。 */
  partial: boolean;
  /** 回報的合計漏了退回之前的步驟，這裡改用全部步驟加起來的。 */
  tailOnly?: true;
}

/**
 * 畫面上的合計：有 turn-end 就用它回報的，沒有就用各步驟加起來的（partial）。
 * 跑到一半退回、回報的合計漏了前面接模型的步驟時，用全部步驟加起來的，花費才不會少算。
 */
export function shownTotals(turn: TurnModel): Shown {
  if (!turn.totals) return { totals: sumSteps(turn.steps), partial: true };
  if (tailOnly(turn)) return { totals: sumSteps(turn.steps), partial: false, tailOnly: true };
  return { totals: turn.totals, partial: false };
}

export interface Mismatch {
  field: TotalField;
  sum: number;
  total: number;
}

/** turn-end 的合計跟各步驟加起來核對，回傳對不上的欄位。 */
export function reconcile(turn: TurnModel): Mismatch[] {
  if (!turn.totals || tailOnly(turn)) return [];
  const sum = sumSteps(turn.steps);
  const out: Mismatch[] = [];
  for (const field of FIELDS) {
    const a = sum[field];
    const b = turn.totals[field];
    if (Math.abs(a - b) > 1e-9) out.push({ field, sum: a, total: b });
  }
  return out;
}

/** 等讀者按確認花掉的時間。 */
export const waitMs = (steps: readonly TraceStep[]): number =>
  steps.reduce((a, s) => a + (s.kind === 'confirm' ? s.ms : 0), 0);

/** 整輪不到這麼久（毫秒），每一步的差別就畫不出來。 */
export const MIN_DRAWABLE_TURN_MS = 50;

/**
 * 整輪太短：不畫比例橫條。沒接模型時每一步只有 0 到幾毫秒，
 * 照比例放大會讓 1 毫秒的那一步佔滿整條，看起來像花了很久。
 */
export function isFlat(steps: readonly TraceStep[], totalMs: number): boolean {
  if (steps.length === 0) return false;
  return Math.max(totalMs, sumSteps(steps).ms) < MIN_DRAWABLE_TURN_MS;
}

/** 把一串事件直接整理成一輪（測試和還原用）。 */
export const turnOf = (events: readonly AssistantEvent[]): TurnModel =>
  events.reduce(reduceTurn, emptyTurn());

export interface Span {
  id: string;
  /** 這一步從這一輪的哪裡開始，0 到 1。 */
  start: number;
  /** 這一步佔這一輪多長，0 到 1。 */
  len: number;
}

/**
 * 瀑布圖：所有步驟共用一條時間軸。事件只帶每一步花了多久，沒有帶開始的時間；
 * 步驟是一個接一個跑的，所以起點是前面各步驟的毫秒數加起來。
 * 分母取「回傳的合計」和「各步驟加總」比較大的那個，橫條不會超出軸。minLen 讓極短的步驟也畫得出一個刻度。
 */
export function waterfall(steps: readonly TraceStep[], totalMs: number, minLen = 0): Span[] {
  const sum = steps.reduce((a, s) => a + Math.max(0, s.ms), 0);
  const whole = Math.max(totalMs, sum);
  let at = 0;
  return steps.map((step) => {
    const ms = Math.max(0, step.ms);
    const len = whole > 0 ? Math.max(ms / whole, minLen) : 0;
    const start = whole > 0 ? Math.min(at / whole, 1 - len) : 0;
    at += ms;
    return { id: step.id, start: Math.max(0, start), len: Math.min(1, len) };
  });
}

/** 瀑布圖上最短的橫條佔整條軸的比例：極短的步驟也看得到一個刻度。 */
export const MIN_BAR_SHARE = 0.008;

/** 這一輪已經不會再自己往下跑：結束了、停下來了，或正在等讀者按確認。這時才對整輪下結論。 */
export const isSettled = (phase: Phase): boolean => phase !== 'running' && phase !== 'idle';

export interface TimeBars {
  /** drawn 照比例畫；pending 還在跑、目前太短，先不畫也先不下結論；none 整輪太短，不畫，改成一句說明。 */
  state: 'drawn' | 'pending' | 'none';
  /** 每一步的橫條，用步驟的 id 查；不畫的時候是空的。 */
  spans: Map<string, Span>;
}

/** 這一輪的時間橫條：先決定畫不畫，要畫才算每一步的位置。 */
export function timeBars(turn: TurnModel): TimeBars {
  const totalMs = shownTotals(turn).totals.ms;
  if (isFlat(turn.steps, totalMs)) {
    return { state: isSettled(turn.phase) ? 'none' : 'pending', spans: new Map() };
  }
  const spans = waterfall(turn.steps, totalMs, MIN_BAR_SHARE);
  return { state: 'drawn', spans: new Map(spans.map((span) => [span.id, span])) };
}

export interface CostSegment {
  id: string;
  /** 這一步佔這一輪花費的比例，0 到 1。 */
  share: number;
}

/** 合計列的分段橫條：有花費的步驟各一段，照發生的順序。 */
export function costSegments(steps: readonly TraceStep[]): CostSegment[] {
  const paid = steps.filter((s) => (s.costUsd ?? 0) > 0);
  const sum = paid.reduce((a, s) => a + (s.costUsd ?? 0), 0);
  return paid.map((s) => ({ id: s.id, share: (s.costUsd ?? 0) / sum }));
}

/** 這一步是不是重試：同一個工具上一次執行失敗了。 */
export function isRetry(steps: readonly TraceStep[], index: number): boolean {
  const step = steps[index];
  if (step?.kind !== 'tool') return false;
  for (let i = index - 1; i >= 0; i -= 1) {
    const prev = steps[i];
    if (prev?.kind === 'tool' && prev.data.call.name === step.data.call.name) return prev.status === 'failed';
  }
  return false;
}
