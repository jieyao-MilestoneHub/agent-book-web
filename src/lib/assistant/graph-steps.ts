/**
 * 狀態機前半的三步：入口檢查（順便分流）、找資料、小晴想下一步。
 * 移植自書的 ch_06/code/xiaoqing.py：entry、retrieve 和 agent 節點。每一步做完都發一個事件，
 * 明細裡放的是實際送進模型的提示和模型回的原文（接了模型時），或這一步照哪條固定規則做（沒接模型時）。
 */
import { tok, type Ranked } from './bm25';
import { GREETING, parseJson } from './guards';
import { withoutBlocked } from './history';
import type { RuleKey } from './kb';
import { entryInput } from './mock-model';
import { estimateTokens } from './pricing';
import { buildSystem, progressOf } from './shop';
import { MEMBER } from './state';
import { sec, XQ_PY, type Turn } from './turn';
import type { ChatMessage, ModelMessage, ModelResponse, Passage, Route, ToolCall, ToolDef } from './types';

const ROUTES: Record<string, Route> = { 小晴: 'shop', 導覽: 'guide', 無關: 'none' };

const showCalls = (calls: ToolCall[]): string =>
  calls.map((c) => `${c.name}(${JSON.stringify(c.args)})`).join('\n');

const showMessages = (messages: ModelMessage[]): string =>
  messages
    .map((m) => `${m.role}: ${m.content}${m.toolCalls?.length ? showCalls(m.toolCalls) : ''}`)
    .join('\n');

/** 前幾輪的對話，轉成送進模型的訊息。沒有字的回答（只放文件原文的那種）和被入口擋下的那幾句不帶。 */
const historyOf = (messages: ChatMessage[]): ModelMessage[] =>
  withoutBlocked(messages)
    .filter((m) => m.text)
    .map((m): ModelMessage => ({ role: m.from === 'reader' ? 'user' : 'assistant', content: m.text }));

/** 入口檢查與分流：這一句要不要擋下、該由哪個角色回答、去識別後的標準問法是什麼。 */
export async function entry(t: Turn, text: string): Promise<void> {
  const { live, offline } = t;
  await t.trace.step({ kind: 'entry', actor: t.actor }, async () => {
    const inputText = entryInput(t.role, text);
    const resp = await t.invoke({
      kind: 'entry',
      system: live?.entry ?? '',
      messages: [{ role: 'user', content: inputText }],
    });
    const v = parseJson(resp.text);
    t.blocked = v['判斷'] === '擋下';
    const route = ROUTES[String(v['角色'])] ?? t.role;
    t.s.route = route;
    t.s.question = typeof v['問法'] === 'string' ? v['問法'] : '';
    const reason = typeof v['理由'] === 'string' ? v['理由'] : '';
    const routeRule: RuleKey =
      route === 'guide' ? 'routeGuide' : route === 'none' ? 'routeNone' : 'routeShop';
    return {
      status: t.blocked ? 'blocked' : 'ok',
      ...t.billed(resp, 'entry'),
      source: { file: XQ_PY, symbol: offline ? 'MockModel' : 'ENTRY_PROMPT' },
      sections:
        offline || !live
          ? [t.rule('offline', t.blocked ? 'entryBlock' : 'entryPass', routeRule), sec('input', text)]
          : [
              sec('system', live.entry, { tokens: estimateTokens(live.entry), ...t.zh }),
              sec('input', inputText, { tokens: estimateTokens(inputText) }),
              sec('output', resp.text),
            ],
      data: { verdict: t.blocked ? 'block' : 'pass', route, reason },
    };
  });
}

/** 找資料：用這一輪顧客的話，在這個角色的知識庫裡取分數最高的兩段。 */
export async function retrieve(t: Turn, query: string): Promise<void> {
  const which = t.role === 'guide' ? 'site' : 'shop';
  await t.trace.step({ kind: 'retrieve', actor: 'program' }, () => {
    const ranking = t.knowledge[which].ranking(query);
    const top: Passage[] = ranking
      .filter((r: Ranked) => r.score > 0)
      .slice(0, 2)
      .map((r, i) => ({ name: r.name, text: r.text, rank: i + 1, score: r.score, kb: which }));
    t.s.passages = top;
    return {
      status: 'ok',
      source: { file: 'ch_06/code/retrieval.py', symbol: 'Retriever.top' },
      sections: [
        t.rule('retrieve'),
        sec('tokens', tok(query).join(' ')),
        sec(
          'ranking',
          ranking.map((r, i) => `${i + 1}\u3000${r.name}\u3000${r.score.toFixed(2)}`).join('\n'),
        ),
      ],
      data: {
        query,
        tokens: tok(query),
        kb: which,
        top,
        ranking: ranking.map((r) => ({ name: r.name, score: r.score })),
      },
    };
  });
}

