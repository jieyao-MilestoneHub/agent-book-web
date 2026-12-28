/**
 * 一輪對話進行到一半時手上的東西：角色、對話、後台、這一輪的進度，以及每一步都要用的幾個動作
 * （呼叫模型、算這一次花多少、檢查讀者有沒有按停止）。
 *
 * 狀態機的每一步（graph-steps.ts、graph-tools.ts、graph-finish.ts）都拿同一個 Turn 讀寫，
 * 所以「這一輪現在走到哪」只有一份。書的 xiaoqing.py 把這些放在 LangGraph 的 state 裡。
 */
import { Backoffice, type BackofficeOptions } from './backoffice';
import { replyBy } from './guards';
import { bookLang, type Knowledge, type RuleKey } from './kb';
import { roundUsd } from './pricing';
import { newScratch, type Scratch } from './scratch';
import type { Trace } from './turn-trace';
import type {
  Actor,
  ChatMessage,
  ConversationState,
  DetailSection,
  Mode,
  ModelCallKind,
  ModelClient,
  ModelRequest,
  ModelResponse,
  Role,
  Route,
  SectionKey,
  ToolDef,
  TurnInput,
  Usage,
} from './types';

/** 書裡對應的兩個檔案，寫在每一步的「這段程式在書的哪裡」。 */
export const SHOP_PY = 'ch_06/code/shop.py';
export const XQ_PY = 'ch_06/code/xiaoqing.py';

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

/** 讀者按了停止。往外丟到 runGraph 才接住，中間每一步都不用各自處理。 */
export class Aborted extends Error {}

/** 步驟明細裡的一段：哪一種（提示、輸入、輸出…）、內容，和要不要標 token 數與語言。 */
export const sec = (
  key: SectionKey,
  text: string,
  extra: { tokens?: number; lang?: string } = {},
): DetailSection => ({
  key,
  text,
  ...extra,
});

export class Turn {
  readonly knowledge: Knowledge;
  readonly live: LiveConfig | undefined;
  /** 沒接模型：模型那幾步由固定規則做，回答只放書裡登記過的原話和文件原文。 */
  readonly offline: boolean;
  /** 「想」的那幾步是誰做的：沒接模型時是程式。 */
  readonly actor: Actor;
  /** 書的原文是繁體中文；頁面是別的語言時，原文要標 lang。 */
  readonly zh: { lang?: string };
  readonly clock: () => number;
  readonly maxFails: number;
  readonly maxModelCalls: number;
  /** 這一輪開始時的狀態，不含舊簽章。 */
  readonly state: Omit<ConversationState, 'sig'>;
  readonly bo: Backoffice;
  /** 轉真人時答應顧客「幾月幾日前回覆」的那一天。 */
  readonly by: string;
  readonly handedAtStart: boolean;
  /** 讀者這一輪打的字（回覆確認時是空的）。 */
  readonly message: string;

  /** 轉真人的原因；空字串是還沒轉。 */
  handoff: string;
  role: Role;
  messages: ChatMessage[];
  /** 送進模型的前幾輪對話（到這一輪顧客的第一句為止）。 */
  base: ChatMessage[];
  s: Scratch;
  finalText = '';
  /** 回答是書裡寫死的句子（擋下、轉真人），不是模型寫的。 */
  fixed = false;
  blocked = false;
  /** API 回報的模型版本（最後一次呼叫）。 */
  served = '';

  constructor(
    readonly input: TurnInput,
    readonly deps: GraphDeps,
    readonly trace: Trace,
  ) {
    this.knowledge = deps.knowledge;
    this.live = deps.live;
    this.offline = deps.mode === 'offline';
    this.actor = this.offline ? 'program' : 'model';
    this.zh = bookLang(deps.knowledge.locale);
    this.clock = deps.clock ?? (() => Date.now());
    this.maxFails = deps.maxFails ?? 3;
    this.maxModelCalls = deps.maxModelCalls ?? 6;
    // 簽章是 Worker 對「它上一次回傳的那份狀態」簽的。這一輪狀態會變，舊簽章不能跟著新狀態出去；
    // 接了模型的版本會在 Worker 重新簽，沒接模型的版本回傳的狀態就沒有簽章
    const { sig: _oldSig, ...state } = input.state;
    void _oldSig;
    this.state = state;
    this.bo = Backoffice.fromState(state.backoffice, deps.backoffice);
    this.by = replyBy(this.bo.today);
    this.handedAtStart = !!state.handoff;
    this.handoff = state.handoff ?? '';
    this.role = state.role;
    this.messages = [...state.messages];
    this.base = this.messages;
    this.message = input.message.trim();
    this.s = newScratch(this.role, trace.turn);
  }

  /** 步驟明細裡「為什麼這樣做」的那一段：從這一頁語言的說明裡拿，可以接好幾句。 */
  rule(...keys: RuleKey[]): DetailSection {
    return sec('rule', keys.map((k) => this.knowledge.kb.rules[k]).join(''));
  }

  /** 讀者按了停止就不再往下做。 */
  alive(): void {
    if (this.deps.signal?.aborted) throw new Aborted();
  }

  /** 模型呼叫：每一次都算進這一輪的次數。 */
  async invoke(request: ModelRequest): Promise<ModelResponse> {
    this.alive();
    this.s.modelCalls += 1;
    const { tools, ...rest } = request;
    const resp = await this.deps.model.invoke({ ...rest, ...(tools?.length ? { tools } : {}) });
    // 回答上寫的是負責回答的那個模型；檢查用的模型可能不同，不讓它蓋掉
    if (request.kind === 'agent' || !this.served) this.served = resp.model;
    return resp;
  }

  /** 模型那幾步共用的欄位：用量、花費、模型版本。沒接模型時只寫 model: 'rules'。 */
  billed(resp: ModelResponse, kind: ModelCallKind) {
    return this.offline || !this.live
      ? { model: resp.model }
      : {
          model: resp.model,
          usage: resp.usage,
          costUsd: roundUsd(this.live.costOf(resp.usage, kind, resp.model)),
        };
  }

  /** 這一輪還能不能再呼叫模型。 */
  canCall(): boolean {
    return this.s.modelCalls < this.maxModelCalls;
  }
}
