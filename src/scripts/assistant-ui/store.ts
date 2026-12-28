/**
 * 對話存在 sessionStorage：換頁還在，關掉分頁就清掉。
 * 每一輪存讀者的那句話、這一輪收到的全部事件、讀者對確認的回答。
 */
import { SESSION_KEY } from '../../lib/assistant/contract';
import type {
  AssistantEvent,
  ConversationState,
  FallbackReason,
  Mode,
  Role,
} from '../../lib/assistant/types';

export interface SavedTurn {
  ask: string;
  events: AssistantEvent[];
  /** 確認的編號 → 讀者按了確認（true）或先不要（false）。 */
  decisions: Record<string, boolean>;
}

export interface Saved {
  v: 1;
  state: ConversationState;
  turns: SavedTurn[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * 視窗直接拿來畫的值，只能是認得的這幾個。
 * 寫成「每一個值都要列到」的表：契約多了一個值而這裡沒跟上，編譯就不過。
 * 少列一個的後果是帶那個值的對話換頁後被當成壞掉的存檔，整段不見。
 */
const among = <Value extends string>(table: Record<Value, true>): readonly unknown[] => Object.keys(table);
const ROLES = among<Role>({ shop: true, guide: true });
const MODES = among<Mode>({ live: true, offline: true });
const REASONS = among<FallbackReason>({
  budget: true,
  unconfigured: true,
  unreachable: true,
  'rate-limited': true,
  unsigned: true,
  error: true,
});

/** 型別一樣、同樣是（或不是）陣列、同樣是（或不是）空的。 */
const like = (value: unknown, sample: unknown): boolean =>
  typeof value === typeof sample &&
  Array.isArray(value) === Array.isArray(sample) &&
  (value === null) === (sample === null);

/**
 * 全新的狀態有的欄位都在、型別一樣，往下再看一層（後台的每一個欄位），角色是認得的。
 * 更裡面的值這裡不檢查：對話流程拿到不對的值會自己退回，不會把它當真。
 */
const isState = (value: unknown, fresh: ConversationState): value is ConversationState =>
  isRecord(value) &&
  value.v === fresh.v &&
  ROLES.includes(value.role) &&
  Object.entries(fresh).every(([key, sample]) => {
    const field = value[key];
    if (!like(field, sample)) return false;
    return (
      !isRecord(sample) || !isRecord(field) || Object.entries(sample).every(([k, v]) => like(field[k], v))
    );
  });

/** 視窗自己會讀的欄位長得對不對。其他種類的事件只交給過程區塊和花費列，這裡不看。 */
const isDrawable = (event: Record<string, unknown>, fresh: ConversationState): boolean => {
  switch (event.type) {
    case 'turn-start':
      return MODES.includes(event.mode);
    case 'fallback':
      return REASONS.includes(event.reason);
    case 'role':
      return ROLES.includes(event.role);
    case 'state':
      return isState(event.state, fresh);
    case 'answer':
      return isRecord(event.answer) && ROLES.includes(event.answer.role);
    case 'confirm':
      return typeof event.id === 'string' && Array.isArray(event.calls) && event.calls.length > 0;
    default:
      return true;
  }
};

const isTurn = (value: unknown, fresh: ConversationState): value is SavedTurn =>
  isRecord(value) &&
  typeof value.ask === 'string' &&
  Array.isArray(value.events) &&
  value.events.every(
    (event) => isRecord(event) && typeof event.type === 'string' && isDrawable(event, fresh),
  ) &&
  isRecord(value.decisions) &&
  Object.values(value.decisions).every((approved) => typeof approved === 'boolean');

/** 還沒回答的確認：存檔裡最多一個，而且就是狀態裡正在等的那一個。多出來的會把輸入框鎖住。 */
const pendingMatches = (state: ConversationState, turns: SavedTurn[]): boolean =>
  turns
    .flatMap((turn) =>
      turn.events.flatMap((e) => (e.type === 'confirm' && !(e.id in turn.decisions) ? [e.id] : [])),
    )
    .every((id, _, open) => open.length === 1 && state.pending?.id === id);

/**
 * 把存檔的文字變回對話。存檔在讀者的瀏覽器裡，可能是舊版留下的，也可能被改過：
 * 外層、狀態、視窗會讀的事件欄位，有一個對不上就當作沒有存檔。
 * 過程區塊和花費列讀的欄位這裡不檢查，還原時畫不出來會整段丟掉（restore.ts）。
 */
export function parseSaved(raw: string | null, fresh: ConversationState): Saved | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    // 不是 JSON：當作沒有存檔
    return null;
  }
  if (!isRecord(data) || data.v !== 1 || !isState(data.state, fresh)) return null;
  const { state, turns } = data;
  if (!Array.isArray(turns) || !turns.every((turn): turn is SavedTurn => isTurn(turn, fresh))) return null;
  return pendingMatches(state, turns) ? { v: 1, state, turns } : null;
}

/** fresh：全新的狀態，用來對照存檔裡的狀態長得對不對。 */
export function loadSaved(fresh: ConversationState): Saved | null {
  try {
    return parseSaved(sessionStorage.getItem(SESSION_KEY), fresh);
  } catch {
    // 瀏覽器不給讀 sessionStorage（例如關掉了網站資料）：當作沒有存檔
    return null;
  }
}

export function save(state: ConversationState, turns: SavedTurn[]): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ v: 1, state, turns } satisfies Saved));
  } catch {
    // 存不進去（空間滿了、瀏覽器不給存）：這一頁的對話照常，只是換頁後不會還原
  }
}
