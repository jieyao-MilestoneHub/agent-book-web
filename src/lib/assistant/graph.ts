/**
 * 一輪對話的狀態機。移植自書的 ch_06/code/xiaoqing.py 的 build_graph：
 * 小晴想下一步（agent）、請顧客確認（confirm）、執行工具（tools）、停下來（stop）、出口檢查（exit）、轉真人（handoff）。
 *
 * 這個檔案是整張圖的走法：從哪裡開始、走到哪一步、在哪裡停。每一步怎麼做在旁邊的檔案：
 * graph-steps.ts（入口檢查、找資料、想下一步）、graph-tools.ts（執行工具、確認、停下來）、
 * graph-finish.ts（出口檢查、交接摘要、回答）；這一輪手上的東西在 turn.ts。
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
import { answerOf, exitChecks, writeHandoff } from './graph-finish';
import { entry, retrieve } from './graph-steps';
import { closeConfirm, lastWrites, loop, refuse, runTools } from './graph-tools';
import { BLOCK_TEXT } from './guards';
import { isResume, isScratch, type Scratch } from './scratch';
import { Aborted, Turn, type GraphDeps } from './turn';
import type { Trace } from './turn-trace';
import type {
  Answer,
  AssistantEvent,
  ConversationState,
  PendingConfirm,
  Role,
  Route,
  TurnInput,
} from './types';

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

/** 這一段跑完是有了回答，還是停下來等讀者按確認。 */
type Outcome = 'answer' | 'paused';

export async function runGraph(input: TurnInput, deps: GraphDeps, trace: Trace): Promise<GraphResult> {
  try {
    return await run(input, deps, trace);
  } catch (error) {
    if (error instanceof Aborted) return { kind: 'aborted' };
    throw error;
  }
}

async function run(input: TurnInput, deps: GraphDeps, trace: Trace): Promise<GraphResult> {
  const t = new Turn(input, deps, trace);
  const held = t.state.pending?.scratch;
  const resuming = isResume(input) && isScratch(held);

  if (!resuming && !t.message) {
    const { pending: _stale, ...rest } = t.state;
    void _stale;
    return { kind: 'noop', state: input.confirm ? rest : t.state };
  }

  const outcome = resuming ? await afterConfirm(t, held) : await newMessage(t);
  if (outcome === 'paused') return paused(t);

  await exitChecks(t);
  await writeHandoff(t);
  return answered(t);
}

/** 起點之一：讀者回覆了上一輪的確認。從那一輪留下的進度接著跑。 */
async function afterConfirm(t: Turn, held: Scratch): Promise<Outcome> {
  t.s = structuredClone(held);
  const approved = t.input.confirm?.approved === true;
  const { ai, writes } = closeConfirm(t, t.s, approved);
  // 等確認的時候對話可能已經轉給真人；狀態以帶上來的為準
  if (approved) return loop(t, await runTools(t, new Set(writes.map((c) => c.id))));
  refuse(t, writes, ai);
  return loop(t, 'agent');
}

/**
 * 畫面上還在等確認，讀者卻打了新的一句：照書當成沒按確認，新的這句接在後面。
 * 回傳有沒有接上一輪的進度。
 */
function carryDeclined(t: Turn): boolean {
  const old = t.state.pending?.scratch;
  if (!isScratch(old)) return false;
  const { ai, writes } = closeConfirm(t, old, false);
  t.s.msgs = [...old.msgs];
  t.s.calls = [...old.calls];
  t.s.created = [...old.created];
  refuse(t, writes, ai);
  // 上一輪沒執行的事已經寫在確認那一步，這一輪的紙上只放新問題的資料
  t.s.papers = [];
  t.s.msgs.push({ role: 'user', content: t.message });
  t.base = [...t.messages];
  return true;
}

/** 起點之二：讀者說了新的一句。入口檢查 → 分流 → 找資料 → 想下一步。 */
async function newMessage(t: Turn): Promise<Outcome> {
  const carried = carryDeclined(t);
  t.messages.push({ from: 'reader', text: t.message });
  if (!carried) t.base = [...t.messages];
  await entry(t, t.message);
  if (t.blocked) {
    t.finalText = BLOCK_TEXT;
    t.fixed = true;
    return 'answer';
  }
  const next: Role = t.s.route === 'none' ? t.role : t.s.route;
  if (next !== t.role) {
    t.trace.emit({ type: 'role', role: next, previous: t.role });
    t.role = next;
    if (carried) {
      // 換了角色，上一輪小晴辦到一半的事不帶給導覽
      t.s.msgs = [];
      t.base = [...t.messages];
    }
  }
  await retrieve(t, t.message);
  return loop(t, 'agent');
}

/** 等讀者按確認：這一輪到此為止，進度交給瀏覽器保管。 */
function paused(t: Turn): GraphResult {
  const { trace } = t;
  const { writes: calls } = lastWrites(t.s.msgs);
  const id = `confirm_${t.s.stepId}`;
  trace.emit({ type: 'confirm', id, calls });
  const hold: PendingConfirm = {
    id,
    calls,
    scratch: { ...t.s, seq: trace.seq, totals: { ...trace.totals } } satisfies Scratch,
  };
  return {
    kind: 'paused',
    state: {
      ...t.state,
      role: t.role,
      messages: t.messages,
      backoffice: t.bo.toState(),
      turn: trace.turn,
      pending: hold,
      ...(t.handoff ? { handoff: t.handoff } : {}),
    },
  };
}

/** 有了回答：接進對話，交出新的狀態。上一輪的確認和轉真人的原因不照抄，照這一輪的結果重寫。 */
function answered(t: Turn): GraphResult {
  const answer = answerOf(t);
  t.messages.push({ from: 'assistant', role: t.role, text: answer.text });
  const { pending: _done, handoff: _was, ...rest } = t.state;
  void _done;
  void _was;
  return {
    kind: 'answer',
    answer,
    route: t.s.route,
    blocked: t.blocked,
    question: t.s.question,
    state: {
      ...rest,
      role: t.role,
      messages: t.messages,
      backoffice: t.bo.toState(),
      turn: t.trace.turn,
      ...(t.handoff ? { handoff: t.handoff } : {}),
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
