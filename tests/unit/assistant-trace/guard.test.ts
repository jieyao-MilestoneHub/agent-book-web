/**
 * 攻擊測試：後端（或冒充後端的人）送來形狀不對的事件時，checkEvent 一律退回，
 * 壞的數字進不了合計。對應 docs/assistant-security.md 的 R11、R12。
 */
import { describe, expect, it } from 'vitest';
import { FIXTURES, type FixtureName } from '../../../src/lib/assistant/fixtures';
import type { AssistantEvent, TraceStep } from '../../../src/lib/assistant/types';
import { checkEvent } from '../../../src/scripts/assistant-trace/guard';
import { ledgerOf } from '../../../src/scripts/assistant-trace/ledger-model';
import { shownTotals, turnOf } from '../../../src/scripts/assistant-trace/model';

const NAMES = Object.keys(FIXTURES) as FixtureName[];
const shipping = FIXTURES.shipping.flat();
const stepOf = (kind: TraceStep['kind'], name: FixtureName = 'return-shoes'): TraceStep => {
  for (const e of FIXTURES[name].flat()) if (e.type === 'step' && e.step.kind === kind) return e.step;
  throw new Error(`範例 ${name} 沒有 ${kind} 這一步`);
};
/** 把一步的幾個欄位換掉，包成事件。值故意不照型別，所以回傳 unknown。 */
const stepWith = (step: TraceStep, patch: Record<string, unknown>): unknown => ({
  type: 'step',
  step: { ...step, ...patch },
});
const model = stepOf('think');

describe('合格的事件原樣通過', () => {
  it('五段範例的每一個事件都合格，回傳的就是同一個物件', () => {
    for (const name of NAMES) for (const e of FIXTURES[name].flat()) expect(checkEvent(e), name).toBe(e);
  });
  it('存成 JSON 再讀回來（還原對話時）也合格', () => {
    for (const e of JSON.parse(JSON.stringify(shipping)) as unknown[]) expect(checkEvent(e)).toEqual(e);
  });
  it('邊界：毫秒、花費、token 剛好是 0 可以', () => {
    const zero = stepWith(model, { ms: 0, costUsd: 0, usage: { inputTokens: 0, outputTokens: 0 } });
    expect(checkEvent(zero)).toEqual(zero);
  });
});

describe('不是事件的東西一律退回', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['字串', '{"type":"step"}'],
    ['數字', 42],
    ['陣列', [{ type: 'turn-start', turn: 1, mode: 'live' }]],
    ['沒有 type 的物件', { turn: 1 }],
    ['type 不是字串', { type: 7 }],
    ['不認得的 type', { type: 'run-script', code: 'alert(1)' }],
  ])('%s', (_, value) => {
    expect(checkEvent(value)).toBeUndefined();
  });
});

describe('步驟：缺欄位或型別不對就退回', () => {
  it.each([
    ['沒有 step', { type: 'step' }],
    ['step 是字串', { type: 'step', step: 'x' }],
    ['id 是空字串', stepWith(model, { id: '' })],
    ['id 是數字', stepWith(model, { id: 3 })],
    ['不認得的 kind', stepWith(model, { kind: 'exec' })],
    ['不認得的 actor', stepWith(model, { actor: 'attacker' })],
    ['不認得的 status', stepWith(model, { status: 'pwned' })],
    ['沒有 sections', stepWith(model, { sections: undefined })],
    ['sections 是字串', stepWith(model, { sections: '<img src=x>' })],
    ['section 的 key 不認得', stepWith(model, { sections: [{ key: 'html', text: 'x' }] })],
    ['section 的 text 是物件', stepWith(model, { sections: [{ key: 'output', text: { a: 1 } }] })],
    ['沒有 data', stepWith(model, { data: undefined })],
    ['data 的形狀是別種步驟的', stepWith(model, { data: stepOf('tool').data })],
    ['model 是物件', stepWith(model, { model: { name: 'x' } })],
    ['source 少了 symbol', stepWith(model, { source: { file: 'a.py' } })],
    ['工具的 call 沒有 name', stepWith(stepOf('tool'), { data: { call: {}, result: '', write: false } })],
    [
      '找資料的 top 不是陣列',
      stepWith(stepOf('retrieve'), { data: { ...stepOf('retrieve').data, top: 'x' } }),
    ],
    [
      '文件段落的 text 是數字',
      stepWith(stepOf('retrieve'), {
        data: { ...stepOf('retrieve').data, top: [{ name: 'a', text: 1, rank: 1, score: 1, kb: 'shop' }] },
      }),
    ],
  ])('%s', (_, value) => {
    expect(checkEvent(value)).toBeUndefined();
  });
});

