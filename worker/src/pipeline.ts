/**
 * Worker 裡的一輪對話：先查額度，再跑跟瀏覽器同一份 graph.ts（模型換成 OpenAI），
 * 然後整理記憶、把問法記進常見問題的候選清單（log.ts）、回報今天的額度。
 *
 * 每一次模型呼叫都先向帳本預留「這一次最壞會花多少」，回來以後照 API 回報的 token 結算。
 * 呼叫出錯或被中止，預留的金額不退，整筆留在帳上（出錯就算最貴）。
 * 預留不下來就停：發一個 blocked 的 budget 步驟和 fallback 事件，瀏覽器接手跑沒接模型的版本。
 */
import enFaq from '../../src/content/en/faq.json';
import enKb from '../../src/content/en/assistant-kb.json';
import hansFaq from '../../src/content/zh-hans/faq.json';
import hansKb from '../../src/content/zh-hans/assistant-kb.json';
import hantFaq from '../../src/content/zh-hant/faq.json';
import hantKb from '../../src/content/zh-hant/assistant-kb.json';
import { finishTurn, runGraph, type GraphResult } from '../../src/lib/assistant/graph';
import { isResume, openTrace } from '../../src/lib/assistant/scratch';
import type { LiveConfig } from '../../src/lib/assistant/turn';
import type { Trace } from '../../src/lib/assistant/turn-trace';
import { withoutBlocked } from '../../src/lib/assistant/history';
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
import { toolDefs } from '../../src/lib/assistant/tool-defs';
import { guideToolDefs } from '../../src/lib/assistant/site-kb';
import type {
  AssistantEvent,
  AssistantLocale,
  ChatMessage,
  ConversationState,
  ModelClient,
  ModelRequest,
} from '../../src/lib/assistant/types';
import {
  COMPACT_OVER_TOKENS,
  KEEP_TURNS,
  MAX_MODEL_CALLS,
  MAX_OUTPUT_TOKENS,
  tierOf,
  type Config,
} from './config';
import { pricingFor } from './billing';
import { logQuestion, type Asked } from './log';
import type { BudgetView, Ledger } from './ledger';
import { signState } from './sign';
import type { Trusted } from './trust';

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

/**
 * 一次模型呼叫花多少：照這一種呼叫和 API 回報的模型決定單價（billing.ts）。
 * 步驟上顯示的花費、帳本結算的金額都從這裡算，兩邊的數字才會一樣。
 */
const pricedBy =
  (config: Config): LiveConfig['costOf'] =>
  (usage, kind, reportedModel) =>
    costOf(usage, pricingFor(kind, reportedModel, config));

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
  costOf: pricedBy(config),
});

/** 預留不下來：今天的額度不夠再呼叫一次模型。 */
export class BudgetExceeded extends Error {
  constructor(readonly view: BudgetView) {
    super('今天的額度用完了');
  }
}

/**
 * 用帳本包住模型：先預留最壞的花費，回來照實際的 token 結算，多預留的退回。
 * 預留照這一種呼叫設定的單價；結算照回報的模型（billing.ts），回報的跟設定的不同就照比較貴的算。
 */
export const budgeted = (model: ModelClient, ledger: Ledger, config: Config): ModelClient => ({
  invoke: async (request) => {
    const maxOutputTokens = request.maxOutputTokens ?? MAX_OUTPUT_TOKENS[request.kind];
    const sized: ModelRequest = { ...request, maxOutputTokens };
    const { pricing } = tierOf(request.kind, config);
    const worstUsd = worstCaseUsd(sized, maxOutputTokens, pricing);
    const hold = await ledger.reserve(worstUsd);
    if (!hold.ok) throw new BudgetExceeded(hold);
    try {
      const response = await model.invoke(sized);
      await ledger.settle(hold.id, pricedBy(config)(response.usage, request.kind, response.model));
      return response;
    } catch (error) {
      // 出錯或被中止：請求可能已經送到 OpenAI 並且計費，預留的最壞金額不退。錢在預留時就記了，
      // 這裡照全額結算只是讓它馬上從「預留中」變成「已花」，回報給讀者的數字才是實話。
      // 結算本身失敗也沒關係（金額不變），所以吞掉，把原本的錯誤往外丟。
      await ledger.settle(hold.id, worstUsd).catch(() => undefined);
      throw error;
    }
  },
});

