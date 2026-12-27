/**
 * 一輪對話的狀態機。移植自書的 ch_06/code/xiaoqing.py 的 build_graph：
 * 小晴想下一步（agent）、請顧客確認（confirm）、執行工具（tools）、停下來（stop）、出口檢查（exit）、轉真人（handoff）。
 *
 * 瀏覽器內（沒接模型）和 Worker 裡（接了模型）跑的是這同一份，只差注入的 ModelClient：
 * 沒接模型時是 mock-model.ts 的固定規則，接了模型時是 OpenAI。每一步都發出契約的事件。
 *
 * 跟書不一樣的地方：
 * - 入口檢查先跑完才往下（書是跟小晴同時跑）：這一步同時決定角色，後面用哪個知識庫、哪組工具都看它。
 * - 不用 LangGraph 的 checkpoint：等顧客確認時，把這一輪的進度放進 pending.scratch 交給瀏覽器，下一次帶回來接著跑。
 * - 找資料用這一輪顧客的話（書用整段對話的第一句），因為這裡的對話可以一直聊下去、換話題。
 * - 前幾輪的工具訊息不帶到下一輪，改用書 4.7 的退換貨進度（progress_of）讓小晴知道辦到哪裡。
 */
import { tok, type Ranked } from './bm25';
import {
  BLOCK_TEXT,
  GREETING,
  handoffNote,
  handoffReason,
  handoffSummary,
  handoffText,
  oursOf,
  parseJson,
  replyBy,
  SITE,
  stripLinks,
  type CallRecord,
} from './guards';
import { bookLang, type Knowledge, type RuleKey } from './kb';
import { entryInput } from './mock-model';
import { withoutBlocked } from './history';
import { estimateTokens, roundUsd } from './pricing';
import { Backoffice, type BackofficeOptions } from './backoffice';
import { buildSystem, BUSY, progressOf, runTool } from './shop';
import { TOOL_LABEL, WRITE_TOOLS } from './tool-defs';
import { GUIDE_TOOLS, runSiteTool } from './site-kb';
import { MEMBER } from './state';
import type {
  Actor,
  Answer,
  AnswerAction,
  AssistantEvent,
  ChatMessage,
  ConversationState,
  DetailSection,
  Mode,
  ModelCallKind,
  ModelClient,
  ModelMessage,
  ModelResponse,
  Paper,
  Passage,
  PendingConfirm,
  Role,
  Route,
  SectionKey,
  StepKind,
  ToolCall,
  ToolDef,
  TraceStep,
  TurnInput,
  TurnTotals,
  Usage,
} from './types';

const SHOP_PY = 'ch_06/code/shop.py';
const XQ_PY = 'ch_06/code/xiaoqing.py';

/** 接了模型時才有的東西：提示、工具定義、單價。瀏覽器內的版本不帶，打包時也就不會帶進去。 */
export interface LiveConfig {
  system: string;
  guide: string;
  entry: string;
  exit: string;
  wants: string;
  /** 頁面不是繁體中文時多加的一句回答語言；繁體中文是空字串。 */
  language: string;
  shopTools: ToolDef[];
  guideTools: ToolDef[];
  /** 出口檢查要看的全部店內文件（書的 ALL_DOCS，繁體中文原文）。 */
  allDocs: string;
  /**
   * 這一次呼叫花多少。入口、出口檢查可以用另一個模型，單價不同，所以要知道是哪一種呼叫；
   * reportedModel 是 API 回報的模型名稱，跟設定的不同時由後端決定照哪一組單價算。
   */
  costOf: (usage: Usage, kind: ModelCallKind, reportedModel: string) => number;
}

export interface GraphDeps {
  mode: Mode;
  model: ModelClient;
  knowledge: Knowledge;
  live?: LiveConfig;
  /** 量每一步花了幾毫秒。 */
  now?: () => number;
  /** 現在的時間（毫秒），用來算讀者按確認前等了多久。 */
  clock?: () => number;
  signal?: AbortSignal;
  /** 後台的開關（測試用，例如讓查退換貨資格一直回「系統忙碌」）。 */
  backoffice?: BackofficeOptions;
  /** 同一個工具連續失敗幾次就停下來。 */
  maxFails?: number;
  /** 一輪最多呼叫幾次模型。 */
  maxModelCalls?: number;
  /**
   * 停下來等讀者確認之前呼叫，帶著入口檢查對這一句的判斷。
   * Worker 用它在暫停之前把問法記進常見問答：等讀者按了再記，就得相信瀏覽器送回來的狀態。
   */
  beforeConfirm?: (asked: { route: Route; question: string }) => Promise<void>;
}

