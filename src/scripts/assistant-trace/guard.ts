/**
 * 事件進畫面之前的檢查。透視窗顯示的是最不受信任的內容：後端送來的每一行事件，
 * 可能缺欄位、型別不對，或帶著負數、NaN 想把合計改掉。這裡把外面來的資料當成 unknown，
 * 形狀和數字都對了才變成 AssistantEvent；不合格的整個退回，不進時間線，也不進合計。
 *
 * 列舉值（步驟的種類、狀態、段落的種類）不認得的也整個退回：出錯就關閉，不猜它該怎麼畫。
 * 代價是後端多一種步驟而這裡沒跟上時，那一步不會出現，只會算進「格式不對」的個數。
 *
 * 只檢查這條線會讀的欄位。role、answer、state（含狀態的簽章 sig）、confirm 的內容是視窗（UI 線）在讀，這裡只看 type；
 * turn-start 的 restarted 也是視窗在讀，這裡不看。
 * 文字的內容不檢查：不管裡面寫什麼，畫面都只用 textContent 放進去（R11）。
 * 配對：mount-trace.ts（每收到一個事件）和 view-ledger.ts（收到事件、還原對話時）呼叫；型別在 src/lib/assistant/types.ts。
 */
import type {
  Actor,
  AssistantEvent,
  FallbackReason,
  Mode,
  Passage,
  Route,
  BookSource,
  DetailSection,
  SectionKey,
  StepKind,
  StepStatus,
  ToolCall,
  TraceStep,
  TurnTotals,
  Usage,
} from '../../lib/assistant/types';

type Rec = Record<string, unknown>;
type Check = (value: unknown) => boolean;
/** 某一種步驟的 data、某一種事件，在契約裡的型別。 */
type DataOf<Kind extends StepKind> = Extract<TraceStep, { kind: Kind }>['data'];
type EventOf<Type extends AssistantEvent['type']> = Extract<AssistantEvent, { type: Type }>;

const isRec = (value: unknown): value is Rec =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText: Check = (value) => typeof value === 'string';
const isFlag: Check = (value) => typeof value === 'boolean';
/** 量出來的數字（毫秒、token、金額、次數）：有限，而且不是負的。 */
const isAmount: Check = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isScore: Check = (value) => typeof value === 'number' && Number.isFinite(value);
const oneOf =
  (...allowed: readonly unknown[]): Check =>
  (value) =>
    allowed.includes(value);
const optional =
  (check: Check): Check =>
  (value) =>
    value === undefined || check(value);
const listOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);
/**
 * 物件的每個列出來的欄位都通過檢查。沒列的欄位不看：畫面不會讀它。
 * 欄位名對著契約的型別（Target）：契約改了欄位名，這裡會編譯不過，不會悄悄漏檢查。
 */
const shape = <Target>(fields: { [Key in keyof Target]?: Check }): Check => {
  const entries = Object.entries(fields) as [string, Check][];
  return (value) => isRec(value) && entries.every(([key, check]) => check(value[key]));
};

/**
 * 契約裡的列舉值。寫成「每個值都要列到」的表：契約多一個值而這裡沒跟上，編譯器會報錯，
 * 不會等到畫面上把合格的事件當成格式不對。
 */
const among =
  <Value extends string>(table: Record<Value, true>): Check =>
  (value) =>
    typeof value === 'string' && Object.hasOwn(table, value);
const isActor = among<Actor>({ program: true, model: true });
const isStatus = among<StepStatus>({ ok: true, blocked: true, failed: true, waiting: true, declined: true });
const isKb = among<Passage['kb']>({ shop: true, site: true });
const isMode = among<Mode>({ live: true, offline: true });
const isRoute = among<Route>({ shop: true, guide: true, none: true });
const isReason = among<FallbackReason>({
  budget: true,
  unconfigured: true,
  unreachable: true,
  'rate-limited': true,
  unsigned: true,
  error: true,
});
const isSectionKey = among<SectionKey>({
  system: true,
  passages: true,
  history: true,
  tools: true,
  input: true,
  output: true,
  args: true,
  result: true,
  rule: true,
  ranking: true,
  tokens: true,
  summary: true,
});

const isUsage = shape<Usage>({
  inputTokens: isAmount,
  outputTokens: isAmount,
  reasoningTokens: optional(isAmount),
  cachedInputTokens: optional(isAmount),
});
const isSource = shape<BookSource>({ file: isText, symbol: isText });
const isSection = shape<DetailSection>({
  key: isSectionKey,
  text: isText,
  tokens: optional(isAmount),
  lang: optional(isText),
});
const isCall = shape<ToolCall>({ id: isText, name: isText, args: isRec });
const isPassage = shape<Passage>({
  name: isText,
  text: isText,
  rank: isAmount,
  score: isScore,
  kb: isKb,
  lang: optional(isText),
});

