/** 把步驟的 kind 和 data 組成頁面語言的白話。純函式，沒有 DOM。 */
import type { ToolCall, TraceStep } from '../../lib/assistant/types';
import { count, millis, secs, usd, usdCap } from './format';
import { isModelCall, isRules, type Current } from './model';
import { fill, fillParts, lookup, type Part, type Strings } from './strings';

/** 工具名稱的白話說法；不認得的工具回原名，known 是 false（畫面用等寬字）。 */
export function toolLabel(S: Strings, name: string): { text: string; known: boolean } {
  const text = lookup(S.tool, name);
  return text === undefined ? { text: name, known: false } : { text, known: true };
}

const quoted = (S: Strings, text: string): string => `${S.unit.quoteOpen}${text}${S.unit.quoteClose}`;

const toolList = (S: Strings, calls: readonly ToolCall[]): string =>
  calls.map((c) => quoted(S, toolLabel(S, c.name).text)).join(S.unit.listSep);

/** 收據列進行中的那一句：現在是誰在做哪一步。 */
export function nowPhrase(S: Strings, current: Current | undefined): string {
  if (!current) return S.receipt.running;
  const subject = S.subject[current.actor];
  const tool = current.tool === undefined ? '' : toolLabel(S, current.tool).text;
  const template = S.now[current.kind];
  const text = fill(template, { who: subject, tool });
  return current.kind === 'tool' && !tool ? text.replace(/[：:]\s*$/, '') : text;
}

export interface StepText {
  title: string;
  /** 結果那一句；文件名稱這類原文是分開的一段。 */
  outcome: Part[];
  /** 這一步由固定規則決定，沒有呼叫模型。 */
  rules: boolean;
}

function outcomeText(S: Strings, step: TraceStep): string | Part[] {
  const O = S.outcome;
  switch (step.kind) {
    case 'budget':
      return fill(step.status === 'blocked' ? O.budgetBlocked : O.budget, {
        spent: usd(step.data.spentUsd),
        cap: usdCap(step.data.capUsd),
        reserved: usd(step.data.reservedUsd),
      });
    case 'entry': {
      if (step.data.verdict === 'block') return O.entryBlock;
      const route =
        step.data.route === 'shop' ? O.routeShop : step.data.route === 'guide' ? O.routeGuide : O.routeNone;
      return fill(O.entryPass, { route });
    }
    case 'retrieve':
      return step.data.top.length === 0
        ? O.retrieveNone
        : fillParts(O.retrieve, {
            n: step.data.top.length,
            names: step.data.top.flatMap((p, i): Part[] => [
              ...(i ? [S.unit.listSep] : []),
              { raw: p.name, ...(p.lang === undefined ? {} : { lang: p.lang }) },
            ]),
          });
    case 'think':
      return step.data.decision === 'tools'
        ? fill(O.thinkTools, { tools: toolList(S, step.data.toolCalls) })
        : O.thinkAnswer;
    case 'tool':
      return fill(step.data.write ? O.toolWrite : O.tool, { tool: toolLabel(S, step.data.call.name).text });
    case 'confirm': {
      const tools = toolList(S, step.data.calls);
      const template =
        step.data.approved === null ? O.confirmWaiting : step.data.approved ? O.confirmYes : O.confirmNo;
      return fill(template, { tools });
    }
    case 'exit-links':
      return step.data.removed.length === 0 ? O.linksNone : fill(O.links, { n: step.data.removed.length });
    case 'exit-promise':
      return step.data.verdict === 'pass' ? O.promisePass : O.promiseHandoff;
    case 'stop':
      return fill(O.stop, { tool: quoted(S, toolLabel(S, step.data.tool).text), n: step.data.fails });
    case 'handoff':
      return fillParts(O.handoff, { replyBy: [{ raw: step.data.replyBy }] });
    case 'compact':
      return fill(O.compact, {
        before: step.data.turnsBefore,
        kept: step.data.turnsKept,
        tokensBefore: count(step.data.tokensBefore),
        tokensAfter: count(step.data.tokensAfter),
      });
    case 'log':
      return step.data.recorded ? O.logYes : O.logNo;
  }
}

