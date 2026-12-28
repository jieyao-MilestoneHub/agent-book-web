/**
 * 智能客服的共用型別：瀏覽器內的版本、Worker、視窗、透視窗都用這一份。
 *
 * 這個檔案是三條開發線之間的契約，只在整合分支上修改。
 * 規則：事件只帶資料，不帶寫給讀者看的句子。畫面上的文字由透視窗依語系組出來；
 * 模型或程式產生的原文（系統提示、工具回傳、模型輸出）放在 sections 裡原樣帶出。
 */

export type AssistantLocale = 'zh-hant' | 'zh-hans' | 'en';

/** shop：晴衣選物客服小晴。guide：本書導覽。 */
export type Role = 'shop' | 'guide';
/** 分流的結果；none 是跟店裡和這本書都無關，不回答也不記錄。 */
export type Route = Role | 'none';

/** live：Worker 裡接了模型。offline：瀏覽器內照固定規則走，沒有呼叫模型。 */
export type Mode = 'live' | 'offline';
/**
 * 為什麼換成沒接模型的版本。unsigned：這段對話先前有一輪是沒接模型的，瀏覽器手上的狀態沒有後端的簽章，
 * 後端不接續它（docs/assistant-security.md 的 R5）；不是出錯，畫面要照實說。
 */
export type FallbackReason =
  'budget' | 'unconfigured' | 'unreachable' | 'rate-limited' | 'unsigned' | 'error';

/** 這一步是誰做的。全書在教的就是這件事，每一步都要標。 */
export type Actor = 'program' | 'model';

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  /** 包含在 outputTokens 裡的推理 token；API 沒回報就不填。 */
  reasoningTokens?: number;
  cachedInputTokens?: number;
}

/** 對應書稿 repo 裡的哪一段程式，例如 { file: 'ch_06/code/shop.py', symbol: 'run_tool' }。 */
export interface BookSource {
  file: string;
  symbol: string;
}