describe('步驟：壞的數字進不了合計', () => {
  it.each([
    ['ms 是負數', { ms: -1 }],
    ['ms 是 NaN', { ms: Number.NaN }],
    ['ms 是 Infinity', { ms: Number.POSITIVE_INFINITY }],
    ['ms 是字串', { ms: '1000' }],
    ['costUsd 是負數（想把合計扣回去）', { costUsd: -5 }],
    ['costUsd 是 NaN', { costUsd: Number.NaN }],
    ['輸入 token 是負數', { usage: { inputTokens: -1, outputTokens: 1 } }],
    ['輸出 token 是 NaN', { usage: { inputTokens: 1, outputTokens: Number.NaN } }],
    ['推理 token 是字串', { usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: '9' } }],
    ['turn 是負數', { turn: -1 }],
  ])('%s', (_, patch) => {
    expect(checkEvent(stepWith(model, patch))).toBeUndefined();
  });

  it('混進壞事件的一輪：合格的事件算出來的合計，跟沒有壞事件時一樣', () => {
    const bad: unknown[] = [
      stepWith(model, { id: '1-90', costUsd: -5 }),
      stepWith(model, { id: '1-91', ms: Number.NaN }),
      {
        type: 'turn-end',
        turn: 1,
        totals: { modelCalls: 1, inputTokens: 1, outputTokens: 1, costUsd: -1, ms: 1 },
      },
      { type: 'budget', spentUsd: Number.NaN, capUsd: 1, day: '2026-12-26' },
    ];
    const mixed = [...shipping.slice(0, 4), ...bad, ...shipping.slice(4)];
    const kept = mixed.flatMap((e): AssistantEvent[] => {
      const ok = checkEvent(e);
      return ok ? [ok] : [];
    });
    expect(kept).toEqual(shipping);
    expect(shownTotals(turnOf(kept))).toEqual(shownTotals(turnOf(shipping)));
    expect(ledgerOf(kept)).toEqual(ledgerOf(shipping));
  });
});

describe('其他事件', () => {
  const totals = { modelCalls: 1, inputTokens: 10, outputTokens: 5, costUsd: 0.001, ms: 900 };
  it('turn-end：五個合計都是不小於 0 的有限數字才收', () => {
    expect(checkEvent({ type: 'turn-end', turn: 1, totals })).toBeDefined();
    expect(checkEvent({ type: 'turn-end', turn: 1, totals: { ...totals, ms: 0, costUsd: 0 } })).toBeDefined();
    for (const field of Object.keys(totals))
      for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY, '1', undefined])
        expect(
          checkEvent({ type: 'turn-end', turn: 1, totals: { ...totals, [field]: value } }),
          field,
        ).toBeUndefined();
    expect(checkEvent({ type: 'turn-end', turn: 1 })).toBeUndefined();
  });
  it('budget：已用金額和上限都不能是負數或 NaN；上限是 0 是合格的數字，量表畫不畫由花費列決定', () => {
    const budget = { type: 'budget', spentUsd: 0.4, capUsd: 1, day: '2026-12-26' };
    expect(checkEvent(budget)).toBeDefined();
    expect(checkEvent({ ...budget, spentUsd: 0 })).toBeDefined();
    expect(checkEvent({ ...budget, capUsd: 0 })).toBeDefined();
    expect(checkEvent({ ...budget, capUsd: -1 })).toBeUndefined();
    expect(checkEvent({ ...budget, spentUsd: -1 })).toBeUndefined();
    expect(checkEvent({ ...budget, capUsd: Number.NaN })).toBeUndefined();
    expect(checkEvent({ ...budget, day: 20261226 })).toBeUndefined();
  });
  it('turn-start、fallback、step-start：列舉值不對就退回', () => {
    expect(checkEvent({ type: 'turn-start', turn: 1, mode: 'live' })).toBeDefined();
    expect(checkEvent({ type: 'turn-start', turn: 1, mode: 'root' })).toBeUndefined();
    expect(checkEvent({ type: 'turn-start', turn: '1', mode: 'live' })).toBeUndefined();
    expect(checkEvent({ type: 'fallback', reason: 'error' })).toBeDefined();
    expect(checkEvent({ type: 'fallback', reason: '<script>' })).toBeUndefined();
    expect(checkEvent({ type: 'step-start', id: '1-1', kind: 'entry', actor: 'model' })).toBeDefined();
    expect(
      checkEvent({ type: 'step-start', id: '1-1', kind: 'entry', actor: 'model', tool: 7 }),
    ).toBeUndefined();
    expect(checkEvent({ type: 'step-start', id: '1-1', kind: 'shell', actor: 'model' })).toBeUndefined();
  });
  it('fallback：沒有簽章而退回（unsigned）是契約裡的原因，合格', () => {
    const unsigned = { type: 'fallback', reason: 'unsigned' };
    expect(checkEvent(unsigned)).toBe(unsigned);
  });
  it('turn-start 帶 restarted 原樣通過；這個欄位是視窗在讀，值不對也不會讓這一輪少了 turn-start', () => {
    const start = { type: 'turn-start', turn: 2, mode: 'live', model: 'gpt-test' };
    const restarted = { ...start, restarted: true };
    expect(checkEvent(restarted)).toBe(restarted);
    // 故意亂來：值不照契約。這條線不讀它，其餘欄位照樣檢查
    const odd = { ...start, restarted: '<script>' };
    expect(checkEvent(odd)).toBe(odd);
    expect(checkEvent({ ...odd, mode: 'root' })).toBeUndefined();
  });
  it('這條線不讀內容的事件（role、answer、state、confirm）只看 type，原樣通過', () => {
    for (const e of FIXTURES['return-shoes'].flat())
      if (e.type === 'role' || e.type === 'answer' || e.type === 'state' || e.type === 'confirm')
        expect(checkEvent(e)).toBe(e);
  });
});