/** 時間線上一列的標題和結果。 */
export function describeStep(S: Strings, step: TraceStep): StepText {
  const title =
    step.kind === 'think' && step.data.decision === 'answer' ? S.title.answer : S.title[step.kind];
  const outcome = outcomeText(S, step);
  return { title, outcome: typeof outcome === 'string' ? [outcome] : outcome, rules: isRules(step) };
}

/** 狀態的文字標記；ok 不標。 */
export const statusMark = (S: Strings, step: TraceStep): string =>
  step.status === 'ok' ? '' : S.status[step.status];

/** 這一列要不要寫花費：模型的步驟寫實際花費，固定規則的寫 US$0，其餘程式的步驟不寫。 */
export function costText(step: TraceStep): string {
  if (step.costUsd !== undefined) return usd(step.costUsd);
  return step.actor === 'model' || isRules(step) ? usd(0) : '';
}

export interface Fact {
  label: string;
  value: string;
  /** code：等寬字（JSON、識別名稱、檔案路徑）。verbatim：模型或資料帶來的原文，不是網站寫的字。 */
  as?: 'code' | 'verbatim';
  note?: string;
  href?: string;
  /** 接在連結後面的識別名稱（書裡那支程式的函式名）。 */
  tail?: string;
  /** 佔整列（兩欄）。長的值、原文、程式碼都佔整列。 */
  wide?: boolean;
}

const BOOK_REPO = 'https://github.com/jieyao-MilestoneHub/agent-book/blob/main/';

/** 時間線節點的形狀：擋下、失敗、停下來是叉；轉真人是方塊；請你確認是暫停；其餘看是程式還是模型。 */
export type NodeShape = 'program' | 'model' | 'pause' | 'cross' | 'square';
export function nodeOf(step: TraceStep): NodeShape {
  if (step.status === 'blocked' || step.status === 'failed' || step.kind === 'stop') return 'cross';
  if (step.kind === 'handoff') return 'square';
  if (step.kind === 'confirm') return 'pause';
  return step.actor;
}

/** 花費的算式，一行：用了幾個 token、花了多少。沒有呼叫模型的步驟直接說沒有。 */
export function costFormula(S: Strings, step: TraceStep): { text: string; note?: string } {
  const F = S.fact;
  const cost = usd(step.costUsd ?? 0);
  if (isRules(step)) return { text: fill(F.formulaRules, { cost }) };
  if (!isModelCall(step) || !step.usage) return { text: fill(F.formulaNone, { cost }) };
  return {
    text: fill(F.formula, {
      input: count(step.usage.inputTokens),
      output: count(step.usage.outputTokens),
      cost,
    }),
    note: F.formulaNote,
  };
}

/** 每一步都有的事實：誰做的、狀態、模型版本、延遲、推理與快取 token、花費的算式、書裡的程式。 */
export function stepFacts(S: Strings, step: TraceStep): Fact[] {
  const F = S.fact;
  const facts: Fact[] = [
    { label: F.actor, value: S.actor[step.actor] },
    { label: F.status, value: step.status === 'ok' ? F.statusOk : S.status[step.status] },
  ];
  if (isRules(step)) facts.push({ label: F.model, value: F.rules, wide: true });
  else if (step.model !== undefined) facts.push({ label: F.model, value: step.model, as: 'code' });
  else if (!isModelCall(step)) facts.push({ label: F.model, value: F.noModel, wide: true });
  // 精確的毫秒只在這裡出現一次；其餘地方一律用秒
  facts.push({
    label: F.latency,
    value: fill(F.latencyExact, { secs: secs(S, step.ms), ms: millis(S, step.ms) }),
  });
  if (step.usage?.reasoningTokens !== undefined)
    facts.push({ label: F.reasoningTokens, value: count(step.usage.reasoningTokens) });
  if (step.usage?.cachedInputTokens !== undefined)
    facts.push({ label: F.cachedInputTokens, value: count(step.usage.cachedInputTokens) });
  const formula = costFormula(S, step);
  facts.push({
    label: F.cost,
    value: formula.text,
    wide: true,
    ...(formula.note === undefined ? {} : { note: formula.note }),
  });
  if (step.source)
    facts.push({
      label: F.source,
      value: step.source.file,
      tail: step.source.symbol,
      as: 'code',
      href: `${BOOK_REPO}${step.source.file}`,
      wide: true,
    });
  return facts;
}

