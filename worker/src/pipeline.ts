/**
 * Worker 裡的一輪對話：先查額度，再跑跟瀏覽器同一份 graph.ts（模型換成 OpenAI），
 * 然後整理記憶、把問法記進常見問題的候選清單、回報今天的額度。
 *
 * 每一次模型呼叫都先向帳本預留「這一次最壞會花多少」，回來以後照 API 回報的 token 結算。
 * 預留不下來就停：發一個 blocked 的 budget 步驟和 fallback 事件，瀏覽器接手跑沒接模型的版本。
 */
import enFaq from '../../src/content/en/faq.json';
import enKb from '../../src/content/en/assistant-kb.json';
import hansFaq from '../../src/content/zh-hans/faq.json';
import hansKb from '../../src/content/zh-hans/assistant-kb.json';
import hantFaq from '../../src/content/zh-hant/faq.json';
import hantKb from '../../src/content/zh-hant/assistant-kb.json';
import {
  finishTurn,
  isResume,
  openTrace,
  runGraph,
  type GraphResult,
  type LiveConfig,
  type Trace,
} from '../../src/lib/assistant/graph';
import { fragmentsOf, knowledgeOf, type Faq, type Kb, type Knowledge } from '../../src/lib/assistant/kb';
import { entryInput, RULES_MODEL } from '../../src/lib/assistant/mock-model';
import { costOf, estimateTokens, roundUsd, worstCaseUsd } from '../../src/lib/assistant/pricing';
import {
  COMPACT_PROMPT,
  ENTRY_PROMPT,
  EXIT_PROMPT,
  GUIDE_PROMPT,
  languageLine,
  SYSTEM_PROMPT,
  WANTS_PROMPT,
} from '../../src/lib/assistant/prompts';
import { toolDefs } from '../../src/lib/assistant/shop';
import { guideToolDefs } from '../../src/lib/assistant/site-kb';
import type {
  AssistantEvent,
  AssistantLocale,
  ChatMessage,
  ConversationState,
  ModelClient,
  ModelRequest,
  TurnInput,
} from '../../src/lib/assistant/types';
import {
  COMPACT_OVER_TOKENS,
  KEEP_TURNS,
  MAX_MODEL_CALLS,
  MAX_OUTPUT_TOKENS,
  tierOf,
  type Config,
} from './config';
import { maskPii } from './faq';
import type { BudgetView, Ledger } from './ledger';

const CONTENT: Record<AssistantLocale, [Kb, Faq]> = {
  'zh-hant': [hantKb as Kb, hantFaq as Faq],
  'zh-hans': [hansKb as Kb, hansFaq as Faq],
  en: [enKb as Kb, enFaq as Faq],
};
const knowledgeCache = new Map<AssistantLocale, Knowledge>();
export const knowledgeFor = (locale: AssistantLocale): Knowledge => {
  let knowledge = knowledgeCache.get(locale);
  if (!knowledge) {
    knowledge = knowledgeOf(locale, ...CONTENT[locale]);
    knowledgeCache.set(locale, knowledge);
  }
  return knowledge;
};

/** 書的 ALL_DOCS：出口的承諾檢查看的是繁體中文的原文。 */
const ALL_DOCS = fragmentsOf(hantKb as Kb)
  .map((f) => `【${f.name}】${f.text}`)
  .join('\n');

export const liveConfigOf = (locale: AssistantLocale, config: Config): LiveConfig => ({
  system: SYSTEM_PROMPT,
  guide: GUIDE_PROMPT,
  entry: ENTRY_PROMPT,
  exit: EXIT_PROMPT,
  wants: WANTS_PROMPT,
  language: languageLine(locale),
  shopTools: toolDefs(),
  guideTools: guideToolDefs(),
  allDocs: ALL_DOCS,
  costOf: (usage, kind) => costOf(usage, tierOf(kind, config).pricing),
});