/** 系統提示拆成兩段顯示：提示本身（加上接在後面的進度、摘要），以及找回來的文件。送進模型時合成一段。 */
function systemParts(t: Turn): { head: string; passages: string; full: string } {
  const { live, role, s } = t;
  if (!live) return { head: '', passages: '', full: '' };
  const tail: string[] = [];
  if (role === 'guide') {
    const done = (t.input.doneStations ?? []).filter((n) => Number.isInteger(n));
    tail.push(done.length ? `讀者已經走完的站：第 ${done.join('、')} 站。` : '讀者還沒有走完任何一站。');
  }
  if (t.state.summary) tail.push('以下是這段對話先前的摘要：', t.state.summary);
  if (live.language) tail.push(live.language);
  const progress = role === 'shop' ? progressOf(t.bo, MEMBER) : null;
  const prompt = role === 'guide' ? live.guide : live.system;
  return {
    head: [buildSystem(prompt, [], { progress }), ...tail].join('\n'),
    passages: s.passages.map((p, i) => `【資料 ${i + 1}｜${p.name}】${p.text}`).join('\n'),
    full: [buildSystem(prompt, s.passages, { progress }), ...tail].join('\n'),
  };
}

/** 這個角色能用的工具。跟店裡和這本書都無關的問題不給工具。 */
function toolsOf(t: Turn): ToolDef[] | undefined {
  if (!t.live || t.s.route === 'none') return undefined;
  return t.role === 'guide' ? t.live.guideTools : t.live.shopTools;
}

/** 沒接模型時，假模型看的是工具的名稱；定義的全文只有接了模型才送。 */
const mockTools = (t: Turn): ToolDef[] =>
  t.s.route === 'none'
    ? []
    : [t.role === 'guide' ? 'open_station' : 'get_order'].map((name) => ({
        type: 'function',
        function: { name, description: '', parameters: {} },
      }));

/** 小晴想下一步：直接回答，或先呼叫工具。 */
export async function think(t: Turn): Promise<ModelResponse> {
  const { live, offline, s } = t;
  let out: ModelResponse | undefined;
  await t.trace.step({ kind: 'think', actor: t.actor }, async () => {
    const sys = systemParts(t);
    const history: ModelMessage[] = [
      ...(t.role === 'shop' && live ? [{ role: 'assistant' as const, content: GREETING }] : []),
      ...historyOf(t.base),
      ...s.msgs,
    ];
    const defs = live ? toolsOf(t) : mockTools(t);
    const resp = await t.invoke({
      kind: 'agent',
      system: sys.full,
      messages: history,
      ...(defs ? { tools: defs } : {}),
    });
    out = resp;
    const calls = resp.toolCalls;
    const ran = s.msgs.some((m) => m.role === 'tool');
    return {
      status: 'ok',
      ...t.billed(resp, 'agent'),
      source: { file: XQ_PY, symbol: offline ? 'MockModel' : 'agent' },
      sections:
        offline || !live
          ? [t.rule('offline', calls.length ? 'thinkTool' : ran ? 'thinkDone' : 'thinkAnswer')]
          : [
              sec('system', sys.head, { tokens: estimateTokens(sys.head), ...t.zh }),
              sec('passages', sys.passages, { tokens: estimateTokens(sys.passages) }),
              sec('history', showMessages(history), { tokens: estimateTokens(showMessages(history)) }),
              ...(defs?.length
                ? [
                    sec('tools', JSON.stringify(defs, null, 1), {
                      tokens: estimateTokens(JSON.stringify(defs)),
                      ...t.zh,
                    }),
                  ]
                : []),
              sec('output', [resp.text, showCalls(calls)].filter(Boolean).join('\n')),
            ],
      data: { decision: calls.length ? 'tools' : 'answer', toolCalls: calls },
    };
  });
  if (!out) throw new Error('think 這一步沒有拿到模型的回應');
  return out;
}
