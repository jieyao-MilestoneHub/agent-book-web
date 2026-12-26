/**
 * 三條開發線之間的函式簽章與畫面上的掛載點。只在整合分支上修改。
 *
 *   agent 線   提供 CreateRunTurn（瀏覽器內、連 Worker 兩種走法）
 *   trace 線   提供 CreateTraceKit（每則回答下方的收據列與過程、視窗底部的花費列）
 *   UIUX 線    提供 CreatePanel（視窗外殼）與 InitLauncher（三個入口），並在指定的位置留容器給 trace 線
 */
import type { AssistantEvent, AssistantLocale, ConversationState, TurnInput } from './types';

/** 跑一輪對話。事件照發生的順序交給 onEvent；Promise 在 turn-end 或 confirm 之後完成。不丟例外：出錯時發 fallback。 */
export type RunTurn = (
  input: TurnInput,
  onEvent: (event: AssistantEvent) => void,
  options?: { signal?: AbortSignal },
) => Promise<void>;

/** 一則回答下方的透視窗。把這一輪的事件原樣餵進去。 */
export interface TraceView {
  push(event: AssistantEvent): void;
  /** 這一輪結束（或被中斷）：停掉計時，定住數字。 */
  finish(): void;
}

/** 視窗底部的花費列：這段對話的合計、今天全站的額度、下載完整紀錄。 */
export interface LedgerView {
  /** 整段對話的每一個事件都餵進來。 */
  push(event: AssistantEvent): void;
  /** 重新整理頁面後，用存下來的事件還原。 */
  restore(events: AssistantEvent[]): void;
}

export type MountTrace = (container: HTMLElement) => TraceView;
export type MountLedger = (container: HTMLElement) => LedgerView;

export interface PanelDeps {
  locale: AssistantLocale;
  runTurn: RunTurn;
  mountTrace: MountTrace;
  mountLedger: MountLedger;
  initialState: () => ConversationState;
  /** 讀者走完的站號。 */
  doneStations: () => number[];
  /**
   * 這個網站有沒有設定後端。false 時讀者打的字不會離開瀏覽器，
   * 輸入框上方的資料說明要照實寫，不能說會送到後端和 OpenAI。
   */
  sendsOut: boolean;
}

export interface PanelHandle {
  /** 打開視窗。prefill 是讀者選取的那句話，放進輸入框，不自動送出。 */
  open(prefill?: string): void;
  close(): void;
  readonly isOpen: boolean;
}

/**
 * 三條線各自交付的進入點。檔案位置和匯出名稱固定，整合分支的 assistant-boot.ts 照這裡載入：
 *
 *   src/scripts/assistant-panel.ts     export const createPanel: CreatePanel        （UIUX 線）
 *   src/scripts/assistant-launcher.ts  export const initLauncher: InitLauncher      （UIUX 線）
 *   src/scripts/assistant-trace.ts     export const createTraceKit: CreateTraceKit  （trace 線）
 *   src/lib/assistant/run.ts           export const createRunTurn: CreateRunTurn    （agent 線）
 *
 * 每條線自己載入自己的字串檔（src/content/<語系>/assistant*.json），所以都是 async。
 */
export type CreatePanel = (host: HTMLElement, deps: PanelDeps) => Promise<PanelHandle>;
export type CreateTraceKit = (
  locale: AssistantLocale,
) => Promise<{ mountTrace: MountTrace; mountLedger: MountLedger }>;
/** apiUrl 沒給就只走瀏覽器內的版本；給了就先連 Worker，連不上或額度用完再退回。 */
export type CreateRunTurn = (options: { locale: AssistantLocale; apiUrl?: string }) => Promise<RunTurn>;
/** 三個入口（選字、泡泡角、/ 鍵）。open 由整合分支提供，第一次呼叫時才載入視窗。 */
export type InitLauncher = (open: (prefill?: string) => void) => void;

/**
 * 畫面上的掛載點。三條線和 e2e 測試都用這些屬性找元素，不要用 class。
 */
export const SEL = {
  /** Assistant.astro 輸出的最外層，沒有 JavaScript 時是 hidden。 */
  root: '[data-assistant]',
  /** 右緣的泡泡角（固定入口）。 */
  launcher: '[data-assistant-open]',
  /** 選取文字後冒出來的「拿這句問小晴」。 */
  askSelection: '[data-assistant-ask]',
  /** 視窗本體。打開時 data-open="true"。 */
  panel: '[data-assistant-panel]',
  close: '[data-assistant-close]',
  /** 現在的角色，值寫在 data-role（shop／guide）。 */
  role: '[data-assistant-role]',
  /** 現在的模式，值寫在 data-mode（live／offline）。 */
  mode: '[data-assistant-mode]',
  input: '[data-assistant-input]',
  send: '[data-assistant-send]',
  /** 建議問題的按鈕。 */
  suggestion: '[data-assistant-suggestion]',
  /** 讀者的一句話。 */
  ask: '[data-assistant-reader]',
  /** 一則回答（泡泡加紙），data-source 是回答的來源。 */
  answer: '[data-assistant-answer]',
  /** 每則回答下方留給 trace 線的容器。 */
  trace: '[data-assistant-trace]',
  /** 視窗底部留給 trace 線的容器。 */
  ledger: '[data-assistant-ledger]',
  confirmYes: '[data-assistant-confirm="yes"]',
  confirmNo: '[data-assistant-confirm="no"]',
} as const;

/** 對話紀錄存在 sessionStorage 的鍵：關掉分頁就清掉。 */
export const SESSION_KEY = 'agentmap:assistant';

/**
 * e2e 建置（PUBLIC_ASSISTANT_E2E=1）時，網址帶 ?af=<範例名稱> 會改用 fixtures.ts 的範例串流，
 * 再帶 &afd=<毫秒> 可以在每個事件之間停一下，用來測「回答還在產生」的畫面。
 */
export const FIXTURE_PARAM = 'af';
export const FIXTURE_DELAY_PARAM = 'afd';
/**
 * e2e 建置時，網址帶 ?aapi=<同源路徑> 會把那個路徑當成後端網址。
 * 測試用 page.route 在那裡回假串流，走的是跟正式網站同一條「連 Worker」的路，不會連到任何外部網域。
 */
export const E2E_API_PARAM = 'aapi';