/** 預留不下來：今天的額度不夠再呼叫一次模型。 */
export class BudgetExceeded extends Error {
  constructor(readonly view: BudgetView) {
    super('今天的額度用完了');
  }
}

/** 用帳本包住模型：先預留最壞的花費，回來照實際的 token 結算；出錯就把預留放掉。單價照這一次用的模型。 */
export const budgeted = (model: ModelClient, ledger: Ledger, config: Config): ModelClient => ({
  invoke: async (request) => {
    const maxOutputTokens = request.maxOutputTokens ?? MAX_OUTPUT_TOKENS[request.kind];
    const sized: ModelRequest = { ...request, maxOutputTokens };
    const { pricing } = tierOf(request.kind, config);
    const hold = await ledger.reserve(worstCaseUsd(sized, maxOutputTokens, pricing));
    if (!hold.ok) throw new BudgetExceeded(hold);
    try {
      const response = await model.invoke(sized);
      await ledger.settle(hold.id, costOf(response.usage, pricing));
      return response;
    } catch (error) {
      await ledger.settle(hold.id, 0);
      throw error;
    }
  },
});

export interface PipelineDeps {
  model: ModelClient;
  ledger: Ledger;
  config: Config;
  /** 量每一步花了幾毫秒。 */
  now?: () => number;
  clock?: () => number;
  signal?: AbortSignal;
}

const historyTokens = (state: ConversationState): number =>
  estimateTokens(state.summary ?? '') + state.messages.reduce((sum, m) => sum + estimateTokens(m.text), 0);

const transcript = (messages: ChatMessage[]): string =>
  messages.map((m) => `${m.from === 'reader' ? '顧客' : '客服'}：${m.text}`).join('\n');

/** 對話太長時，把較早的回合壓成一段摘要，最近幾個回合原樣留下。回傳新的狀態；不用整理就回原本的。 */
async function compact(
  state: ConversationState,
  model: ModelClient,
  trace: Trace,
  config: Config,
): Promise<ConversationState> {
  const tokensBefore = historyTokens(state);
  const readers = state.messages.flatMap((m, i) => (m.from === 'reader' ? [i] : []));
  if (tokensBefore <= COMPACT_OVER_TOKENS || readers.length <= KEEP_TURNS) return state;
  if (trace.totals.modelCalls >= MAX_MODEL_CALLS) return state; // 這一輪的名額用完了，下一輪再整理
  const cut = readers[readers.length - KEEP_TURNS] ?? 0;
  const older = state.messages.slice(0, cut);
  let next = state;
  await trace.step('compact', 'model', async () => {
    const body = `【先前的摘要】\n${state.summary || '（無）'}\n\n【較早的回合】\n${transcript(older)}`;
    const response = await model.invoke({
      kind: 'compact',
      system: COMPACT_PROMPT,
      messages: [{ role: 'user', content: body }],
    });
    const summary = response.text.trim();
    if (summary) next = { ...state, summary, messages: state.messages.slice(cut) };
    return {
      status: summary ? 'ok' : 'failed',
      usage: response.usage,
      costUsd: roundUsd(costOf(response.usage, tierOf('compact', config).pricing)),
      model: response.model,
      sections: [
        { key: 'rule', text: knowledgeFor('zh-hant').kb.rules.compact, lang: 'zh-Hant' },
        { key: 'system', text: COMPACT_PROMPT, tokens: estimateTokens(COMPACT_PROMPT), lang: 'zh-Hant' },
        { key: 'input', text: body, tokens: estimateTokens(body) },
        { key: 'summary', text: summary },
      ],
      data: {
        turnsBefore: readers.length,
        turnsKept: summary ? KEEP_TURNS : readers.length,
        tokensBefore,
        tokensAfter: historyTokens(next),
      },
    };
  });
  return next;
}

