/**
 * 瀏覽器的進入點 createRunTurn：沒有 apiUrl 永遠在本地跑；有 apiUrl 就連 Worker，
 * 連不上、被限流、出錯、Worker 說額度用完，都要發出寫明原因的 fallback 再改跑本地。不丟例外。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRunTurn } from '../../../src/lib/assistant/run';
import { initialState } from '../../../src/lib/assistant/state';
import type { AssistantEvent } from '../../../src/lib/assistant/types';
import { problems, seen, shape, turnInput } from './helpers';

const API = 'https://assistant.example';
const ndjson = (events: AssistantEvent[], status = 200): Response =>
  new Response(events.map((e) => `${JSON.stringify(e)}\n`).join(''), {
    status,
    headers: { 'content-type': 'application/x-ndjson' },
  });
const run = async (apiUrl: string | undefined, message = '運費多少？', signal?: AbortSignal) => {
  const runTurn = await createRunTurn({ locale: 'zh-hant', ...(apiUrl ? { apiUrl } : {}) });
  const events: AssistantEvent[] = [];
  await runTurn(turnInput(message), (e) => events.push(e), signal ? { signal } : undefined);
  return seen(events);
};
const OFFLINE_TAIL = [
  'step:entry/program/ok',
  'step:retrieve/program/ok',
  'step:think/program/ok',
  'answer:verbatim:shop',
  'state',
  'turn-end',
];

afterEach(() => vi.unstubAllGlobals());

describe('沒有設定後端', () => {
  it('不連網路，發 unconfigured，在本地跑完', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const result = await run(undefined);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(shape(result.events)).toEqual(['turn-start:offline', 'fallback:unconfigured', ...OFFLINE_TAIL]);
    expect(problems(result.events, 'offline')).toEqual([]);
    expect(result.answer?.papers[0]?.text).toContain('滿 NT$990 免運');
  });

  it.each(['zh-hans', 'en'] as const)('%s 載入自己那一份知識', async (locale) => {
    const runTurn = await createRunTurn({ locale });
    const events: AssistantEvent[] = [];
    await runTurn(
      { locale, message: locale === 'en' ? 'How much is shipping?' : '运费多少？', state: initialState() },
      (e) => events.push(e),
    );
    expect(seen(events).answer?.papers[0]?.title).toBe(
      locale === 'en' ? 'Shipping info: shipping' : '运费说明・运费',
    );
  });
});

describe('有後端', () => {
  it('POST 到 /chat，把 Worker 的事件原樣轉給畫面', async () => {
    const live: AssistantEvent[] = [
      { type: 'turn-start', turn: 1, mode: 'live', model: 'gpt-5.5-2026-04-23' },
      {
        type: 'answer',
        answer: { role: 'shop', source: 'live', text: '滿 NT$990 免運。', papers: [], actions: [] },
      },
      { type: 'state', state: { ...initialState(), turn: 1 } },
      {
        type: 'turn-end',
        turn: 1,
        totals: { modelCalls: 1, inputTokens: 1, outputTokens: 1, costUsd: 0.001, ms: 5 },
      },
    ];
    const fetchSpy = vi.fn(async () => ndjson(live));
    vi.stubGlobal('fetch', fetchSpy);
    const result = await run(`${API}/`);
    expect(result.events).toEqual(live);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API}/chat`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toMatchObject({
      locale: 'zh-hant',
      message: '運費多少？',
      state: { v: 1 },
    });
  });

  it.each([
    ['連不上', () => Promise.reject(new TypeError('failed to fetch')), 'unreachable'],
    ['被限流（429）', async () => new Response('{}', { status: 429 }), 'rate-limited'],
    ['伺服器出錯（500）', async () => new Response('oops', { status: 500 }), 'error'],
    ['來源不被允許（403）', async () => new Response('{}', { status: 403 }), 'error'],
    ['回來的不是事件', async () => new Response('<html>', { status: 200 }), 'error'],
    [
      '串流沒有走到 state 就斷了',
      async () => ndjson([{ type: 'turn-start', turn: 1, mode: 'live' }]),
      'error',
    ],
  ] as const)('%s：發出原因，改在本地跑完', async (_name, respond, reason) => {
    vi.stubGlobal('fetch', vi.fn(respond));
    const result = await run(API);
    const kinds = shape(result.events);
    expect(kinds).toContain(`fallback:${reason}`);
    expect(kinds.slice(-OFFLINE_TAIL.length)).toEqual(OFFLINE_TAIL);
    expect(kinds.filter((k) => k.startsWith('fallback'))).toHaveLength(1);
    // 一輪只有一個 turn-start，不論是 Worker 發的還是這裡發的
    expect(kinds.filter((k) => k.startsWith('turn-start'))).toHaveLength(1);
    expect(result.answer?.papers[0]?.text).toContain('滿 NT$990 免運');
  });

  it('Worker 說今天的額度用完了：不重發 turn-start 和 fallback，步驟編號接下去', async () => {
    const fromWorker: AssistantEvent[] = [
      { type: 'turn-start', turn: 1, mode: 'offline', model: 'rules' },
      { type: 'step-start', id: '1-1', kind: 'budget', actor: 'program' },
      {
        type: 'step',
        step: {
          id: '1-1',
          turn: 1,
          kind: 'budget',
          actor: 'program',
          status: 'blocked',
          ms: 2,
          sections: [{ key: 'rule', text: '額度用完了' }],
          data: { spentUsd: 1, capUsd: 1, reservedUsd: 0.02, day: '2026-12-26' },
        },
      },
      { type: 'fallback', reason: 'budget' },
      { type: 'budget', spentUsd: 1, capUsd: 1, day: '2026-12-26' },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ndjson(fromWorker)),
    );
    const result = await run(API);
    expect(shape(result.events)).toEqual([
      'turn-start:offline',
      'step:budget/program/blocked',
      'fallback:budget',
      'budget',
      ...OFFLINE_TAIL,
    ]);
    expect(result.steps.map((s) => s.id)).toEqual(['1-1', '1-2', '1-3', '1-4']);
  });

  it('Worker 沒設定金鑰：照它說的原因改跑本地', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ndjson([{ type: 'fallback', reason: 'unconfigured' }])),
    );
    const result = await run(API);
    expect(shape(result.events)).toEqual(['fallback:unconfigured', 'turn-start:offline', ...OFFLINE_TAIL]);
  });
});

describe('取消', () => {
  it('signal 已經取消：不再發任何事件，也不丟例外', async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
        return ndjson([]);
      }),
    );
    expect((await run(API, '運費多少？', controller.signal)).events).toEqual([]);
    expect((await run(undefined, '運費多少？', controller.signal)).events).toEqual([]);
  });

  it('signal 交給 fetch', async () => {
    const controller = new AbortController();
    const fetchSpy = vi.fn(async () => ndjson([{ type: 'fallback', reason: 'unconfigured' }]));
    vi.stubGlobal('fetch', fetchSpy);
    await run(API, '運費多少？', controller.signal);
    expect((fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1].signal).toBe(controller.signal);
  });
});
