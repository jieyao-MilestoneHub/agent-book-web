/**
 * Worker 測試共用的環境：一個接著假模型和記憶體帳本的 Worker，時鐘可以自己撥。
 * 沒有真的呼叫任何 API；金鑰都是測試用的假值。
 */
import { costOf, GPT_5_5_PRICING } from '../../../src/lib/assistant/pricing';
import { DEMO_ORDER } from '../../../src/lib/assistant/state';
import type {
  AssistantEvent,
  ConversationState,
  ModelClient,
  PendingConfirm,
  TurnInput,
} from '../../../src/lib/assistant/types';
import { configOf, type Env } from '../../../worker/src/config';
import { createWorker } from '../../../worker/src/index';
import { createMemoryStore, localLedger, openBooks, type Ledger } from '../../../worker/src/ledger';
import { signState } from '../../../worker/src/sign';
import { call, entryJson, offline, say, scripted, seen, turnInput, USAGE } from '../assistant/helpers';

export const ORIGIN = 'https://agentmap.example';
/** 測試用的假金鑰，不是真的。 */
export const STATE_KEY = 's'.repeat(32);
export const ADMIN_TOKEN = 'a'.repeat(32);
/** 測試裡的讀者從這個 IP 來（文件範例用的網段）。 */
export const CLIENT_IP = '203.0.113.7';
/** 入口、出口檢查換成比較便宜的模型時的設定。 */
export const MINI = 'gpt-5.4-mini-2026-03-17';
export const MINI_PRICING = { inputPerM: 0.75, cachedInputPerM: 0.075, outputPerM: 4.5 };
export const CHECKS_ENV = {
  OPENAI_MODEL_CHECKS: MINI,
  PRICE_CHECKS_INPUT_PER_M: '0.75',
  PRICE_CHECKS_CACHED_INPUT_PER_M: '0.075',
  PRICE_CHECKS_OUTPUT_PER_M: '4.5',
};
/** 2026-12-26 12:00（台北）。 */
export const NOON = Date.UTC(2026, 11, 26, 4);
/** 假模型每一次呼叫回報的用量，照 gpt-5.5 的單價算是多少錢。 */
export const CALL_USD = costOf(USAGE, GPT_5_5_PRICING);

/** 一本記憶體帳本，時鐘可以自己撥。 */
export const ledgerWith = (options: { capUsd?: number; ratePerMinute?: number } = {}) => {
  const clock = { t: NOON };
  const store = createMemoryStore();
  const books = openBooks(store, {
    capUsd: options.capUsd ?? 1,
    ratePerMinute: options.ratePerMinute ?? 100,
    now: () => clock.t,
  });
  return { clock, store, books, ...books, ledger: localLedger(books) };
};

/** 每一次呼叫都失敗的模型；calls 是被呼叫了幾次。 */
export const failingModel = (error: Error = new Error('boom')): ModelClient & { calls: number } => {
  const model = {
    calls: 0,
    invoke: async (): Promise<never> => {
      model.calls += 1;
      return Promise.reject(error);
    },
  };
  return model;
};

export type PendingState = ConversationState & { pending: PendingConfirm };

/** 攻擊者讀得到原始碼：在自己的電腦跑沒接模型的版本，就拿得到一份形狀完全正確的「等確認」狀態。 */
export const pendingFromOwnMachine = async (): Promise<PendingState> => {
  const { state } = await offline(turnInput(RETURN_ASK));
  if (!state?.pending) throw new Error('沒接模型的版本應該停在等確認');
  return { ...state, pending: state.pending };
};

/** 用測試的金鑰簽章，等於「這份狀態是 Worker 發出去的」。用來單獨測簽章後面的那幾層防護。 */
export const signedByWorker = <S extends ConversationState>(state: S, nowMs: number = NOON): Promise<S> =>
  signState(state, STATE_KEY, nowMs) as Promise<S>;

/** 把狀態裡的 scratch 換掉幾個欄位。 */
export const forgeScratch = (state: PendingState, fields: Record<string, unknown>): PendingState => ({
  ...state,
  pending: { ...state.pending, scratch: { ...(state.pending.scratch as object), ...fields } },
});

export interface SetupOptions {
  /** null 是沒有設定金鑰的 Worker。 */
  model?: ModelClient | null;
  capUsd?: number;
  ratePerMinute?: number;
  adminToken?: string | null;
  /** null 是沒有設定簽章金鑰的 Worker。 */
  stateKey?: string | null;
  wrapLedger?: (ledger: Ledger) => Ledger;
  /** wrangler.toml 的 ALLOWED_ORIGIN；沒給就是測試的網站加上本機。 */
  allowedOrigin?: string;
  env?: Env;
}

export const setup = (options: SetupOptions = {}) => {
  const config = configOf({
    ...options.env,
    ALLOWED_ORIGIN: options.allowedOrigin ?? `${ORIGIN}, http://localhost:4321`,
    DAILY_BUDGET_USD: String(options.capUsd ?? 1),
    RATE_PER_MINUTE: String(options.ratePerMinute ?? 100),
  });
  const { clock, store, core, ledger: base } = ledgerWith(config);
  const ledger = options.wrapLedger ? options.wrapLedger(base) : base;
  const worker = createWorker(() => ({
    config,
    ledger,
    ...(options.model === null ? {} : { model: options.model ?? scripted({}) }),
    ...(options.adminToken === null ? {} : { adminToken: options.adminToken ?? ADMIN_TOKEN }),
    ...(options.stateKey === null ? {} : { stateKey: options.stateKey ?? STATE_KEY }),
    clock: () => clock.t,
  }));
  /** Worker 交給 ctx.waitUntil 的工作：讀者斷線之後，測試等這些跑完再看帳本。 */
  const background: Promise<unknown>[] = [];
  const ctx = { waitUntil: (work: Promise<unknown>) => void background.push(work) };
  const request = (path: string, init: RequestInit = {}) =>
    worker.fetch(new Request(`https://w.example${path}`, init), {}, ctx);
  const chatInit = (input: unknown, headers: Record<string, string> = {}): RequestInit => ({
    method: 'POST',
    headers: {
      origin: ORIGIN,
      'content-type': 'application/json',
      'cf-connecting-ip': CLIENT_IP,
      ...headers,
    },
    body: typeof input === 'string' ? input : JSON.stringify(input),
  });
  const post = async (input: TurnInput | unknown, headers: Record<string, string> = {}) => {
    const response = await request('/chat', chatInit(input, headers));
    const text = await response.text();
    const events =
      response.status === 200
        ? text
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line) as AssistantEvent)
        : [];
    return { response, text, ...seen(events) };
  };
  return { clock, store, core, worker, request, chatInit, post, background };
};

export const SHIPPING_REPLY = '單筆訂單滿 NT$990 免運，未滿收 NT$80。下午 3 點前下單，當天出貨。';
export const shippingModel = () =>
  scripted({ entry: [say(entryJson('小晴', '運費怎麼算？'))], agent: [say(SHIPPING_REPLY)] });
export const RETURN_ASK = `我要退 ${DEMO_ORDER} 的鞋子。`;
export const CHECK = call('check_return_eligibility', { order_number: DEMO_ORDER, item: '鞋子' });
export const CREATE = call('create_return', { order_number: DEMO_ORDER, item: '鞋子' });
export const returnModel = () =>
  scripted({
    entry: [say(entryJson('小晴', '鞋子可以退嗎？'))],
    agent: [say('', [CHECK]), say('', [CREATE]), say('退貨單已經建立了。')],
  });