/** 每一種步驟的 data：畫面會讀的每個欄位都列在這裡。少一種步驟，編譯器會報錯。 */
const DATA: Record<StepKind, Check> = {
  budget: shape<DataOf<'budget'>>({
    spentUsd: isAmount,
    capUsd: isAmount,
    reservedUsd: isAmount,
    day: isText,
  }),
  entry: shape<DataOf<'entry'>>({ verdict: oneOf('pass', 'block'), route: isRoute, reason: isText }),
  retrieve: shape<DataOf<'retrieve'>>({
    query: isText,
    tokens: listOf(isText),
    kb: isKb,
    top: listOf(isPassage),
    ranking: listOf(shape<DataOf<'retrieve'>['ranking'][number]>({ name: isText, score: isScore })),
  }),
  think: shape<DataOf<'think'>>({ decision: oneOf('answer', 'tools'), toolCalls: listOf(isCall) }),
  tool: shape<DataOf<'tool'>>({ call: isCall, result: isText, write: isFlag }),
  confirm: shape<DataOf<'confirm'>>({ calls: listOf(isCall), approved: oneOf(true, false, null) }),
  'exit-links': shape<DataOf<'exit-links'>>({ removed: listOf(isText) }),
  'exit-promise': shape<DataOf<'exit-promise'>>({ verdict: oneOf('pass', 'handoff'), reason: isText }),
  stop: shape<DataOf<'stop'>>({ tool: isText, fails: isAmount }),
  handoff: shape<DataOf<'handoff'>>({
    reason: isText,
    replyBy: isText,
    summary: (value) => isRec(value) && Object.values(value).every(isText),
  }),
  compact: shape<DataOf<'compact'>>({
    turnsBefore: isAmount,
    turnsKept: isAmount,
    tokensBefore: isAmount,
    tokensAfter: isAmount,
  }),
  log: shape<DataOf<'log'>>({ recorded: isFlag, question: optional(isText) }),
};
const isKind: Check = (value) => typeof value === 'string' && Object.hasOwn(DATA, value);

const isStepBase = shape<TraceStep>({
  id: (value) => typeof value === 'string' && value !== '',
  turn: isAmount,
  kind: isKind,
  actor: isActor,
  status: isStatus,
  ms: isAmount,
  usage: optional(isUsage),
  costUsd: optional(isAmount),
  model: optional(isText),
  source: optional(isSource),
  sections: listOf(isSection),
});
const isStep: Check = (value) =>
  isStepBase(value) && isRec(value) && DATA[value['kind'] as StepKind](value['data']);

const isTotals = shape<TurnTotals>({
  modelCalls: isAmount,
  inputTokens: isAmount,
  outputTokens: isAmount,
  costUsd: isAmount,
  ms: isAmount,
});

/** 每一種事件怎麼檢查。只看 type 的四種，內容由視窗自己把關。 */
const EVENT: Record<AssistantEvent['type'], Check> = {
  // restarted 不列：那句固定文字是視窗在顯示，這條線不讀它。為了它退回整個 turn-start，這一輪反而會少了模式
  'turn-start': shape<EventOf<'turn-start'>>({ turn: isAmount, mode: isMode, model: optional(isText) }),
  fallback: shape<EventOf<'fallback'>>({ reason: isReason }),
  'step-start': shape<EventOf<'step-start'>>({
    id: isText,
    kind: isKind,
    actor: isActor,
    tool: optional(isText),
  }),
  step: shape<EventOf<'step'>>({ step: isStep }),
  budget: shape<EventOf<'budget'>>({ spentUsd: isAmount, capUsd: isAmount, day: isText }),
  'turn-end': shape<EventOf<'turn-end'>>({ turn: isAmount, totals: isTotals }),
  role: isRec,
  confirm: isRec,
  answer: isRec,
  state: isRec,
};

/** 合格就原樣回傳同一個物件；不合格回傳 undefined。 */
export function checkEvent(value: unknown): AssistantEvent | undefined {
  if (!isRec(value)) return undefined;
  const type = value['type'];
  if (typeof type !== 'string' || !Object.hasOwn(EVENT, type)) return undefined;
  return EVENT[type as AssistantEvent['type']](value) ? (value as AssistantEvent) : undefined;
}

/** 一串事件分成合格的和不合格的個數（還原對話時用）。 */
export function checkEvents(values: readonly unknown[]): { events: AssistantEvent[]; skipped: number } {
  const events: AssistantEvent[] = [];
  for (const value of values) {
    const event = checkEvent(value);
    if (event) events.push(event);
  }
  return { events, skipped: values.length - events.length };
}