/** 找回來的一段文件。 */
export interface Passage {
  /** 片段名稱，例如「運費說明・運費」；本書導覽的知識用同樣的「來源・小標」格式。 */
  name: string;
  text: string;
  /** 從 1 開始的名次。 */
  rank: number;
  score: number;
  kb: 'shop' | 'site';
  /** 原文的語言跟頁面不同時標出來（BCP 47），畫面會加上 lang 屬性。 */
  lang?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

/** 第 2 層攤開的一段原文。key 決定畫面上的小標，文字不翻譯。 */
export type SectionKey =
  | 'system'
  | 'passages'
  | 'history'
  | 'tools'
  | 'input'
  | 'output'
  | 'args'
  | 'result'
  | 'rule'
  | 'ranking'
  | 'tokens'
  | 'summary';

export interface DetailSection {
  key: SectionKey;
  text: string;
  /** 這一段大約佔幾個 token（估計值，只有送進模型的段落才填）。 */
  tokens?: number;
  lang?: string;
}

export type StepStatus = 'ok' | 'blocked' | 'failed' | 'waiting' | 'declined';

interface StepBase {
  /** 這段對話裡不重複的編號，例如「3-2」（第 3 輪的第 2 步）。 */
  id: string;
  turn: number;
  actor: Actor;
  status: StepStatus;
  /** 這一步實際花的毫秒數。 */
  ms: number;
  /** 模型那幾步才有。 */
  usage?: Usage;
  costUsd?: number;
  /** API 回報的模型版本；offline 時是 'rules'。 */
  model?: string;
  source?: BookSource;
  /** 第 2 層的全部細節，照要顯示的順序排。 */
  sections: DetailSection[];
}

/** 額度檢查：今天已經花了多少、上限多少、這一輪預留多少。 */
export interface BudgetStep extends StepBase {
  kind: 'budget';
  data: { spentUsd: number; capUsd: number; reservedUsd: number; day: string };
}
/** 入口檢查與分流。 */
export interface EntryStep extends StepBase {
  kind: 'entry';
  data: { verdict: 'pass' | 'block'; route: Route; reason: string };
}
/** 找資料：放進 context 的前幾段，加上全部片段的排名。 */
export interface RetrieveStep extends StepBase {
  kind: 'retrieve';
  data: {
    query: string;
    tokens: string[];
    kb: 'shop' | 'site';
    top: Passage[];
    ranking: { name: string; score: number }[];
  };
}
/** 想下一步：模型決定回答，或決定要呼叫哪些工具。 */
export interface ThinkStep extends StepBase {
  kind: 'think';
  data: { decision: 'answer' | 'tools'; toolCalls: ToolCall[] };
}
/** 執行一個工具。 */
export interface ToolStep extends StepBase {
  kind: 'tool';
  data: { call: ToolCall; result: string; write: boolean };
}
/** 會改資料的工具先停下來，等讀者按確認。 */
export interface ConfirmStep extends StepBase {
  kind: 'confirm';
  data: { calls: ToolCall[]; approved: boolean | null };
}
/** 出口：程式拿掉外部連結。 */
export interface ExitLinksStep extends StepBase {
  kind: 'exit-links';
  data: { removed: string[] };
}
/** 出口：承諾檢查。 */
export interface ExitPromiseStep extends StepBase {
  kind: 'exit-promise';
  data: { verdict: 'pass' | 'handoff'; reason: string };
}
/** 同一個工具連續失敗，停下來。 */
export interface StopStep extends StepBase {
  kind: 'stop';
  data: { tool: string; fails: number };
}
/** 轉真人與交接摘要。 */
export interface HandoffStep extends StepBase {
  kind: 'handoff';
  data: { reason: string; replyBy: string; summary: Record<string, string> };
}
/** 整理記憶：把較早的回合壓成一段摘要。 */
export interface CompactStep extends StepBase {
  kind: 'compact';
  data: { turnsBefore: number; turnsKept: number; tokensBefore: number; tokensAfter: number };
}
/**
 * 記錄：跟本書有關的問題記進候選清單；無關的不記。
 * 只有接了模型時才有這一步。每個問題記一次，而且只在入口檢查真的跑過的那一次 runTurn 裡記，
 * 問句不取自瀏覽器送回來的狀態（docs/assistant-security.md 的 R16）。
 * 一般的問題：放在回答之前。走確認流程的問題：放在「等確認」那一步之前；
 * 讀者按了「確認」或「先不要」之後的那一段沒有這一步。
 */
export interface LogStep extends StepBase {
  kind: 'log';
  data: { recorded: boolean; question?: string };
}

export type TraceStep =
  | BudgetStep
  | EntryStep
  | RetrieveStep
  | ThinkStep
  | ToolStep
  | ConfirmStep
  | ExitLinksStep
  | ExitPromiseStep
  | StopStep
  | HandoffStep
  | CompactStep
  | LogStep;
export type StepKind = TraceStep['kind'];

/**
 * 回答的來源，畫面上用標籤分開（貢獻指南的真實性規則）：
 * live 現場生成；recorded 書裡實測的原話；verbatim 文件原文與工具回傳；fixed 書的程式裡寫死的固定回覆。
 */
export type AnswerSource = 'live' | 'recorded' | 'verbatim' | 'fixed';

/** 放在紙上的一段原文：一段文件，或一次工具回傳。 */
export interface Paper {
  kind: 'doc' | 'tool';
  title: string;
  text: string;
  lang?: string;
}

export type AnswerAction = { type: 'open-station'; num: number };

export interface Answer {
  role: Role;
  source: AnswerSource;
  /**
   * 泡泡裡的話。verbatim 而且沒有話可說時是空字串，只放 papers。
   * text、papers、actions 都是空的：沒接模型，這一句又跟店裡和這本書都對不上，沒有東西可以給。
   * 這時視窗不放泡泡（不替小晴編話），改放一行介面自己的說明。
   */
  text: string;
  papers: Paper[];
  actions: AnswerAction[];
  model?: string;
  lang?: string;
}

/** 後台的一張退換貨單（書的 Backoffice.tickets）。欄位名照書。 */
export interface Ticket {
  單號: string;
  類型: '退貨' | '換貨';
  訂單: string;
  品項: string;
  狀態: string;
  建立: string;
  換成?: string;
}

/** 後台的狀態。Worker 不保存，由瀏覽器每一輪帶上來。 */
export interface BackofficeState {
  /** 故事裡的今天，ISO 日期。 */
  today: string;
  tickets: Ticket[];
  /** 庫存，鍵是「品項|尺寸」。 */
  stock: Record<string, number>;
  emails: { 單號: string; 收件人: string }[];
  /** 同一把鑰匙重送時回上一次的結果。 */
  keys: Record<string, string>;
}

export interface ChatMessage {
  from: 'reader' | 'assistant';
  text: string;
  role?: Role;
}

/** 等讀者按確認時要帶回來的東西。scratch 只有產生它的那一方看得懂。 */
export interface PendingConfirm {
  id: string;
  calls: ToolCall[];
  scratch: unknown;
}

export interface ConversationState {
  v: 1;
  role: Role;
  messages: ChatMessage[];
  /**
   * 較早的回合壓成的摘要。整理記憶之後，較早的訊息會從 messages 拿掉；
   * 畫面要還原整段對話，得自己留一份收到的事件，不能靠 messages。
   */
  summary?: string;
  backoffice: BackofficeState;
  /** 有 pending 時，視窗要先讓讀者按「確認」或「先不要」，不能送新的一句。 */
  pending?: PendingConfirm;
  /** 已經轉給真人的原因；空的就是沒轉。 */
  handoff?: string;
  turn: number;
  /**
   * 後端對這份狀態的簽章（docs/assistant-security.md 的 R5）。只有接了模型時才有。
   * 視窗要把整份狀態原樣存起來、原樣送回，不能改寫或重組；簽章不對時後端會從新的一句開始。
   */
  sig?: string;
}

export interface TurnInput {
  locale: AssistantLocale;
  /** 讀者這一句話。回覆確認時留空。 */
  message: string;
  /** 回覆上一輪的確認。 */
  confirm?: { id: string; approved: boolean };
  state: ConversationState;
  /** 讀者走完的站號，本書導覽用。 */
  doneStations?: number[];
}

export interface TurnTotals {
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  ms: number;
}

/**
 * 一輪對話裡依序發出的事件。Worker 用 NDJSON 一行一個傳回來。
 *
 * 一輪只有一個 turn-start（回覆確認的那一段不再發）。跑到一半才退回沒接模型的版本時，
 * 只發 fallback，不再發第二個 turn-start：fallback 之後，這一輪剩下的步驟都是 offline，
 * 步驟編號接著往下，先前接模型跑過的步驟照樣留在過程裡。
 */
export type AssistantEvent =
  /**
   * restarted：只有後端會發。瀏覽器送來的狀態裡有先前的對話，但沒有有效的簽章（先前有一輪沒接模型），
   * 後端把這一句當成新對話的第一句：先前的對話、摘要和後台資料都沒有帶給模型（docs/assistant-security.md 的 R5）。
   * 視窗要在這一輪上方用固定文字照實說明，不讓模型自己解釋。全新的對話不帶這個欄位。
   */
  | { type: 'turn-start'; turn: number; mode: Mode; model?: string; restarted?: true }
  /** 換成沒接模型的版本，以及為什麼。 */
  | { type: 'fallback'; reason: FallbackReason }
  /** 一步開始了：收據列用來顯示「現在走到哪一步」。 */
  | { type: 'step-start'; id: string; kind: StepKind; actor: Actor; tool?: string }
  | { type: 'step'; step: TraceStep }
  | { type: 'role'; role: Role; previous: Role }
  /** 請讀者確認；這一輪到此為止，等下一次帶 confirm 的 runTurn。 */
  | { type: 'confirm'; id: string; calls: ToolCall[] }
  | { type: 'answer'; answer: Answer }
  | { type: 'budget'; spentUsd: number; capUsd: number; day: string }
  | { type: 'state'; state: ConversationState }
  | { type: 'turn-end'; turn: number; totals: TurnTotals };

/** 模型的介面：Worker 裡是 OpenAI，瀏覽器內和測試裡是假模型。 */
export type ModelCallKind = 'entry' | 'agent' | 'exit' | 'wants' | 'compact';

export interface ModelMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
}

export interface ToolDef {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ModelRequest {
  kind: ModelCallKind;
  system: string;
  messages: ModelMessage[];
  tools?: ToolDef[];
  maxOutputTokens?: number;
}

export interface ModelResponse {
  text: string;
  toolCalls: ToolCall[];
  usage: Usage;
  model: string;
}

export interface ModelClient {
  invoke(request: ModelRequest): Promise<ModelResponse>;
}
