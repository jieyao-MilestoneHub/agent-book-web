/**
 * 瀏覽器送來的內容，照白名單逐欄檢查（docs/assistant-security.md 的 R3）。
 *
 * 攻擊者可以不經過網站直接呼叫 /chat，送任何東西。這裡在做任何事之前先確認：每個物件只有列出來的欄位、
 * 字串不超過長度上限、陣列不超過筆數上限、列舉值逐一比對、後台資料是書的程式（backoffice.ts、shop.ts）會產生的格式。
 * 任何一項不合格，index.ts 回 400，不呼叫模型。簽章（sign.ts）是下一層：這裡只管「長得對不對」，
 * 不管「是不是 Worker 發出去的」。
 *
 * 寫法：每個欄位一個 Check（收 unknown、回對或不對），用 shape、list 這幾個組合起來，
 * 讀起來跟 types.ts 的型別一一對應。
 */
import { ORDERS } from '../../src/lib/assistant/orders';
import { WRITE_TOOLS } from '../../src/lib/assistant/tool-defs';
import type { Scratch } from '../../src/lib/assistant/scratch';
import type {
  AnswerAction,
  AssistantLocale,
  BackofficeState,
  ChatMessage,
  ConversationState,
  ModelMessage,
  Paper,
  Passage,
  PendingConfirm,
  Ticket,
  ToolCall,
  TurnInput,
  TurnTotals,
} from '../../src/lib/assistant/types';
import { MAX_BODY_BYTES, MAX_MESSAGE_CHARS, MAX_MODEL_CALLS, MAX_OUTPUT_TOKENS } from './config';

type Check = (value: unknown) => boolean;
/** T 裡選填的欄位名稱、必填的欄位名稱。 */
type OptionalKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? K : never }[keyof T] & string;
type RequiredKeys<T> = Exclude<keyof T, OptionalKeys<T>> & string;
type Confirm = NonNullable<TurnInput['confirm']>;

/** 一個輸出 token 最多算幾個字元。常見的是中文 1 個、英文 4 個；取 8 讓模型正常寫出來的回答一定放得進去。 */
const CHARS_PER_TOKEN = 8;
/** 模型寫的一段回答、一則工具結果最長幾個字元：回答的輸出上限換算成字元。 */
export const MAX_TEXT_CHARS = MAX_OUTPUT_TOKENS.agent * CHARS_PER_TOKEN;
/** 摘要最長幾個字元：整理記憶的輸出上限換算成字元。 */
export const MAX_SUMMARY_CHARS = MAX_OUTPUT_TOKENS.compact * CHARS_PER_TOKEN;
/** 最短的一則訊息 `{"from":"reader","text":""},` 佔的位元組數。 */
const MIN_MESSAGE_BYTES = 27;
/**
 * 對話紀錄最多幾則：請求上限裝得下的最多則數。真正在管的是請求的大小（R4）。
 * 不能設得比它小：沒接模型的回合不經過 Worker、也不整理記憶，短問題聊久了則數會一直長，
 * 則數超過就回 400 的話，那段對話就再也接不回模型。
 */
export const MAX_MESSAGES = Math.floor(MAX_BODY_BYTES / MIN_MESSAGE_BYTES);
/** 名稱、編號這一類短字串的長度上限。 */
const MAX_NAME_CHARS = 200;
/** 工具參數（模型寫的 JSON）序列化之後最長幾個字元。工具自己會檢查內容，這裡只管大小。 */
const MAX_ARGS_CHARS = 2000;
/** 一輪裡的清單（工具呼叫、訊息、紙上的原文）最多幾筆：一輪最多 6 次模型呼叫，每次的工具呼叫有限，取 60。 */
const MAX_TURN_ITEMS = 60;
/** 後台的單據、確認信、鑰匙最多幾筆。故事裡三筆訂單、五件商品，取 50。 */
export const MAX_BACKOFFICE_ITEMS = 50;
/** 一共九站，站號寫成兩位數以內。 */
const MAX_STATION = 99;
export const MAX_DONE_STATIONS = 20;
/** 回合數、步驟編號、token 數這一類計數的上限：只是擋住離譜的數字。 */
const MAX_COUNT = 1_000_000;

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const chars = (text: string): number => [...text].length;

const str =
  (maxChars: number, format?: RegExp): Check =>
  (v) =>
    typeof v === 'string' && chars(v) <= maxChars && (!format || format.test(v));
