/**
 * 跑一輪對話的進入點（agent 線）。
 *
 * 沒有 apiUrl：永遠在瀏覽器裡跑沒接模型的版本。
 * 有 apiUrl：POST 到 Worker 的 /chat，一行一個事件讀回來；連不上、被限流、出錯，或 Worker 說今天的額度用完了，
 * 就發一個寫明原因的 fallback 事件，這一輪改在瀏覽器裡跑沒接模型的版本。不丟例外。
 */
import type { CreateRunTurn, RunTurn } from './contract';
import { knowledgeOf, type Faq, type Kb } from './kb';
import { createOfflineTurn, type OfflineTurn } from './offline';
import type { AssistantEvent, AssistantLocale, FallbackReason, TurnInput } from './types';

/** 每個語系只載入自己那一份知識內容。 */
const loadContent = async (locale: AssistantLocale): Promise<[Kb, Faq]> => {
  const [kb, faq] =
    locale === 'en'
      ? await Promise.all([import('../../content/en/assistant-kb.json'), import('../../content/en/faq.json')])
      : locale === 'zh-hans'
        ? await Promise.all([
            import('../../content/zh-hans/assistant-kb.json'),
            import('../../content/zh-hans/faq.json'),
          ])
        : await Promise.all([
            import('../../content/zh-hant/assistant-kb.json'),
            import('../../content/zh-hant/faq.json'),
          ]);
  return [kb.default as Kb, faq.default as Faq];
};

const isEvent = (value: unknown): value is AssistantEvent =>
  !!value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string';

interface RemoteOutcome {
  /** 這一輪要不要改在瀏覽器裡跑，以及原因。Worker 自己發過 fallback 事件時 announced 是 true。 */
  fallback?: { reason: FallbackReason; announced: boolean };
  turnStarted: boolean;
  seq: number;
}

/** 連 Worker 跑一輪。事件原樣轉給畫面，同時記下走到第幾步，退回時編號才接得下去。 */
async function remoteTurn({
  apiUrl,
  input,
  onEvent,
  signal,
}: {
  apiUrl: string;
  input: TurnInput;
  onEvent: (event: AssistantEvent) => void;
  signal?: AbortSignal;
}): Promise<RemoteOutcome> {
  const out: RemoteOutcome = { turnStarted: false, seq: 0 };
  const fail = (reason: FallbackReason): RemoteOutcome => ({
    ...out,
    fallback: { reason, announced: false },
  });
  let response: Response;
  try {
    response = await fetch(`${apiUrl.replace(/\/+$/, '')}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
      ...(signal ? { signal } : {}),
    });
  } catch {
    return fail('unreachable');
  }
  if (response.status === 429) return fail('rate-limited');
  if (!response.ok || !response.body) return fail('error');

  let finished = false;
  let announced: FallbackReason | undefined;
  const take = (line: string): void => {
    if (!line.trim()) return;
    const event: unknown = JSON.parse(line);
    if (!isEvent(event)) throw new Error('不是事件');
    // 一輪只有一個 turn-start：Worker 發過了（不論 live 或 offline），退回時這裡就不再發
    if (event.type === 'turn-start') out.turnStarted = true;
    else if (event.type === 'step') out.seq = Math.max(out.seq, Number(event.step.id.split('-')[1]) || 0);
    else if (event.type === 'fallback') announced = event.reason;
    else if (event.type === 'state') finished = true;
    onEvent(event);
  };
  try {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = done ? '' : (lines.pop() ?? '');
      lines.forEach(take);
      if (done) break;
    }
  } catch {
    return announced ? { ...out, fallback: { reason: announced, announced: true } } : fail('error');
  }
  if (announced) return { ...out, fallback: { reason: announced, announced: true } };
  return finished ? out : fail('error');
}

export const createRunTurn: CreateRunTurn = async ({ locale, apiUrl }) => {
  let offline: OfflineTurn | undefined;
  try {
    offline = createOfflineTurn(knowledgeOf(locale, ...(await loadContent(locale))));
  } catch {
    // 知識內容載不進來：下面每一輪都只回報出錯
  }

  const runTurn: RunTurn = async (input, onEvent, options) => {
    const signal = options?.signal;
    const emit = (event: AssistantEvent): void => {
      if (!signal?.aborted) onEvent(event);
    };
    try {
      if (!offline) {
        emit({ type: 'fallback', reason: 'error' });
        return;
      }
      if (!apiUrl) {
        await offline(input, emit, { fallback: 'unconfigured', ...(signal ? { signal } : {}) });
        return;
      }
      const remote = await remoteTurn({ apiUrl, input, onEvent: emit, ...(signal ? { signal } : {}) });
      if (signal?.aborted || !remote.fallback) return;
      await offline(input, emit, {
        ...(signal ? { signal } : {}),
        ...(remote.fallback.announced ? {} : { fallback: remote.fallback.reason }),
        turnStarted: remote.turnStarted,
        seq: remote.seq,
      });
    } catch {
      emit({ type: 'fallback', reason: 'error' });
    }
  };
  return runTurn;
};
