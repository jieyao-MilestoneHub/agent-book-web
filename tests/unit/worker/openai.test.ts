/**
 * OpenAI Chat Completions 的請求與回應。欄位照 developers.openai.com 的文件（見 worker/src/openai.ts 開頭列的頁面）。
 * 這裡用假的 fetch，沒有真的呼叫 API。
 */
import { describe, expect, it, vi } from 'vitest';
import { toolDefs } from '../../../src/lib/assistant/tool-defs';
import type { ModelRequest } from '../../../src/lib/assistant/types';
import {
  createOpenAIModel,
  ModelError,
  OPENAI_URL,
  parseResponse,
  requestBody,
} from '../../../worker/src/openai';

const OPTIONS = { model: 'gpt-5.5-2026-04-23', reasoningEffort: 'low' };
const REQUEST: ModelRequest = {
  kind: 'agent',
  system: '你是晴衣選物的 AI 客服小晴。',
  messages: [
    { role: 'user', content: '我要退鞋子' },
    {
      role: 'assistant',
      content: '',
      toolCalls: [
        {
          id: 'call_1',
          name: 'check_return_eligibility',
          args: { order_number: 'QY2611110146', item: '鞋子' },
        },
      ],
    },
    { role: 'tool', content: '{"可以退": "可以"}', toolCallId: 'call_1' },
    { role: 'assistant', content: '可以退喔。' },
  ],
  tools: toolDefs(),
  maxOutputTokens: 1500,
};
const WIRE = {
  id: 'chatcmpl-1',
  object: 'chat.completion',
  model: 'gpt-5.5-2026-04-23',
  choices: [
    {
      index: 0,
      finish_reason: 'tool_calls',
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_9',
            type: 'function' as const,
            function: { name: 'get_order', arguments: '{"order_number":"QY2611110146"}' },
          },
        ],
      },
    },
  ],
  usage: {
    prompt_tokens: 2100,
    completion_tokens: 180,
    total_tokens: 2280,
    prompt_tokens_details: { cached_tokens: 1024, audio_tokens: 0 },
    completion_tokens_details: { reasoning_tokens: 64, audio_tokens: 0 },
  },
};

describe('送出去的請求', () => {
  const body = requestBody(REQUEST, OPTIONS);

  it('系統提示用 developer 角色放在第一則；輸出上限是 max_completion_tokens', () => {
    expect(body.model).toBe('gpt-5.5-2026-04-23');
    expect((body.messages as unknown[])[0]).toEqual({ role: 'developer', content: REQUEST.system });
    expect(body.max_completion_tokens).toBe(1500);
    expect(body.reasoning_effort).toBe('low');
  });

  it('不送已棄用或新模型會拒絕的參數', () => {
    for (const key of ['max_tokens', 'temperature', 'n', 'top_p', 'functions', 'function_call', 'stream'])
      expect(body).not.toHaveProperty(key);
  });

  it('工具呼叫與工具結果照文件的格式：arguments 是 JSON 字串，content 可以是 null', () => {
    expect((body.messages as unknown[]).slice(1)).toEqual([
      { role: 'user', content: '我要退鞋子' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: {
              name: 'check_return_eligibility',
              arguments: '{"order_number":"QY2611110146","item":"鞋子"}',
            },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: '{"可以退": "可以"}' },
      { role: 'assistant', content: '可以退喔。' },
    ]);
  });

  it('工具定義是 { type: function, function: { name, description, parameters } }', () => {
    const tools = body.tools as {
      type: string;
      function: { name: string; description: string; parameters: object };
    }[];
    expect(tools).toHaveLength(toolDefs().length);
    for (const tool of tools) {
      expect(tool.type).toBe('function');
      expect(tool.function.name).toMatch(/^[a-z_]{1,64}$/);
      expect(typeof tool.function.description).toBe('string');
      expect(tool.function.parameters).toMatchObject({ type: 'object' });
    }
    expect(body.tool_choice).toBe('auto');
  });

  it('沒有工具就不送 tools 和 tool_choice', () => {
    const plain = requestBody(
      { kind: 'entry', system: 's', messages: [{ role: 'user', content: 'x' }] },
      OPTIONS,
    );
    expect(plain).not.toHaveProperty('tools');
    expect(plain).not.toHaveProperty('tool_choice');
    expect(plain).not.toHaveProperty('max_completion_tokens');
  });
});

