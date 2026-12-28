/**
 * 狀態機中段：執行工具、請顧客確認、停下來，以及把「想下一步」和「執行工具」串起來的迴圈。
 * 移植自書的 ch_06/code/xiaoqing.py：tools、confirm、stop 節點和它們之間的邊。
 *
 * 工具旁的檢查都在這裡：會改資料的工具沒有顧客的確認不執行，
 * 已經轉給真人之後不再改資料，同一個工具連續失敗就停下來。
 */
import { handoffNote, handoffReason, handoffText } from './guards';
import type { RuleKey } from './kb';
import type { Scratch } from './scratch';
import { BUSY, runTool } from './shop';
import { GUIDE_TOOLS, runSiteTool } from './site-kb';
import { MEMBER } from './state';
import { think } from './graph-steps';
import { TOOL_LABEL, WRITE_TOOLS } from './tool-defs';
import { sec, SHOP_PY, XQ_PY, type Turn } from './turn';
import type { ModelMessage, ToolCall, TraceStep } from './types';

/** 書的 describe()：工具的中文名稱加上參數。 */
const describe = (call: ToolCall): string =>
  `${TOOL_LABEL[call.name] ?? call.name}（${Object.values(call.args).map(String).join('、')}）`;

/** 小晴最後一次開口，和她在那一次要求的、會改資料的工具呼叫。 */
export const lastWrites = (msgs: ModelMessage[]): { ai: ModelMessage | undefined; writes: ToolCall[] } => {
  const ai = msgs.findLast((m) => m.role === 'assistant');
  return { ai, writes: (ai?.toolCalls ?? []).filter((c) => WRITE_TOOLS.has(c.name)) };
};

/** 跑一個店裡的工具；找文件用店內知識庫。 */
const runShopTool = (t: Turn, call: ToolCall): string =>
  runTool(call, { member: MEMBER, bo: t.bo, search: (q) => t.knowledge.shop.top(q) });

/** 一次工具呼叫的結果，和這一步在明細裡要寫的狀態與理由。 */
interface Ran {
  result: string;
  status: TraceStep['status'];
  why: RuleKey;
}

/** 執行一次工具呼叫前後的檢查。approved：顧客按了確認的那幾個呼叫的 id。 */
function runOne(t: Turn, call: ToolCall, approved: Set<string>): Ran {
  const { s } = t;
  const { name, args } = call;
  const write = WRITE_TOOLS.has(name);
  if (t.role === 'guide') {
    const out = runSiteTool(name, args, t.knowledge);
    const result = GUIDE_TOOLS.has(name) ? out.result : `沒有叫「${name}」的工具。`;
    if (out.action && !s.actions.some((a) => a.num === out.action?.num)) s.actions.push(out.action);
    s.calls.push([name, args, result]);
    return { result, status: 'ok', why: 'tool' };
  }
  if (write && !approved.has(call.id))
    return { result: '顧客還沒按確認，這個動作沒有執行。', status: 'blocked', why: 'toolNotApproved' };
  if (t.handoff && write)
    return {
      result: '這段對話已經轉給真人客服，這個動作交給真人處理，沒有執行。',
      status: 'blocked',
      why: 'toolHanded',
    };
  let result = runShopTool(t, call);
  let why: RuleKey = 'tool';
  s.calls.push([name, args, result]);
  const made = /^(退貨單|換貨單) ([RX]\d{7}) 已建立/.exec(result);
  if (made?.[2]) s.created.push(made[2]);
  const reason = handoffReason(name, result);
  if (reason && !t.handoff) {
    t.handoff = reason;
    result += handoffNote(reason, t.by);
    why = 'toolHandoff';
  }
  return { result, status: result === BUSY ? 'failed' : 'ok', why };
}

/** 執行小晴剛才要求的每一個工具，結果接回給她。回傳下一步：回去想，或因為連續失敗而停下來。 */
export async function runTools(t: Turn, approved: Set<string>): Promise<'agent' | 'stop'> {
  const ai = t.s.msgs.findLast((m) => m.role === 'assistant');
  for (const call of ai?.toolCalls ?? []) {
    t.alive();
    const { name, args } = call;
    await t.trace.step({ kind: 'tool', actor: 'program', tool: name }, () => {
      const { s } = t;
      const { result, status, why } = runOne(t, call, approved);
      s.fails[name] = result === BUSY ? (s.fails[name] ?? 0) + 1 : 0;
      s.msgs.push({ role: 'tool', content: result, toolCallId: call.id });
      const shopTool = t.role !== 'guide';
      if (shopTool) s.papers.push({ kind: 'tool', title: TOOL_LABEL[name] ?? name, text: result, ...t.zh });
      return {
        status,
        ...(shopTool ? { source: { file: SHOP_PY, symbol: 'run_tool' } } : {}),
        sections: [
          sec('args', JSON.stringify(args)),
          sec('result', result, shopTool ? t.zh : {}),
          t.rule(why),
        ],
        data: { call, result, write: WRITE_TOOLS.has(name) },
      };
    });
  }
  return Object.values(t.s.fails).some((n) => n >= t.maxFails) ? 'stop' : 'agent';
}

