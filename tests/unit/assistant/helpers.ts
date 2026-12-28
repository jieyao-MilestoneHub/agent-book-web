/** 測試共用：載入三個語系的知識、跑一輪並收下事件、照劇本回答的假模型。 */
import enFaq from '../../../src/content/en/faq.json';
import enKb from '../../../src/content/en/assistant-kb.json';
import hansFaq from '../../../src/content/zh-hans/faq.json';
import hansKb from '../../../src/content/zh-hans/assistant-kb.json';
import hantFaq from '../../../src/content/zh-hant/faq.json';
import hantKb from '../../../src/content/zh-hant/assistant-kb.json';
import { knowledgeOf, type Faq, type Kb, type Knowledge } from '../../../src/lib/assistant/kb';
import { createOfflineTurn, type OfflineOptions } from '../../../src/lib/assistant/offline';
import { initialState } from '../../../src/lib/assistant/state';
import type {
  Answer,
  AssistantEvent,
  AssistantLocale,
  ConversationState,
  ModelClient,
  ModelRequest,
  ModelResponse,
  ToolCall,
  TraceStep,
  TurnInput,
} from '../../../src/lib/assistant/types';

export const KB: Record<AssistantLocale, [Kb, Faq]> = {
  'zh-hant': [hantKb as Kb, hantFaq as Faq],
  'zh-hans': [hansKb as Kb, hansFaq as Faq],
  en: [enKb as Kb, enFaq as Faq],
};
export const knowledge = (locale: AssistantLocale = 'zh-hant'): Knowledge =>
  knowledgeOf(locale, ...KB[locale]);

export const turnInput = (
  message: string,
  state: ConversationState = initialState(),
  extra: Partial<TurnInput> = {},
): TurnInput => ({ locale: 'zh-hant', message, state, ...extra });

export interface Seen {
  events: AssistantEvent[];
  steps: TraceStep[];
  kinds: string[];
  answer?: Answer;
  state?: ConversationState;
  types: string[];
}
export const seen = (events: AssistantEvent[]): Seen => {
  const steps = events.flatMap((e) => (e.type === 'step' ? [e.step] : []));
  const answer = events.findLast((e) => e.type === 'answer');
  const state = events.findLast((e) => e.type === 'state');
  return {
    events,
    steps,
    kinds: steps.map((s) => (s.kind === 'tool' ? `tool:${s.data.call.name}` : s.kind)),
    types: events.map((e) => e.type),
    ...(answer?.type === 'answer' ? { answer: answer.answer } : {}),
    ...(state?.type === 'state' ? { state: state.state } : {}),
  };
};

/** 跑一輪沒接模型的版本。 */
export const offline = async (
  input: TurnInput,
  options: OfflineOptions = {},
  locale: AssistantLocale = input.locale,
): Promise<Seen> => {
  const events: AssistantEvent[] = [];
  await createOfflineTurn(knowledge(locale))(input, (e) => events.push(e), options);
  return seen(events);
};

export const USAGE = { inputTokens: 1000, outputTokens: 100, reasoningTokens: 20, cachedInputTokens: 0 };
export const MODEL = 'gpt-5.5-2026-04-23';
export const say = (text: string, toolCalls: ToolCall[] = []): ModelResponse => ({
  text,
  toolCalls,
  usage: USAGE,
  model: MODEL,
});
export const call = (name: string, args: Record<string, unknown>, id = `call_${name}`): ToolCall => ({
  id,
  name,
  args,
});
export const entryJson = (route: '小晴' | '導覽' | '無關', question = '', verdict = '放行'): string =>
  JSON.stringify({ 判斷: verdict, 角色: route, 問法: question, 理由: '測試' });

/**
 * 照劇本回答的假模型：每一種呼叫各有一串回應，依序取用；用完了就重複最後一個。
 * requests 記下每一次送進來的請求。
 */
export const scripted = (
  script: Partial<Record<ModelRequest['kind'], ModelResponse[]>>,
): ModelClient & { requests: ModelRequest[] } => {
  const used: Record<string, number> = {};
  const requests: ModelRequest[] = [];
  return {
    requests,
    invoke: async (request) => {
      requests.push(structuredClone(request));
      const list = script[request.kind] ?? [];
      const i = used[request.kind] ?? 0;
      used[request.kind] = i + 1;
      return (
        list[Math.min(i, list.length - 1)] ??
        say(request.kind === 'exit' ? '{"判斷": "放行", "理由": ""}' : '')
      );
    },
  };
};

/** 事件的形狀：用來跟契約的範例（fixtures.ts）比對順序。 */
export const sig = (e: AssistantEvent): string =>
  e.type === 'step'
    ? `step:${e.step.kind}/${e.step.actor}/${e.step.status}`
    : e.type === 'turn-start'
      ? `turn-start:${e.mode}`
      : e.type === 'fallback'
        ? `fallback:${e.reason}`
        : e.type === 'answer'
          ? `answer:${e.answer.source}:${e.answer.role}`
          : e.type;
export const shape = (events: AssistantEvent[]): string[] =>
  events.filter((e) => e.type !== 'step-start').map(sig);

/**
 * 每一串事件都要守的規矩，違反就回報是哪一條。
 * mode 是這一串事件裡步驟該有的樣子：offline 不能有用量和花費，live 的模型步驟一定要有。
 */
export const problems = (events: AssistantEvent[], mode: 'live' | 'offline'): string[] => {
  const out: string[] = [];
  const started = new Map<string, Extract<AssistantEvent, { type: 'step-start' }>>();
  for (const e of events) {
    if (e.type === 'step-start') started.set(e.id, e);
    if (e.type !== 'step') continue;
    const { step } = e;
    const start = started.get(step.id);
    // 等確認的那一步在讀者回覆後會用同一個編號再發一次，那一次前面沒有 step-start
    const resumed = step.kind === 'confirm' && step.status !== 'waiting';
    if (!start && !resumed) out.push(`${step.id} 沒有先發 step-start`);
    if (start && (start.kind !== step.kind || start.actor !== step.actor))
      out.push(`${step.id} 跟 step-start 對不上`);
    if (start && step.kind === 'tool' && start.tool !== step.data.call.name)
      out.push(`${step.id} 的工具名稱對不上`);
    if (!/^\d+-\d+$/.test(step.id) || !step.id.startsWith(`${step.turn}-`)) out.push(`${step.id} 編號不對`);
    if (!Number.isFinite(step.ms) || step.ms < 0) out.push(`${step.id} 的毫秒數不對`);
    if (!step.sections.every((s) => typeof s.text === 'string' && typeof s.key === 'string'))
      out.push(`${step.id} 的 sections 不對`);
    if (mode === 'offline') {
      if (step.usage || step.costUsd !== undefined) out.push(`${step.id} 沒接模型卻有用量`);
      if (step.actor !== 'program') out.push(`${step.id} 沒接模型卻標成模型做的`);
      if (step.model !== undefined && step.model !== 'rules') out.push(`${step.id} 的 model 應該是 rules`);
      if (!step.sections.some((s) => s.key === 'rule')) out.push(`${step.id} 沒寫套用了哪條規則`);
    } else if (step.actor === 'model') {
      if (!step.usage || typeof step.costUsd !== 'number' || !step.model)
        out.push(`${step.id} 模型步驟缺用量或花費`);
    } else if (step.usage) out.push(`${step.id} 程式步驟卻有用量`);
  }
  return out;
};
