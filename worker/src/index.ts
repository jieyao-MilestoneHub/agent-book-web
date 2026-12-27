/**
 * Worker 的路由：POST /chat（一行一個事件的 NDJSON）、GET /admin/faq（要管理金鑰）、OPTIONS（CORS 預檢）。
 * 模型、帳本、設定都從外面注入：正式環境在 entry.ts 接 OpenAI 和 Durable Object，測試接假的。
 */
import type { ModelClient } from '../../src/lib/assistant/types';
import { MAX_BODY_BYTES, type Config } from './config';
import type { Ledger } from './ledger';
import { runChat } from './pipeline';
import { configProblems } from './readiness';
import { eventStream, json, preflight } from './respond';
import { toHex } from './sign';
import { openEventStream } from './stream';
import { trustedInput } from './trust';
import { parseInput } from './validate';

export interface Services {
  config: Config;
  ledger: Ledger;
  /** 沒有設定 OpenAI 金鑰時是 undefined：/chat 只回一個 fallback 事件，瀏覽器自己跑沒接模型的版本。 */
  model?: ModelClient;
  adminToken?: string;
  /** 簽對話狀態用的金鑰（secret STATE_KEY）。沒有設定就不接模型：沒辦法分辨狀態是不是自己發出去的。 */
  stateKey?: string;
  now?: () => number;
  clock?: () => number;
}

const sha256 = async (text: string): Promise<string> =>
  toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

/** 比對管理金鑰：比雜湊，不讓比對的時間洩漏金鑰有幾個字對了。 */
const sameToken = async (given: string, expected: string): Promise<boolean> => {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

/**
 * Workers 執行環境給的第三個參數裡，這裡用到的那一個方法：回應送完或讀者斷線之後，
 * 交給它的工作還會跑完。帳本在預留時就已經記了最壞的金額，所以沒有它也不會少記；
 * 有了它，進行中的那一次呼叫才回得來結算，把多預留的退回，帳不會白白多記。
 */
export interface Background {
  waitUntil(work: Promise<unknown>): void;
}

export const createWorker = <E>(servicesOf: (env: E) => Services) => ({
  async fetch(request: Request, env: E, ctx?: Background): Promise<Response> {
    const services = servicesOf(env);
    const { config, ledger } = services;
    // 設定不合格（R2）：下面兩條路都關起來，不是放寬
    const isReady = configProblems({ ...services, allowedOrigins: config.allowedOrigins }).length === 0;
    const url = new URL(request.url);
    const origin = request.headers.get('origin') ?? '';
    const allowed = !!origin && config.allowedOrigins.includes(origin.replace(/\/+$/, ''));
    const cors: Record<string, string> = allowed
      ? { 'access-control-allow-origin': origin, vary: 'Origin' }
      : {};

    if (url.pathname === '/admin/faq' && request.method === 'GET') {
      const given = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1] ?? '';
      if (!isReady || !services.adminToken || !given || !(await sameToken(given, services.adminToken)))
        return json(401, { error: 'unauthorized' });
      return json(200, { items: await ledger.faq() });
    }

    if (url.pathname !== '/chat') return json(404, { error: 'not-found' });

    if (request.method === 'OPTIONS') return allowed ? preflight(cors) : json(403, { error: 'origin' });
    if (request.method !== 'POST') return json(405, { error: 'method' }, cors);
    if (!allowed) return json(403, { error: 'origin' });

    // 限流（R8）。IP 交給帳本算成當天的鍵，帳本不存 IP 本身
    const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
    if (!(await ledger.allow(ip))) return json(429, { error: 'rate-limited' }, cors);

    if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES)
      return json(413, { error: 'too-large' }, cors);
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json(413, { error: 'too-large' }, cors);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: 'json' }, cors);
    }
    const input = parseInput(body);
    if (typeof input === 'string') return json(400, { error: input }, cors);

    const { model, stateKey } = services;
    // 能不能接模型只在這裡判斷一次：設定合格，而且金鑰都有
    const live = isReady && model && stateKey ? { model, stateKey } : undefined;
    const nowMs = (services.clock ?? Date.now)();
    const trusted = live && (await trustedInput(input, live.stateKey, nowMs));
    // 每天的輪數在這一次確定會交給流程之後才算：格式不對（400）、沒接模型、簽章對不上的確認都不佔名額。
    // 回覆確認也算一輪，不然簽過的「等確認」可以一直重送
    if (trusted && !(await ledger.startTurn(ip))) return json(429, { error: 'rate-limited' }, cors);
    const events = openEventStream();
    const { emit } = events;
    const turn = (async () => {
      try {
        if (!live) return emit({ type: 'fallback', reason: 'unconfigured' });
        // 狀態的簽章對不上，這一次又只是在回覆確認：不接，瀏覽器用自己的狀態在本地接續。
        // 沒簽、偽造、過期對外都是同一個原因，不告訴呼叫的人是哪一種
        if (!trusted) return emit({ type: 'fallback', reason: 'unsigned' });
        await runChat(
          trusted.input,
          {
            ...live,
            ledger,
            config,
            // 連線中止或讀者不再讀回應，後面的步驟就不做了；進行中的那一次模型呼叫照樣回來結算
            signal: AbortSignal.any([request.signal, events.signal]),
            ...(services.now ? { now: services.now } : {}),
            ...(services.clock ? { clock: services.clock } : {}),
          },
          emit,
          { restarted: trusted.restarted },
        );
      } catch {
        emit({ type: 'fallback', reason: 'error' });
      } finally {
        // 上面有提早結束的路，回應串流一定要關，不然瀏覽器會一直等
        events.close();
      }
    })();
    ctx?.waitUntil(turn);
    return eventStream(events.body, cors);
  },
});