describe('讀回來的回應', () => {
  it('工具呼叫的參數從 JSON 字串解開；用量帶著推理與快取的 token', () => {
    expect(parseResponse(WIRE, 'fallback')).toEqual({
      text: '',
      toolCalls: [{ id: 'call_9', name: 'get_order', args: { order_number: 'QY2611110146' } }],
      usage: { inputTokens: 2100, outputTokens: 180, reasoningTokens: 64, cachedInputTokens: 1024 },
      model: 'gpt-5.5-2026-04-23',
    });
  });

  it('只有文字的回答；API 沒回報細項就不填', () => {
    const response = parseResponse(
      {
        choices: [{ message: { content: '滿 NT$990 免運。' } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      },
      'gpt-5.5',
    );
    expect(response).toEqual({
      text: '滿 NT$990 免運。',
      toolCalls: [],
      usage: { inputTokens: 10, outputTokens: 5 },
      model: 'gpt-5.5',
    });
  });

  it('模型給的參數不是合法的 JSON：當成沒有參數', () => {
    const broken = structuredClone(WIRE);
    const first = broken.choices[0]?.message.tool_calls[0];
    if (first) first.function.arguments = '{"order_number": ';
    expect(parseResponse(broken, 'x').toolCalls[0]?.args).toEqual({});
  });
});

describe('createOpenAIModel', () => {
  it('POST 到 Chat Completions，金鑰放在 Authorization', async () => {
    const fetchSpy = vi.fn(async () => Response.json(WIRE));
    const model = createOpenAIModel({
      ...OPTIONS,
      apiKey: 'sk-test',
      fetch: fetchSpy as unknown as typeof fetch,
    });
    const response = await model.invoke(REQUEST);
    expect(response.toolCalls[0]?.name).toBe('get_order');
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(OPENAI_URL);
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'content-type': 'application/json', authorization: 'Bearer sk-test' });
    expect(JSON.parse(String(init.body))).toEqual(JSON.parse(JSON.stringify(requestBody(REQUEST, OPTIONS))));
  });

  it('model 是函式時：照呼叫的種類決定送哪個模型，回應沒寫模型就用同一個', async () => {
    const sent: string[] = [];
    const fetchSpy = vi.fn(async (_url: string, init: RequestInit) => {
      sent.push((JSON.parse(String(init.body)) as { model: string }).model);
      return Response.json({ ...WIRE, model: undefined });
    });
    const model = createOpenAIModel({
      apiKey: 'sk-test',
      reasoningEffort: 'low',
      model: (kind) =>
        kind === 'entry' || kind === 'exit' ? 'gpt-5.4-mini-2026-03-17' : 'gpt-5.5-2026-04-23',
      fetch: fetchSpy as unknown as typeof fetch,
    });
    const served: string[] = [];
    for (const kind of ['entry', 'agent', 'exit', 'wants', 'compact'] as const)
      served.push((await model.invoke({ ...REQUEST, kind })).model);
    const expected = [
      'gpt-5.4-mini-2026-03-17',
      'gpt-5.5-2026-04-23',
      'gpt-5.4-mini-2026-03-17',
      'gpt-5.5-2026-04-23',
      'gpt-5.5-2026-04-23',
    ];
    expect(sent).toEqual(expected);
    expect(served).toEqual(expected);
  });

  it.each([
    ['回應不是 JSON（連線在中途斷掉）', 'not json'],
    ['回應沒有 usage', JSON.stringify({ ...WIRE, usage: undefined })],
    ['usage 裡的 token 數不是數字', JSON.stringify({ ...WIRE, usage: { prompt_tokens: 'many' } })],
    [
      'usage 裡的 token 數是負的',
      JSON.stringify({ ...WIRE, usage: { prompt_tokens: -5, completion_tokens: 1 } }),
    ],
  ])('HTTP 200 但%s：丟出 ModelError，不當成花了 0 元的成功呼叫', async (_name, body) => {
    const model = createOpenAIModel({
      ...OPTIONS,
      apiKey: 'sk-test',
      fetch: (async () => new Response(body, { status: 200 })) as unknown as typeof fetch,
    });
    const error = await model.invoke(REQUEST).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelError);
    expect(error).toMatchObject({ status: 200, code: 'bad-response' });
  });

  it.each([
    [
      429,
      { error: { message: 'Rate limit reached', type: 'rate_limit_error', code: 'rate_limit_exceeded' } },
      'rate_limit_exceeded',
    ],
    [
      401,
      { error: { message: 'Incorrect API key provided', type: 'invalid_request_error', code: null } },
      'invalid_request_error',
    ],
    [500, 'not json', 'error'],
  ] as const)('HTTP %i：丟出帶著狀態碼的 ModelError', async (status, payload, code) => {
    const fetchSpy = vi.fn(
      async () => new Response(typeof payload === 'string' ? payload : JSON.stringify(payload), { status }),
    );
    const model = createOpenAIModel({
      ...OPTIONS,
      apiKey: 'sk-test',
      fetch: fetchSpy as unknown as typeof fetch,
    });
    const error = await model.invoke(REQUEST).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelError);
    expect(error).toMatchObject({ status, code });
  });
});

describe('送給 OpenAI 的請求不帶讀者的識別資訊，並要求不保存（R17）', () => {
  const kinds = ['entry', 'agent', 'exit', 'wants', 'compact'] as const;

  it.each(kinds)('%s：明確送出 store: false', (kind) => {
    expect(requestBody({ ...REQUEST, kind }, OPTIONS)).toMatchObject({ store: false });
  });

  it('每一種呼叫送出去的欄位都在清單裡：沒有 user、safety_identifier、prompt_cache_key、metadata', () => {
    const allowed = [
      'max_completion_tokens',
      'messages',
      'model',
      'reasoning_effort',
      'store',
      'tool_choice',
      'tools',
    ];
    for (const kind of kinds)
      for (const key of Object.keys(requestBody({ ...REQUEST, kind }, OPTIONS)))
        expect(allowed, key).toContain(key);
  });
});