export interface PipelineDeps {
  model: ModelClient;
  ledger: Ledger;
  config: Config;
  /** 簽對話狀態用的金鑰。 */
  stateKey: string;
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
  { model, trace, config }: { model: ModelClient; trace: Trace; config: Config },
): Promise<ConversationState> {
  const tokensBefore = historyTokens(state);
  const readers = state.messages.flatMap((m, i) => (m.from === 'reader' ? [i] : []));
  if (tokensBefore <= COMPACT_OVER_TOKENS || readers.length <= KEEP_TURNS) return state;
  if (trace.totals.modelCalls >= MAX_MODEL_CALLS) return state; // 這一輪的名額用完了，下一輪再整理
  const cut = readers[readers.length - KEEP_TURNS] ?? 0;
  const older = state.messages.slice(0, cut);
  let next = state;
  await trace.step({ kind: 'compact', actor: 'model' }, async () => {
    const body = `【先前的摘要】\n${state.summary || '（無）'}\n\n【較早的回合】\n${transcript(withoutBlocked(older))}`;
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
      costUsd: roundUsd(pricedBy(config)(response.usage, 'compact', response.model)),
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

/**
 * 跑一輪。只收 trustedInput（trust.ts）驗過的輸入：狀態的簽章對得上，或已經換成一段新對話；
 * restarted 是這一句是不是因為簽章對不上而從頭開始。
 */
export async function runChat(
  { input, restarted }: Trusted,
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
    trace.step({ kind: 'budget', actor: 'program' }, () => ({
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
      // 額度不夠時這一輪由瀏覽器用自己手上的狀態接續，先前的對話還在，不算從頭開始
      ...(enough && restarted ? { restarted: true as const } : {}),
    });
  if (!enough) return giveUp(before);
  // 回覆確認是同一輪的後半段，額度那一步前半段已經列過了
  if (!resuming) await budgetStep(before, true);

  // ---------- 跑狀態機 ----------
  const model = budgeted(deps.model, ledger, config);
  /**
   * 記錄這一句問了什麼。只在入口檢查跑過的這一次請求裡記：
   * 回覆確認的那一次沒有跑入口檢查，手上的問法是瀏覽器送回來的，不能信，所以一律不記。
   * 一次請求只會走到下面兩個呼叫點的其中一個：要等確認就停在那裡，不會再走到回答。
   */
  const logAsked = async (asked: Asked): Promise<void> => {
    if (!resuming) await logQuestion({ trace, ledger, rules }, { ...asked, locale: input.locale });
  };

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
        // 要停下來等確認的那一輪，趁入口檢查的結果還在手上先記。回覆確認之後又要等第二次確認時
        // 這個接點也會被叫到，那時 logAsked 不記
        beforeConfirm: (asked) => logAsked({ ...asked, blocked: false }),
        ...(deps.now ? { now: deps.now } : {}),
        ...(deps.clock ? { clock: deps.clock } : {}),
        ...(deps.signal ? { signal: deps.signal } : {}),
      },
      trace,
    );
    if (result.kind === 'aborted') return;

    if (result.kind === 'answer') {
      // ---------- 整理記憶 ----------
      // 讀者已經斷線就不整理了：不為沒有人收的狀態多呼叫一次模型
      if (!deps.signal?.aborted)
        result = { ...result, state: await compact(result.state, { model, trace, config }) };

      await logAsked({ route: result.route, blocked: result.blocked, question: result.question });
    }
  } catch (error) {
    if (error instanceof BudgetExceeded) return giveUp(error.view);
    emit({ type: 'fallback', reason: 'error' });
    return;
  }
  // 回給瀏覽器的狀態一律簽章：下一次帶上來，簽章對得上才信裡面的對話紀錄和等確認
  const signed: GraphResult = {
    ...result,
    state: await signState(result.state, deps.stateKey, (deps.clock ?? Date.now)()),
  };
  finishTurn(trace, signed, budgetEvent(await ledger.status()));
}