const callText = (call: ToolCall): string => `${call.name}(${JSON.stringify(call.args)})`;

/** 這一步 data 裡的每一個欄位，不漏。找資料的 tokens、top、ranking 另外畫成標籤和表格。 */
export function dataFacts(S: Strings, step: TraceStep): Fact[] {
  const D = S.data;
  const V = S.value;
  const calls = (list: readonly ToolCall[]): string =>
    list.length ? list.map(callText).join('\n') : V.empty;
  switch (step.kind) {
    case 'budget':
      return [
        { label: D.spentUsd, value: usd(step.data.spentUsd) },
        { label: D.capUsd, value: usd(step.data.capUsd) },
        { label: D.reservedUsd, value: usd(step.data.reservedUsd) },
        { label: D.day, value: step.data.day },
      ];
    case 'entry':
      return [
        { label: D.verdict, value: V[step.data.verdict] },
        { label: D.route, value: V[step.data.route] },
        { label: D.reason, value: step.data.reason, as: 'verbatim' },
      ];
    case 'retrieve':
      return [
        { label: D.query, value: step.data.query, as: 'verbatim' },
        { label: D.kb, value: S.ref.kb[step.data.kb] },
      ];
    case 'think':
      return [
        { label: D.decision, value: V[step.data.decision] },
        {
          label: D.toolCalls,
          value: calls(step.data.toolCalls),
          ...(step.data.toolCalls.length ? { as: 'code' as const } : {}),
        },
      ];
    case 'tool':
      return [
        { label: D.tool, value: step.data.call.name, as: 'code' },
        { label: D.args, value: JSON.stringify(step.data.call.args), as: 'code' },
        { label: D.write, value: step.data.write ? V.yes : V.no },
      ];
    case 'confirm':
      return [
        {
          label: D.toolCalls,
          value: calls(step.data.calls),
          ...(step.data.calls.length ? { as: 'code' as const } : {}),
        },
        {
          label: D.approved,
          value:
            step.data.approved === null ? V.approvedNull : step.data.approved ? V.approvedYes : V.approvedNo,
        },
      ];
    case 'exit-links':
      return [
        {
          label: D.removed,
          value: step.data.removed.length ? step.data.removed.join('\n') : V.empty,
          ...(step.data.removed.length ? { as: 'code' as const } : {}),
        },
      ];
    case 'exit-promise':
      return [
        { label: D.verdict, value: V[step.data.verdict] },
        { label: D.reason, value: step.data.reason, as: 'verbatim' },
      ];
    case 'stop':
      return [
        { label: D.tool, value: step.data.tool, as: 'code' },
        { label: D.fails, value: count(step.data.fails) },
      ];
    case 'handoff':
      return [
        { label: D.reason, value: step.data.reason, as: 'verbatim' },
        { label: D.replyBy, value: step.data.replyBy, as: 'verbatim' },
        ...Object.entries(step.data.summary).map(([label, value]): Fact => ({
          label,
          value,
          as: 'verbatim',
        })),
      ];
    case 'compact':
      return [
        { label: D.turnsBefore, value: count(step.data.turnsBefore) },
        { label: D.turnsKept, value: count(step.data.turnsKept) },
        { label: D.tokensBefore, value: count(step.data.tokensBefore) },
        { label: D.tokensAfter, value: count(step.data.tokensAfter) },
      ];
    case 'log':
      return [
        { label: D.recorded, value: step.data.recorded ? V.recordedYes : V.recordedNo },
        ...(step.data.question === undefined
          ? []
          : [{ label: D.question, value: step.data.question, as: 'verbatim' as const }]),
      ];
  }
}
