/**
 * OpenAI Chat Completions，用原生 fetch，不用 SDK。
 *
 * 請求與回應的欄位 2026-12-26 對照 developers.openai.com：
 *   /api/reference/resources/chat/subresources/completions/methods/create
 *     - 輸出上限是 max_completion_tokens（含推理 token）；max_tokens 已棄用，推理模型可能拒絕，不送。
 *     - 推理模型上 developer 訊息取代 system 訊息。
 *     - tools：{ type: 'function', function: { name, description, parameters } }。
 *     - 帶 tool_calls 的 assistant 訊息 content 可以是 null；工具結果是 { role: 'tool', tool_call_id, content }。
 *     - usage：prompt_tokens、completion_tokens、prompt_tokens_details.cached_tokens、
 *       completion_tokens_details.reasoning_tokens。
 *     - 不送 n（新模型連 1 都拒絕）、不送 temperature（用預設值）。
 *     - store（2026-12-27 查）：要不要把這一次的對話存起來供日後取回、蒸餾或評測。不送的話照專案的
 *       記錄設定走，所以這裡每一次都明確送 false（docs/assistant-security.md 的 R17）。文件裡沒有別的
 *       「不保存」參數；prompt_cache_retention 管的是提示快取，已棄用，不送。
 *     - user、safety_identifier、prompt_cache_key、metadata 可以帶使用者的識別資訊，一律不送。
 *   /api/docs/models/gpt-5.5：reasoning_effort 可以是 none、low、medium（預設）、high、xhigh；這裡明確送出。
 *   /api/docs/guides/error-codes：錯誤在 error.message／type／code；額度與限流都是 429。
 */
import type {
  ModelCallKind,
  ModelClient,
  ModelMessage,
  ModelRequest,
  ModelResponse,
  ToolCall,
} from '../../src/lib/assistant/types';

export const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';

export class ModelError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

interface WireToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
type WireMessage =
  | { role: 'developer' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

const wire = (m: ModelMessage): WireMessage => {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId ?? '', content: m.content };
  if (m.role === 'user') return { role: 'user', content: m.content };
  return m.toolCalls?.length
    ? {
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({
          id: c.id,
          type: 'function',
          function: { name: c.name, arguments: JSON.stringify(c.args) },
        })),
      }
    : { role: 'assistant', content: m.content };
};

const modelOf = (model: string | ((kind: ModelCallKind) => string), kind: ModelCallKind): string =>
  typeof model === 'string' ? model : model(kind);

export const requestBody = (
  request: ModelRequest,
  options: { model: string | ((kind: ModelCallKind) => string); reasoningEffort: string },
): Record<string, unknown> => ({
  model: modelOf(options.model, request.kind),
  messages: [
    { role: 'developer', content: request.system } satisfies WireMessage,
    ...request.messages.map(wire),
  ],
  ...(request.maxOutputTokens ? { max_completion_tokens: request.maxOutputTokens } : {}),
  reasoning_effort: options.reasoningEffort,
  // 這一次的對話不要存在 OpenAI 那一端
  store: false,
  ...(request.tools?.length ? { tools: request.tools, tool_choice: 'auto' } : {}),
});

interface WireResponse {
  model?: string;
  choices?: { message?: { content?: string | null; tool_calls?: WireToolCall[] | null } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number } | null;
    completion_tokens_details?: { reasoning_tokens?: number } | null;
  };
  error?: { message?: string; type?: string; code?: string | null };
}

/** 模型給的參數是一段 JSON 字串，不保證合法；壞掉就當成沒有參數，工具自己會回報缺了什麼。 */
const argsOf = (text: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(text || '{}');
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

export const parseResponse = (data: WireResponse, fallbackModel: string): ModelResponse => {
  const message = data.choices?.[0]?.message;
  const toolCalls: ToolCall[] = (message?.tool_calls ?? [])
    .filter((c) => c.type === 'function')
    .map((c) => ({ id: c.id, name: c.function.name, args: argsOf(c.function.arguments) }));
  const usage = data.usage ?? {};
  const reasoning = usage.completion_tokens_details?.reasoning_tokens;
  const cached = usage.prompt_tokens_details?.cached_tokens;
  return {
    text: message?.content ?? '',
    toolCalls,
    usage: {
      inputTokens: usage.prompt_tokens ?? 0,
      outputTokens: usage.completion_tokens ?? 0,
      ...(typeof reasoning === 'number' ? { reasoningTokens: reasoning } : {}),
      ...(typeof cached === 'number' ? { cachedInputTokens: cached } : {}),
    },
    model: data.model ?? fallbackModel,
  };
};

const isCount = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
/** 回應裡有沒有可以拿來算錢的用量。 */
const hasUsage = (data: WireResponse): boolean =>
  isCount(data.usage?.prompt_tokens) && isCount(data.usage?.completion_tokens);

export const createOpenAIModel = (options: {
  apiKey: string;
  /** 一個模型，或是照呼叫的種類決定用哪個模型。 */
  model: string | ((kind: ModelCallKind) => string);
  reasoningEffort: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}): ModelClient => ({
  invoke: async (request) => {
    const response = await (options.fetch ?? fetch)(OPENAI_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
      body: JSON.stringify(requestBody(request, options)),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    let data: WireResponse = {};
    let isJson = true;
    try {
      data = (await response.json()) as WireResponse;
    } catch {
      // 不是 JSON：下面照狀態碼回報
      isJson = false;
    }
    if (!response.ok || data.error)
      throw new ModelError(
        response.status,
        data.error?.code ?? data.error?.type ?? 'error',
        data.error?.message ?? `OpenAI 回了 ${response.status}`,
      );
    // 回了 200 卻讀不出內容或用量：這一次很可能已經計費，不能當成花了 0 元的成功呼叫。
    // 丟錯之後帳本會照預留的最壞金額記。
    if (!isJson || !hasUsage(data))
      throw new ModelError(response.status, 'bad-response', 'OpenAI 的回應缺少用量');
    return parseResponse(data, modelOf(options.model, request.kind));
  },
});