/** 沒按確認：會改資料的工具各回一句「沒有執行」，同一則裡只查資料的工具照常執行（書的 confirm 節點）。 */
export function refuse(t: Turn, writes: ToolCall[], ai: ModelMessage | undefined): void {
  for (const call of ai?.toolCalls ?? []) {
    const isWrite = writes.some((w) => w.id === call.id);
    const result = isWrite ? `顧客沒有按確認，${describe(call)} 沒有執行。` : runShopTool(t, call);
    t.s.msgs.push({ role: 'tool', content: result, toolCallId: call.id });
    t.s.papers.push({ kind: 'tool', title: TOOL_LABEL[call.name] ?? call.name, text: result, ...t.zh });
  }
}

/**
 * 把上一輪等確認的那一步補上結果：讀者按了確認、按了取消，或沒按就打了新的一句（照書當成沒按）。
 * held 是那一步留下的進度；等了多久照現在的時間算。
 */
export function closeConfirm(
  t: Turn,
  held: Scratch,
  approved: boolean,
): { ai: ModelMessage | undefined; writes: ToolCall[] } {
  const last = lastWrites(held.msgs);
  t.trace.put({
    id: held.stepId,
    turn: held.stepTurn,
    kind: 'confirm',
    actor: 'program',
    status: approved ? 'ok' : 'declined',
    ms: Math.max(0, Math.round(t.clock() - held.waitFrom)),
    source: { file: XQ_PY, symbol: 'confirm' },
    sections: [t.rule('confirm')],
    data: { calls: last.writes, approved },
  });
  return last;
}

/** 停下來：改成轉真人。why 是 stop（同一個工具連續失敗）或 stopCap（這一輪呼叫模型的次數到了上限）。 */
async function stop(t: Turn, why: 'stop' | 'stopCap'): Promise<void> {
  const failed = Object.entries(t.s.fails).find(([, n]) => n >= t.maxFails);
  await t.trace.step({ kind: 'stop', actor: 'program' }, () => ({
    status: 'failed',
    source: { file: XQ_PY, symbol: 'stop' },
    sections: [t.rule(why)],
    data: { tool: failed?.[0] ?? t.s.calls.at(-1)?.[0] ?? '', fails: failed?.[1] ?? 0 },
  }));
  t.finalText = handoffText(t.by);
  t.fixed = true;
  if (!t.handoff)
    t.handoff = why === 'stop' ? `同一個工具連續失敗 ${t.maxFails} 次` : '這一輪呼叫模型的次數到了上限';
}

/** 想下一步 ↔ 執行工具，直到有回答、要等確認、或停下來。 */
export async function loop(t: Turn, next: 'agent' | 'stop'): Promise<'answer' | 'paused'> {
  let step = next;
  for (;;) {
    t.alive();
    if (step === 'stop') {
      await stop(t, 'stop');
      return 'answer';
    }
    // 留一次給出口的承諾檢查
    if (!t.offline && t.s.modelCalls >= t.maxModelCalls - 1) {
      await stop(t, 'stopCap');
      return 'answer';
    }
    const resp = await think(t);
    t.s.msgs.push({
      role: 'assistant',
      content: resp.text,
      ...(resp.toolCalls.length ? { toolCalls: resp.toolCalls } : {}),
    });
    if (!resp.toolCalls.length) {
      t.finalText = resp.text;
      return 'answer';
    }
    const writes = t.role === 'shop' ? resp.toolCalls.filter((c) => WRITE_TOOLS.has(c.name)) : [];
    if (writes.length) {
      await t.deps.beforeConfirm?.({ route: t.s.route, question: t.s.question });
      const waiting = await t.trace.step({ kind: 'confirm', actor: 'program' }, () => ({
        status: 'waiting',
        source: { file: XQ_PY, symbol: 'confirm' },
        sections: [t.rule('confirm')],
        data: { calls: writes, approved: null },
      }));
      t.s.stepId = waiting.id;
      t.s.stepTurn = t.trace.turn;
      t.s.waitFrom = t.clock();
      return 'paused';
    }
    step = await runTools(t, new Set());
  }
}