export async function runChat(
  input: TurnInput,
  deps: PipelineDeps,
  emit: (event: AssistantEvent) => void,
): Promise<void> {
  const { config, ledger } = deps;
  const knowledge = knowledgeFor(input.locale);
  const { rules } = knowledge.kb;
  const live = liveConfigOf(input.locale, config);
  const trace = openTrace(input, emit, deps.now);
  const resuming = isResume(input);
  const budgetEvent = (view: BudgetView): Extract<AssistantEvent, { type: 'budget' }> => ({
    type: 'budget',
    spentUsd: view.spentUsd,
    capUsd: view.capUsd,
    day: view.day,
  });

  // ---------- 額度：連入口那一次都預留不下來，這一輪就不接模型 ----------
  const first = worstCaseUsd(
    {
      kind: 'entry',
      system: live.entry,
      messages: [{ role: 'user', content: entryInput('shop', input.message) }],
    },
    MAX_OUTPUT_TOKENS.entry,
    tierOf('entry', config).pricing,
  );
  const before = await ledger.status();
  const enough = before.spentUsd + before.reservedUsd + first <= before.capUsd;
  const budgetStep = (view: BudgetView, ok: boolean) =>
    trace.step('budget', 'program', () => ({
      status: ok ? ('ok' as const) : ('blocked' as const),
      sections: [{ key: 'rule' as const, text: ok ? rules.budgetOk : rules.budgetBlocked }],
      data: { spentUsd: view.spentUsd, capUsd: view.capUsd, reservedUsd: roundUsd(first), day: view.day },
    }));
  const giveUp = async (view: BudgetView): Promise<void> => {
    await budgetStep(view, false);
    emit({ type: 'fallback', reason: 'budget' });
    emit(budgetEvent(view));
  };

  if (!resuming)
    emit({
      type: 'turn-start',
      turn: trace.turn,
      mode: enough ? 'live' : 'offline',
      model: enough ? config.model : RULES_MODEL,
    });
  if (!enough) return giveUp(before);
  // 回覆確認是同一輪的後半段，額度那一步前半段已經列過了
  if (!resuming) await budgetStep(before, true);

  // ---------- 跑狀態機 ----------
  const model = budgeted(deps.model, ledger, config);
  let result: GraphResult;
  try {
    result = await runGraph(
      input,
      {
        mode: 'live',
        model,
        knowledge,
        live,
        maxModelCalls: MAX_MODEL_CALLS,
        ...(deps.now ? { now: deps.now } : {}),
        ...(deps.clock ? { clock: deps.clock } : {}),
        ...(deps.signal ? { signal: deps.signal } : {}),
      },
      trace,
    );
    if (result.kind === 'aborted') return;

    if (result.kind === 'answer') {
      // ---------- 整理記憶 ----------
      result = { ...result, state: await compact(result.state, model, trace, config) };

      // ---------- 記錄：跟店裡或這本書有關、沒被擋下的問題，去掉個資後記進候選清單 ----------
      const { route, blocked } = result;
      const question = route === 'none' || blocked ? '' : maskPii(result.question);
      // 每個問題記一次，在發出 turn-end 的這一次、回答之前。走確認流程的問題，問法放在 pending.scratch 裡帶回來，
      // 讀者按了「確認」或「先不要」之後在這裡記
      await trace.step('log', 'program', async () => {
        if (question && route !== 'none')
          await ledger.record({ question, role: route, locale: input.locale });
        return {
          status: 'ok',
          sections: [
            {
              key: 'rule',
              text: blocked ? rules.logBlocked : route === 'none' ? rules.logNone : rules.logYes,
            },
          ],
          data: question ? { recorded: true, question } : { recorded: false },
        };
      });
    }
  } catch (error) {
    if (error instanceof BudgetExceeded) return giveUp(error.view);
    emit({ type: 'fallback', reason: 'error' });
    return;
  }
  finishTurn(trace, result, budgetEvent(await ledger.status()));
}