const int =
  (min: number, max: number): Check =>
  (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
/** 不是負數的有限數字（毫秒、金額、分數）。 */
const amount: Check = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const bool: Check = (v) => typeof v === 'boolean';
const oneOf =
  (...allowed: readonly unknown[]): Check =>
  (v) =>
    allowed.includes(v);
const list =
  (item: Check, maxItems: number): Check =>
  (v) =>
    Array.isArray(v) && v.length <= maxItems && v.every(item);
/** 固定長度、每一格各有規則的陣列。 */
const tuple =
  (...items: Check[]): Check =>
  (v) =>
    Array.isArray(v) && v.length === items.length && items.every((check, i) => check(v[i]));
/** 鍵不固定的物件：鍵和值各自檢查，筆數有上限。 */
const dict =
  (key: Check, value: Check, maxKeys: number): Check =>
  (v) =>
    isObject(v) &&
    Object.keys(v).length <= maxKeys &&
    Object.entries(v).every(([k, one]) => key(k) && value(one));
/**
 * 欄位固定的物件：必填的都要有，選填的可以沒有，沒列出來的欄位一律拒收。
 * T 是它對應的型別：型別多一個欄位、少一個欄位、必填改成選填，這裡沒有跟著改就編譯不過。
 */
const shape = <T>(
  required: Record<RequiredKeys<T>, Check>,
  ...[optional]: [OptionalKeys<T>] extends [never] ? [] : [Record<OptionalKeys<T>, Check>]
): Check => fields(required, optional ?? {});
const fields =
  (required: Record<string, Check>, optional: Record<string, Check>): Check =>
  (v) =>
    isObject(v) &&
    Object.keys(required).every((k) => Object.hasOwn(v, k) && required[k]?.(v[k])) &&
    // 用 hasOwn：「constructor」這種每個物件都繼承到的名字不算列出來的欄位
    Object.keys(v).every(
      (k) => Object.hasOwn(required, k) || (Object.hasOwn(optional, k) && optional[k]?.(v[k])),
    );
/** 內容不固定的物件（模型寫的工具參數）：只限制序列化之後的大小。 */
const smallObject: Check = (v) => isObject(v) && JSON.stringify(v).length <= MAX_ARGS_CHARS;

/** 寫成物件，少列一個語系就編譯不過。 */
const LOCALES = Object.keys({ 'zh-hant': 1, 'zh-hans': 1, en: 1 } satisfies Record<AssistantLocale, 1>);
const role = oneOf('shop', 'guide');
const name = str(MAX_NAME_CHARS);
const text = str(MAX_TEXT_CHARS);
const lang = str(20);
const count = int(0, MAX_COUNT);
/** 步驟編號：「第幾輪-第幾步」。 */
const stepId = str(20, /^\d{1,7}-\d{1,7}$/);

// ---------- 後台資料：只接受 backoffice.ts 和 shop.ts 會產生的格式 ----------
const ITEMS = [...new Set(Object.values(ORDERS).flatMap((order) => order.商品.map((item) => item.品項)))];
const item = oneOf(...ITEMS);
const ticketNo = str(8, /^[RX]\d{7}$/);
const orderNo = str(12, /^QY\d{10}$/);
/** 「11 月 14 日」，會員中心自己建的那一張後面多「（會員中心）」。 */
const createdOn = str(20, /^\d{1,2} 月 \d{1,2} 日(?:（會員中心）)?$/);
const isoDate = str(10, /^\d{4}-\d{2}-\d{2}$/);
const size = str(6, /^\d{1,3} 號$/);
/** 庫存的鍵：「品項|尺寸」。 */
const stockKey: Check = (v) => {
  const [what, which, ...rest] = typeof v === 'string' ? v.split('|') : [];
  return item(what) && /^\d{1,3}$/.test(which ?? '') && rest.length === 0;
};
/** 鑰匙：寫入工具的名稱加上它的對象，例如「return|QY2611110146|鞋子」。 */
const idempotencyKey = str(
  60,
  /^(?:cancel\|[RX]\d{7}|return\|QY\d{10}\|[^|]{1,10}|exchange\|QY\d{10}\|[^|]{1,10}\|\d{1,3})$/,
);
const email = str(100, /^(?:[\w.+-]+@[\w-]+(?:\.[\w-]+)+)?$/);

const ticket = shape<Ticket>(
  {
    單號: ticketNo,
    類型: oneOf('退貨', '換貨'),
    訂單: orderNo,
    品項: item,
    狀態: oneOf('進行中', '已取消'),
    建立: createdOn,
  },
  { 換成: size },
);
const backoffice = shape<BackofficeState>({
  today: isoDate,
  tickets: list(ticket, MAX_BACKOFFICE_ITEMS),
  stock: dict(stockKey, int(0, 1000), MAX_BACKOFFICE_ITEMS),
  emails: list(
    shape<BackofficeState['emails'][number]>({ 單號: ticketNo, 收件人: email }),
    MAX_BACKOFFICE_ITEMS,
  ),
  keys: dict(idempotencyKey, text, MAX_BACKOFFICE_ITEMS),
});

// ---------- 等確認時交給瀏覽器保管的進度（scratch.ts 的 Scratch） ----------
const toolCall = shape<ToolCall>({ id: name, name, args: smallObject });
const writeCall = shape<ToolCall>({ id: name, name: oneOf(...WRITE_TOOLS), args: smallObject });
const modelMessage = shape<ModelMessage>(
  { role: oneOf('user', 'assistant', 'tool'), content: text },
  { toolCalls: list(toolCall, MAX_TURN_ITEMS), toolCallId: name },
);
const passage = shape<Passage>(
  { name, text, rank: int(1, 1000), score: amount, kb: oneOf('shop', 'site') },
  { lang },
);
const paper = shape<Paper>({ kind: oneOf('doc', 'tool'), title: name, text }, { lang });
const totals = shape<TurnTotals>({
  modelCalls: count,
  inputTokens: count,
  outputTokens: count,
  costUsd: amount,
  ms: amount,
});
const scratch = shape<Scratch>({
  v: oneOf(1),
  route: oneOf('shop', 'guide', 'none'),
  question: text,
  passages: list(passage, MAX_TURN_ITEMS),
  msgs: list(modelMessage, MAX_TURN_ITEMS),
  fails: dict(name, count, MAX_TURN_ITEMS),
  calls: list(tuple(name, smallObject, text), MAX_TURN_ITEMS),
  created: list(name, MAX_TURN_ITEMS),
  actions: list(
    shape<AnswerAction>({ type: oneOf('open-station'), num: int(0, MAX_STATION) }),
    MAX_TURN_ITEMS,
  ),
  papers: list(paper, MAX_TURN_ITEMS),
  modelCalls: int(0, MAX_MODEL_CALLS),
  seq: count,
  totals,
  stepId,
  stepTurn: count,
  waitFrom: amount,
});
const pending = shape<PendingConfirm>({
  id: str(40, /^confirm_\d{1,7}-\d{1,7}$/),
  calls: list(writeCall, MAX_TURN_ITEMS),
  scratch,
});

// ---------- 對話狀態與一輪的輸入 ----------
/** 讀者的一則跟這一輪的訊息同一個字數上限；小晴的一則是模型寫的回答。 */
const readerMessage = shape<ChatMessage>({ from: oneOf('reader'), text: str(MAX_MESSAGE_CHARS) }, { role });
const assistantMessage = shape<ChatMessage>({ from: oneOf('assistant'), text }, { role });
const chatMessage: Check = (v) => readerMessage(v) || assistantMessage(v);
const state = shape<ConversationState>(
  { v: oneOf(1), role, messages: list(chatMessage, MAX_MESSAGES), backoffice, turn: count },
  {
    summary: str(MAX_SUMMARY_CHARS),
    pending,
    handoff: text,
    // 「到期時間.十六進位的簽章」；對不對由 sign.ts 驗，這裡只管它是一段短字串
    sig: str(100),
  },
);
const confirm = shape<Confirm>({ id: str(40), approved: bool });
const doneStations = list(int(0, MAX_STATION), MAX_DONE_STATIONS);
const TOP_LEVEL = new Set(['locale', 'message', 'confirm', 'state', 'doneStations']);

// 驗過之後才有型別（docs/code-style.md 四之 2）
const isLocale = (v: unknown): v is AssistantLocale => oneOf(...LOCALES)(v);
const isState = (v: unknown): v is ConversationState => state(v);
const isConfirm = (v: unknown): v is Confirm => confirm(v);
const isDoneStations = (v: unknown): v is number[] => doneStations(v);

/** 檢查瀏覽器送來的內容是不是一輪的輸入。回字串就是錯在哪裡（固定的代碼，不帶內容）。 */
export const parseInput = (body: unknown): TurnInput | string => {
  if (!isObject(body) || !Object.keys(body).every((k) => TOP_LEVEL.has(k))) return 'body';
  const { locale, message, confirm: reply, state: sent, doneStations: done } = body;
  if (!isLocale(locale)) return 'locale';
  if (typeof message !== 'string') return 'message';
  if (chars(message) > MAX_MESSAGE_CHARS) return 'message-too-long';
  if (!isState(sent)) return 'state';
  if (reply !== undefined && !isConfirm(reply)) return 'confirm';
  if (done !== undefined && !isDoneStations(done)) return 'done-stations';
  if (!reply && !message.trim()) return 'message';
  return {
    locale,
    message,
    state: sent,
    ...(reply ? { confirm: reply } : {}),
    ...(done ? { doneStations: done } : {}),
  };
};