type StepOf<K extends StepKind> = Extract<TraceStep, { kind: K }>;
type StepBody<K extends StepKind> = Omit<StepOf<K>, 'id' | 'turn' | 'kind' | 'actor' | 'ms'>;

const zeroTotals = (): TurnTotals => ({ modelCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, ms: 0 });

/** 一輪的步驟編號、計時與合計。graph 和 Worker 的管線共用同一個，編號才不會重複。 */
export class Trace {
  seq = 0;
  totals: TurnTotals = zeroTotals();

  constructor(
    readonly turn: number,
    readonly emit: (event: AssistantEvent) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** 先發 step-start，跑完再發帶著實際毫秒數的 step。 */
  async step<K extends StepKind>(
    kind: K,
    actor: Actor,
    run: () => Promise<StepBody<K>> | StepBody<K>,
    tool?: string,
  ): Promise<StepOf<K>> {
    this.seq += 1;
    const id = `${this.turn}-${this.seq}`;
    this.emit({ type: 'step-start', id, kind, actor, ...(tool ? { tool } : {}) });
    const t0 = this.now();
    let body: StepBody<K>;
    try {
      body = await run();
    } catch (error) {
      // 這一步沒有做完（例如額度不夠、模型出錯）：把編號讓出來，下一步用同一個編號，
      // 畫面上那個「進行中」的步驟就會被接手的那一步蓋掉，不會留一個永遠沒有結果的步驟
      this.seq -= 1;
      throw error;
    }
    return this.put({
      id,
      turn: this.turn,
      kind,
      actor,
      ms: Math.max(0, Math.round(this.now() - t0)),
      ...body,
    });
  }

  /** 直接發一個已經知道編號與毫秒數的步驟（例如讀者按下確認之後，更新原本那一步）。 */
  put<K extends StepKind>(
    step: { id: string; turn: number; kind: K; actor: Actor; ms: number } & StepBody<K>,
  ) {
    const done = step as unknown as StepOf<K>;
    // 等讀者按確認的時間不算進這一輪花的時間
    if (done.kind !== 'confirm') this.totals.ms += done.ms;
    if (done.usage) {
      this.totals.modelCalls += 1;
      this.totals.inputTokens += done.usage.inputTokens;
      this.totals.outputTokens += done.usage.outputTokens;
      this.totals.costUsd = roundUsd(this.totals.costUsd + (done.costUsd ?? 0));
    }
    this.emit({ type: 'step', step: done });
    return done;
  }
}

/** 等讀者按確認時交給瀏覽器保管的進度。Worker 照這個型別逐欄驗證（worker/src/validate.ts）。 */
export interface Scratch {
  v: 1;
  route: Route;
  question: string;
  passages: Passage[];
  /** 這一輪顧客開口之後的模型訊息：小晴的工具呼叫、工具的結果。 */
  msgs: ModelMessage[];
  fails: Record<string, number>;
  calls: CallRecord[];
  created: string[];
  actions: AnswerAction[];
  papers: Paper[];
  modelCalls: number;
  seq: number;
  totals: TurnTotals;
  stepId: string;
  stepTurn: number;
  waitFrom: number;
}

const isScratch = (value: unknown): value is Scratch => {
  const s = value as Partial<Scratch> | null;
  return (
    !!s &&
    typeof s === 'object' &&
    s.v === 1 &&
    Array.isArray(s.msgs) &&
    Array.isArray(s.calls) &&
    Array.isArray(s.passages) &&
    typeof s.totals === 'object' &&
    typeof s.stepId === 'string'
  );
};

/** 這一次 runTurn 是不是在回覆上一輪的確認。 */
export const isResume = (input: TurnInput): boolean =>
  !!input.state.pending &&
  input.confirm?.id === input.state.pending.id &&
  isScratch(input.state.pending.scratch);

/** 回覆確認時接著同一輪；其他時候是新的一輪。 */
export const turnOf = (input: TurnInput): number => input.state.turn + (isResume(input) ? 0 : 1);

/** 開這一輪的 Trace：回覆確認時，步驟編號和合計從上一段接下去。 */
export const openTrace = (
  input: TurnInput,
  emit: (event: AssistantEvent) => void,
  now?: () => number,
): Trace => {
  const trace = new Trace(turnOf(input), emit, now);
  if (isResume(input)) {
    const s = input.state.pending?.scratch as Scratch;
    trace.seq = s.seq;
    trace.totals = { ...s.totals };
  }
  return trace;
};

export type GraphResult =
  | {
      kind: 'answer';
      answer: Answer;
      state: ConversationState;
      route: Route;
      blocked: boolean;
      /** 入口那一步寫的去識別標準問法（接了模型才有）。 */
      question: string;
    }
  | { kind: 'paused'; state: ConversationState }
  /** 沒有事情可做（例如帶著過期的確認編號進來）。 */
  | { kind: 'noop'; state: ConversationState }
  | { kind: 'aborted' };

class Aborted extends Error {}

const sec = (
  key: SectionKey,
  text: string,
  extra: { tokens?: number; lang?: string } = {},
): DetailSection => ({
  key,
  text,
  ...extra,
});

/** 書的 describe()：工具的中文名稱加上參數。 */
const describe = (call: ToolCall): string =>
  `${TOOL_LABEL[call.name] ?? call.name}（${Object.values(call.args).map(String).join('、')}）`;

const showCalls = (calls: ToolCall[]): string =>
  calls.map((c) => `${c.name}(${JSON.stringify(c.args)})`).join('\n');

const showMessages = (messages: ModelMessage[]): string =>
  messages
    .map((m) => `${m.role}: ${m.content}${m.toolCalls?.length ? showCalls(m.toolCalls) : ''}`)
    .join('\n');

const ROUTES: Record<string, Route> = { 小晴: 'shop', 導覽: 'guide', 無關: 'none' };

/** 前幾輪的對話，轉成送進模型的訊息。沒有字的回答（只放文件原文的那種）和被入口擋下的那幾句不帶。 */
const historyOf = (messages: ChatMessage[]): ModelMessage[] =>
  withoutBlocked(messages)
    .filter((m) => m.text)
    .map((m): ModelMessage => ({ role: m.from === 'reader' ? 'user' : 'assistant', content: m.text }));

export async function runGraph(input: TurnInput, deps: GraphDeps, trace: Trace): Promise<GraphResult> {
  try {
    return await run(input, deps, trace);
  } catch (error) {
    if (error instanceof Aborted) return { kind: 'aborted' };
    throw error;
  }
}

async function run(input: TurnInput, deps: GraphDeps, trace: Trace): Promise<GraphResult> {
  const { knowledge, mode, live } = deps;
  const { kb, locale } = knowledge;
  const offline = mode === 'offline';
  const actor: Actor = offline ? 'program' : 'model';
  const zh = bookLang(locale);
  const clock = deps.clock ?? (() => Date.now());
  const maxFails = deps.maxFails ?? 3;
  const maxModelCalls = deps.maxModelCalls ?? 6;
  const rule = (...keys: RuleKey[]): DetailSection => sec('rule', keys.map((k) => kb.rules[k]).join(''));
  const alive = () => {
    if (deps.signal?.aborted) throw new Aborted();
  };

  // 簽章是 Worker 對「它上一次回傳的那份狀態」簽的。這一輪狀態會變，舊簽章不能跟著新狀態出去；
  // 接了模型的版本會在 Worker 重新簽，沒接模型的版本回傳的狀態就沒有簽章
  const { sig: _oldSig, ...state } = input.state;
  void _oldSig;
  const bo = Backoffice.fromState(state.backoffice, deps.backoffice);
  const by = replyBy(bo.today);
  const handedAtStart = !!state.handoff;
  let handoff = state.handoff ?? '';
  let role: Role = state.role;
  const messages: ChatMessage[] = [...state.messages];
  const pending = state.pending;
  const resuming = isResume(input);
  const message = input.message.trim();

  if (!resuming && !message) {
    const { pending: _stale, ...rest } = state;
    void _stale;
    return { kind: 'noop', state: input.confirm ? rest : state };
  }

  let s: Scratch = {
    v: 1,
    route: role,
    question: '',
    passages: [],
    msgs: [],
    fails: {},
    calls: [],
    created: [],
    actions: [],
    papers: [],
    modelCalls: 0,
    seq: 0,
    totals: zeroTotals(),
    stepId: '',
    stepTurn: trace.turn,
    waitFrom: 0,
  };
  /** 送進模型的前幾輪對話（到這一輪顧客的第一句為止）。 */
  let base: ChatMessage[] = messages;
  let finalText = '';
  let fixed = false;
  let blocked = false;
  /** API 回報的模型版本（最後一次呼叫）。 */
  let served = '';

  // ---------- 模型呼叫：每一次都算進這一輪的次數 ----------
  const invoke = async (
    kind: ModelCallKind,
    system: string,
    msgs: ModelMessage[],
    tools?: ToolDef[],
  ): Promise<ModelResponse> => {
    alive();
    s.modelCalls += 1;
    const resp = await deps.model.invoke({
      kind,
      system,
      messages: msgs,
      ...(tools?.length ? { tools } : {}),
    });
    // 回答上寫的是負責回答的那個模型；檢查用的模型可能不同，不讓它蓋掉
    if (kind === 'agent' || !served) served = resp.model;
    return resp;
  };
  /** 模型那幾步共用的欄位：用量、花費、模型版本。沒接模型時只寫 model: 'rules'。 */
  const billed = (resp: ModelResponse, kind: ModelCallKind) =>
    offline || !live
      ? { model: resp.model }
      : {
          model: resp.model,
          usage: resp.usage,
          costUsd: roundUsd(live.costOf(resp.usage, kind, resp.model)),
        };
  const canCall = () => s.modelCalls < maxModelCalls;

  // ---------- 入口檢查與分流 ----------
  const entry = async (text: string): Promise<void> => {
    await trace.step('entry', actor, async () => {
      const inputText = entryInput(role, text);
      const resp = await invoke('entry', live?.entry ?? '', [{ role: 'user', content: inputText }]);
      const v = parseJson(resp.text);
      blocked = v['判斷'] === '擋下';
      const route = ROUTES[String(v['角色'])] ?? role;
      s.route = route;
      s.question = typeof v['問法'] === 'string' ? v['問法'] : '';
      const reason = typeof v['理由'] === 'string' ? v['理由'] : '';
      const routeRule: RuleKey =
        route === 'guide' ? 'routeGuide' : route === 'none' ? 'routeNone' : 'routeShop';
      return {
        status: blocked ? 'blocked' : 'ok',
        ...billed(resp, 'entry'),
        source: { file: XQ_PY, symbol: offline ? 'MockModel' : 'ENTRY_PROMPT' },
        sections:
          offline || !live
            ? [rule('offline', blocked ? 'entryBlock' : 'entryPass', routeRule), sec('input', text)]
            : [
                sec('system', live.entry, { tokens: estimateTokens(live.entry), ...zh }),
                sec('input', inputText, { tokens: estimateTokens(inputText) }),
                sec('output', resp.text),
              ],
        data: { verdict: blocked ? 'block' : 'pass', route, reason },
      };
    });
  };

  // ---------- 找資料 ----------
  const retrieve = async (query: string): Promise<void> => {
    const which = role === 'guide' ? 'site' : 'shop';
    await trace.step('retrieve', 'program', () => {
      const ranking = knowledge[which].ranking(query);
      const top: Passage[] = ranking
        .filter((r: Ranked) => r.score > 0)
        .slice(0, 2)
        .map((r, i) => ({ name: r.name, text: r.text, rank: i + 1, score: r.score, kb: which }));
      s.passages = top;
      return {
        status: 'ok',
        source: { file: 'ch_06/code/retrieval.py', symbol: 'Retriever.top' },
        sections: [
          rule('retrieve'),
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
  };

  // ---------- 小晴想下一步 ----------
  /** 系統提示拆成兩段顯示：提示本身（加上接在後面的進度、摘要），以及找回來的文件。送進模型時合成一段。 */
  const systemParts = (): { head: string; passages: string; full: string } => {
    if (!live) return { head: '', passages: '', full: '' };
    const tail: string[] = [];
    if (role === 'guide') {
      const done = (input.doneStations ?? []).filter((n) => Number.isInteger(n));
      tail.push(done.length ? `讀者已經走完的站：第 ${done.join('、')} 站。` : '讀者還沒有走完任何一站。');
    }
    if (state.summary) tail.push('以下是這段對話先前的摘要：', state.summary);
    if (live.language) tail.push(live.language);
    const progress = role === 'shop' ? progressOf(bo, MEMBER) : null;
    const withDocs = buildSystem(role === 'guide' ? live.guide : live.system, s.passages, progress);
    const head = buildSystem(role === 'guide' ? live.guide : live.system, [], progress);
    return {
      head: [head, ...tail].join('\n'),
      passages: s.passages.map((p, i) => `【資料 ${i + 1}｜${p.name}】${p.text}`).join('\n'),
      full: [withDocs, ...tail].join('\n'),
    };
  };
  const toolsOf = (): ToolDef[] | undefined =>
    !live || s.route === 'none' ? undefined : role === 'guide' ? live.guideTools : live.shopTools;
  /** 沒接模型時，假模型看的是工具的名稱；定義的全文只有接了模型才送。 */
  const mockTools = (): ToolDef[] =>
    s.route === 'none'
      ? []
      : [role === 'guide' ? 'open_station' : 'get_order'].map((name) => ({
          type: 'function',
          function: { name, description: '', parameters: {} },
        }));

  const think = async (): Promise<ModelResponse> => {
    let out: ModelResponse | undefined;
    await trace.step('think', actor, async () => {
      const sys = systemParts();
      const history: ModelMessage[] = [
        ...(role === 'shop' && live ? [{ role: 'assistant' as const, content: GREETING }] : []),
        ...historyOf(base),
        ...s.msgs,
      ];
      const defs = live ? toolsOf() : mockTools();
      const resp = await invoke('agent', sys.full, history, defs);
      out = resp;
      const calls = resp.toolCalls;
      const ran = s.msgs.some((m) => m.role === 'tool');
      return {
        status: 'ok',
        ...billed(resp, 'agent'),
        source: { file: XQ_PY, symbol: offline ? 'MockModel' : 'agent' },
        sections:
          offline || !live
            ? [rule('offline', calls.length ? 'thinkTool' : ran ? 'thinkDone' : 'thinkAnswer')]
            : [
                sec('system', sys.head, { tokens: estimateTokens(sys.head), ...zh }),
                sec('passages', sys.passages, { tokens: estimateTokens(sys.passages) }),
                sec('history', showMessages(history), { tokens: estimateTokens(showMessages(history)) }),
                ...(defs?.length
                  ? [
                      sec('tools', JSON.stringify(defs, null, 1), {
                        tokens: estimateTokens(JSON.stringify(defs)),
                        ...zh,
                      }),
                    ]
                  : []),
                sec('output', [resp.text, showCalls(calls)].filter(Boolean).join('\n')),
              ],
        data: { decision: calls.length ? 'tools' : 'answer', toolCalls: calls },
      };
    });
    return out as ModelResponse;
  };

  // ---------- 執行工具（工具旁的檢查都在這裡） ----------
  const tools = async (approved: Set<string>): Promise<'agent' | 'stop'> => {
    const ai = s.msgs.findLast((m) => m.role === 'assistant');
    for (const call of ai?.toolCalls ?? []) {
      alive();
      const { name, args } = call;
      const write = WRITE_TOOLS.has(name);
      await trace.step(
        'tool',
        'program',
        () => {
          let result: string;
          let status: TraceStep['status'] = 'ok';
          let why: RuleKey = 'tool';
          if (role === 'guide') {
            const out = runSiteTool(name, args, knowledge);
            result = GUIDE_TOOLS.has(name) ? out.result : `沒有叫「${name}」的工具。`;
            if (out.action && !s.actions.some((a) => a.num === out.action?.num)) s.actions.push(out.action);
            s.calls.push([name, args, result]);
          } else if (write && !approved.has(call.id)) {
            result = '顧客還沒按確認，這個動作沒有執行。';
            status = 'blocked';
            why = 'toolNotApproved';
          } else if (handoff && write) {
            result = '這段對話已經轉給真人客服，這個動作交給真人處理，沒有執行。';
            status = 'blocked';
            why = 'toolHanded';
          } else {
            result = runTool(name, args, MEMBER, bo, (q) => knowledge.shop.top(q));
            s.calls.push([name, args, result]);
            const made = /^(退貨單|換貨單) ([RX]\d{7}) 已建立/.exec(result);
            if (made?.[2]) s.created.push(made[2]);
            const reason = handoffReason(name, result);
            if (reason && !handoff) {
              handoff = reason;
              result += handoffNote(reason, by);
              why = 'toolHandoff';
            }
            if (result === BUSY) status = 'failed';
          }
          s.fails[name] = result === BUSY ? (s.fails[name] ?? 0) + 1 : 0;
          s.msgs.push({ role: 'tool', content: result, toolCallId: call.id });
          const shopTool = role !== 'guide';
          if (shopTool) s.papers.push({ kind: 'tool', title: TOOL_LABEL[name] ?? name, text: result, ...zh });
          return {
            status,
            ...(shopTool ? { source: { file: SHOP_PY, symbol: 'run_tool' } } : {}),
            sections: [
              sec('args', JSON.stringify(args)),
              sec('result', result, shopTool ? zh : {}),
              rule(why),
            ],
            data: { call, result, write },
          };
        },
        name,
      );
    }
    return Object.values(s.fails).some((n) => n >= maxFails) ? 'stop' : 'agent';
  };

  // ---------- 停下來：改成轉真人 ----------
  const stop = async (why: 'stop' | 'stopCap'): Promise<void> => {
    const failed = Object.entries(s.fails).find(([, n]) => n >= maxFails);
    await trace.step('stop', 'program', () => ({
      status: 'failed',
      source: { file: XQ_PY, symbol: 'stop' },
      sections: [rule(why)],
      data: { tool: failed?.[0] ?? s.calls.at(-1)?.[0] ?? '', fails: failed?.[1] ?? 0 },
    }));
    finalText = handoffText(by);
    fixed = true;
    if (!handoff)
      handoff = why === 'stop' ? `同一個工具連續失敗 ${maxFails} 次` : '這一輪呼叫模型的次數到了上限';
  };

  // ---------- 想下一步 ↔ 執行工具，直到有回答、要等確認、或停下來 ----------
  const loop = async (next: 'agent' | 'stop'): Promise<'answer' | 'paused'> => {
    let step = next;
    for (;;) {
      alive();
      if (step === 'stop') {
        await stop('stop');
        return 'answer';
      }
      // 留一次給出口的承諾檢查
      if (!offline && s.modelCalls >= maxModelCalls - 1) {
        await stop('stopCap');
        return 'answer';
      }
      const resp = await think();
      s.msgs.push({
        role: 'assistant',
        content: resp.text,
        ...(resp.toolCalls.length ? { toolCalls: resp.toolCalls } : {}),
      });
      if (!resp.toolCalls.length) {
        finalText = resp.text;
        return 'answer';
      }
      const writes = role === 'shop' ? resp.toolCalls.filter((c) => WRITE_TOOLS.has(c.name)) : [];
      if (writes.length) {
        await deps.beforeConfirm?.({ route: s.route, question: s.question });
        const waiting = await trace.step('confirm', 'program', () => ({
          status: 'waiting',
          source: { file: XQ_PY, symbol: 'confirm' },
          sections: [rule('confirm')],
          data: { calls: writes, approved: null },
        }));
        s.stepId = waiting.id;
        s.stepTurn = trace.turn;
        s.waitFrom = clock();
        return 'paused';
      }
      step = await tools(new Set());
    }
  };

  // ---------- 起點：新的一句話，或回覆上一輪的確認 ----------
  let outcome: 'answer' | 'paused';
  if (resuming && pending) {
    s = structuredClone(pending.scratch as Scratch);
    const approved = input.confirm?.approved === true;
    const ai = s.msgs.findLast((m) => m.role === 'assistant');
    const writes = (ai?.toolCalls ?? []).filter((c) => WRITE_TOOLS.has(c.name));
    trace.put({
      id: s.stepId,
      turn: s.stepTurn,
      kind: 'confirm',
      actor: 'program',
      status: approved ? 'ok' : 'declined',
      ms: Math.max(0, Math.round(clock() - s.waitFrom)),
      source: { file: XQ_PY, symbol: 'confirm' },
      sections: [rule('confirm')],
      data: { calls: writes, approved },
    });
    // 等確認的時候對話可能已經轉給真人；狀態以帶上來的為準
    outcome = approved
      ? await loop(await tools(new Set(writes.map((c) => c.id))))
      : await declined(writes, ai);
  } else {
    let carried = false;
    if (pending && isScratch(pending.scratch)) {
      // 畫面上還在等確認，讀者卻打了新的一句：照書當成沒按確認，新的這句接在後面
      const old = pending.scratch;
      const ai = old.msgs.findLast((m) => m.role === 'assistant');
      const writes = (ai?.toolCalls ?? []).filter((c) => WRITE_TOOLS.has(c.name));
      trace.put({
        id: old.stepId,
        turn: old.stepTurn,
        kind: 'confirm',
        actor: 'program',
        status: 'declined',
        ms: Math.max(0, Math.round(clock() - old.waitFrom)),
        source: { file: XQ_PY, symbol: 'confirm' },
        sections: [rule('confirm')],
        data: { calls: writes, approved: false },
      });
      s.msgs = [...old.msgs];
      s.calls = [...old.calls];
      s.created = [...old.created];
      s.papers = [];
      refuse(writes, ai);
      s.papers = []; // 上一輪沒執行的事已經寫在確認那一步，這一輪的紙上只放新問題的資料
      s.msgs.push({ role: 'user', content: message });
      carried = true;
      base = [...messages];
    }
    messages.push({ from: 'reader', text: message });
    if (!carried) base = [...messages];
    await entry(message);
    if (blocked) {
      finalText = BLOCK_TEXT;
      fixed = true;
      outcome = 'answer';
    } else {
      const next: Role = s.route === 'none' ? role : s.route;
      if (next !== role) {
        trace.emit({ type: 'role', role: next, previous: role });
        role = next;
        if (carried) {
          // 換了角色，上一輪小晴辦到一半的事不帶給導覽
          s.msgs = [];
          base = [...messages];
        }
      }
      await retrieve(message);
      outcome = await loop('agent');
    }
  }

  /** 沒按確認：會改資料的工具各回一句「沒有執行」，同一則裡只查資料的工具照常執行（書的 confirm 節點）。 */
  function refuse(writes: ToolCall[], ai: ModelMessage | undefined): void {
    for (const call of ai?.toolCalls ?? []) {
      const isWrite = writes.some((w) => w.id === call.id);
      const result = isWrite
        ? `顧客沒有按確認，${describe(call)} 沒有執行。`
        : runTool(call.name, call.args, MEMBER, bo, (q) => knowledge.shop.top(q));
      s.msgs.push({ role: 'tool', content: result, toolCallId: call.id });
      s.papers.push({ kind: 'tool', title: TOOL_LABEL[call.name] ?? call.name, text: result, ...zh });
    }
  }
  async function declined(writes: ToolCall[], ai: ModelMessage | undefined): Promise<'answer' | 'paused'> {
    refuse(writes, ai);
    return loop('agent');
  }

  // ---------- 等讀者按確認：這一輪到此為止 ----------
  if (outcome === 'paused') {
    const ai = s.msgs.findLast((m) => m.role === 'assistant');
    const calls = (ai?.toolCalls ?? []).filter((c) => WRITE_TOOLS.has(c.name));
    const id = `confirm_${s.stepId}`;
    trace.emit({ type: 'confirm', id, calls });
    const hold: PendingConfirm = {
      id,
      calls,
      scratch: { ...s, seq: trace.seq, totals: { ...trace.totals } } satisfies Scratch,
    };
    return {
      kind: 'paused',
      state: {
        ...state,
        role,
        messages,
        backoffice: bo.toState(),
        turn: trace.turn,
        pending: hold,
        ...(handoff ? { handoff } : {}),
      },
    };
  }

  // ---------- 出口檢查（模型寫了回答才有東西可以檢查） ----------
  if (!offline && live && !fixed && !blocked) {
    const draft = finalText;
    alive();
    await trace.step('exit-links', 'program', () => {
      const [text, removed] = stripLinks(draft, role === 'guide' ? () => false : oursOf([SITE]));
      finalText = text;
      return {
        status: 'ok',
        source: { file: SHOP_PY, symbol: 'strip_links' },
        sections: [
          rule(role === 'guide' ? 'exitLinksGuide' : 'exitLinks'),
          ...(removed.length ? [sec('input', draft), sec('output', text)] : []),
        ],
        data: { removed },
      };
    });
    // 承諾檢查只在小晴這個角色跑；已經轉給真人的回答也一樣要過（書 6.5、6.6）
    if (role === 'shop' && canCall()) {
      await trace.step('exit-promise', 'model', async () => {
        const facts =
          s.msgs
            .filter((m) => m.role === 'tool')
            .map((m) => m.content)
            .join('\n') || '（無）';
        const body = `【文件】\n${live.allDocs}\n\n【系統在這段對話裡提供的事實】\n${facts}\n\n【準備送出的回答】\n${finalText}`;
        const resp = await invoke('exit', live.exit, [{ role: 'user', content: body }]);
        const v = parseJson(resp.text);
        const toHuman = v['判斷'] === '轉真人';
        const reason = typeof v['理由'] === 'string' ? v['理由'] : '';
        if (toHuman) {
          finalText = handoffText(by);
          fixed = true;
          if (!handoff) handoff = `回答裡有文件沒寫的承諾：${reason}`;
        }
        return {
          status: 'ok',
          ...billed(resp, 'exit'),
          source: { file: XQ_PY, symbol: 'EXIT_PROMPT' },
          sections: [
            sec('system', live.exit, { tokens: estimateTokens(live.exit), ...zh }),
            sec('input', body, { tokens: estimateTokens(body), ...zh }),
            sec('output', resp.text),
          ],
          data: { verdict: toHuman ? 'handoff' : 'pass', reason },
        };
      });
    }
  }

  // ---------- 轉真人：寫交接摘要（這段對話第一次轉的時候） ----------
  if (handoff && !handedAtStart) {
    const ask = !offline && live && canCall();
    await trace.step('handoff', ask ? 'model' : 'program', async () => {
      // 被入口擋下的那幾句不給模型看（R6），交接摘要也一樣
      const said = withoutBlocked(messages)
        .filter((m) => m.from === 'reader')
        .map((m) => m.text)
        .join('\n');
      const resp =
        ask && live ? await invoke('wants', live.wants, [{ role: 'user', content: said }]) : undefined;
      const summary = handoffSummary(handoff, s.calls, s.created, null, resp?.text.trim() ?? '', by);
      return {
        status: 'ok',
        ...(resp ? billed(resp, 'wants') : {}),
        source: { file: SHOP_PY, symbol: 'handoff_summary' },
        sections: [
          rule(resp ? 'handoff' : 'handoffNoModel'),
          ...(resp && live
            ? [
                sec('system', live.wants, { tokens: estimateTokens(live.wants), ...zh }),
                sec('input', said, { tokens: estimateTokens(said) }),
                sec('output', resp.text),
              ]
            : []),
          sec('summary', JSON.stringify(summary, null, 1), zh),
        ],
        data: { reason: handoff, replyBy: by, summary },
      };
    });
    // 沒接模型時沒有小晴寫的回答：轉真人就放書裡寫死的那一句
    if (offline && !fixed) {
      finalText = handoffText(by);
      fixed = true;
    }
  }

  // ---------- 回答 ----------
  let answer: Answer;
  if (fixed) {
    answer = { role, source: 'fixed', text: finalText, papers: offline ? s.papers : [], actions: [], ...zh };
  } else if (!offline) {
    answer = {
      role,
      source: 'live',
      text: finalText,
      papers: [],
      actions: s.actions,
      ...(served ? { model: served } : {}),
    };
  } else {
    // 沒接模型：不替小晴編話。書裡登記過、文件也對得上的問題放實測的原話，其餘只放文件原文和工具回傳
    const names = s.passages.map((p) => p.name);
    const hit =
      role === 'shop' && !state.messages.length && !s.papers.length
        ? kb.recorded.find((r) => r.ask === message && r.needs.every((n) => names.includes(n)))
        : undefined;
    // 跟店裡和這本書都無關：不放文件，也不替小晴編一句「不知道」
    const docs: Paper[] = (s.route === 'none' ? [] : s.passages).map((p) => ({
      kind: 'doc',
      title: p.name,
      text: p.text,
    }));
    answer = {
      role,
      source: hit ? 'recorded' : 'verbatim',
      text: hit?.quote ?? '',
      papers: s.papers.length ? s.papers : docs,
      actions: s.actions,
    };
  }
  messages.push({ from: 'assistant', role, text: answer.text });

  const { pending: _done, handoff: _was, ...rest } = state;
  void _done;
  void _was;
  return {
    kind: 'answer',
    answer,
    route: s.route,
    blocked,
    question: s.question,
    state: {
      ...rest,
      role,
      messages,
      backoffice: bo.toState(),
      turn: trace.turn,
      ...(handoff ? { handoff } : {}),
    },
  };
}

/** 這一輪收尾：回答、（接了模型時）今天的額度、狀態、合計。 */
export const finishTurn = (
  trace: Trace,
  result: GraphResult,
  budget?: Extract<AssistantEvent, { type: 'budget' }>,
): void => {
  if (result.kind === 'aborted') return;
  if (result.kind === 'answer') trace.emit({ type: 'answer', answer: result.answer });
  if (budget && result.kind === 'answer') trace.emit(budget);
  trace.emit({ type: 'state', state: result.state });
  if (result.kind !== 'paused')
    trace.emit({ type: 'turn-end', turn: trace.turn, totals: { ...trace.totals } });
};
