/**
 * 等讀者按確認時，這一輪做到一半的進度。書用 LangGraph 的 checkpoint 存在伺服器；這裡的 Worker 不保存狀態，
 * 所以把進度放進 pending.scratch 交給瀏覽器，下一次帶回來接著跑。
 * 瀏覽器帶回來的內容不能直接相信：Worker 先照 Scratch 逐欄驗證（worker/src/validate.ts），再驗簽章。
 */
import type { CallRecord } from './guards';
import { Trace, zeroTotals } from './turn-trace';
import type {
  AnswerAction,
  AssistantEvent,
  ModelMessage,
  Paper,
  Passage,
  Role,
  Route,
  TurnInput,
  TurnTotals,
} from './types';

export interface Scratch {
  v: 1;
  route: Route;
  question: string;
  passages: Passage[];
  /** 這一輪顧客開口之後的模型訊息：小晴的工具呼叫、工具的結果。 */
  msgs: ModelMessage[];
  fails: Record<string, number>;
  calls: CallRecord[];
  created: string[];
  actions: AnswerAction[];
  papers: Paper[];
  modelCalls: number;
  seq: number;
  totals: TurnTotals;
  stepId: string;
  stepTurn: number;
  waitFrom: number;
}

/** 新的一輪從這份空白的進度開始。 */
export const newScratch = (role: Role, turn: number): Scratch => ({
  v: 1,
  route: role,
  question: '',
  passages: [],
  msgs: [],
  fails: {},
  calls: [],
  created: [],
  actions: [],
  papers: [],
  modelCalls: 0,
  seq: 0,
  totals: zeroTotals(),
  stepId: '',
  stepTurn: turn,
  waitFrom: 0,
});

export const isScratch = (value: unknown): value is Scratch => {
  const s = value as Partial<Scratch> | null;
  return (
    !!s &&
    typeof s === 'object' &&
    s.v === 1 &&
    Array.isArray(s.msgs) &&
    Array.isArray(s.calls) &&
    Array.isArray(s.passages) &&
    typeof s.totals === 'object' &&
    typeof s.stepId === 'string'
  );
};

/** 這一次 runTurn 是不是在回覆上一輪的確認。 */
export const isResume = (input: TurnInput): boolean =>
  !!input.state.pending &&
  input.confirm?.id === input.state.pending.id &&
  isScratch(input.state.pending.scratch);

/** 回覆確認時接著同一輪；其他時候是新的一輪。 */
export const turnOf = (input: TurnInput): number => input.state.turn + (isResume(input) ? 0 : 1);

/** 開這一輪的 Trace：回覆確認時，步驟編號和合計從上一段接下去。 */
export const openTrace = (
  input: TurnInput,
  emit: (event: AssistantEvent) => void,
  now?: () => number,
): Trace => {
  const trace = new Trace(turnOf(input), emit, now);
  const held = input.state.pending?.scratch;
  if (isResume(input) && isScratch(held)) {
    trace.seq = held.seq;
    trace.totals = { ...held.totals };
  }
  return trace;
};
