import { describe, expect, it } from 'vitest';
import { FIXTURES } from '../../../src/lib/assistant/fixtures';
import type { AssistantEvent } from '../../../src/lib/assistant/types';
import { ledgerOf } from '../../../src/scripts/assistant-trace/ledger-model';
import { midway } from './midway';

/** 把一段範例改成第 n 輪，拼成多輪的對話。 */
const asTurn = (events: AssistantEvent[], turn: number): AssistantEvent[] =>
  events.map((e) => {
    if (e.type === 'turn-start' || e.type === 'turn-end') return { ...e, turn };
    if (e.type === 'step') return { ...e, step: { ...e.step, turn, id: `${turn}-${e.step.id}` } };
    return e;
  });

describe('整段對話的花費列', () => {
  it('還沒有任何事件', () => {
    expect(ledgerOf([])).toEqual({ costUsd: 0, ms: 0 });
  });

  it('一輪：合計是 turn-end 回報的，額度用最新的 budget 事件', () => {
    expect(ledgerOf(FIXTURES.shipping.flat())).toEqual({
      costUsd: 0.0031,
      ms: 4204,
      budget: { spentUsd: 0.3731, capUsd: 1, day: '2026-12-26' },
    });
  });

  it('多輪：各輪的合計相加', () => {
    const events = [
      ...asTurn(FIXTURES.shipping.flat(), 1),
      ...asTurn(FIXTURES.guide.flat(), 2),
      ...asTurn(FIXTURES.blocked.flat(), 3),
    ];
    const ledger = ledgerOf(events);
    expect(ledger.costUsd).toBeCloseTo(0.0031 + 0.0025 + 0.0005, 9);
    expect(ledger.ms).toBe(4204 + 3946 + 1034);
    expect(ledger.budget?.spentUsd).toBe(0.5205);
    expect(ledger.fallback).toBeUndefined();
  });

  it('停在等確認的那一輪：先用已經回報的步驟加起來，結束後換成 turn-end 的合計', () => {
    const [first = [], second = []] = FIXTURES['return-shoes'];
    const waiting = ledgerOf(first);
    expect(waiting.costUsd).toBeCloseTo(0.0038, 9);
    expect(waiting.ms).toBe(8 + 880 + 2 + 1610 + 1 + 1480 + 3);
    expect(waiting.budget).toBeUndefined();
    expect(ledgerOf([...first, ...second])).toMatchObject({ costUsd: 0.0072, ms: 12998 });
  });

  it('額度用完：帶著退回的原因，花費是 0', () => {
    expect(ledgerOf(FIXTURES['over-budget'].flat())).toEqual({
      costUsd: 0,
      ms: 11,
      budget: { spentUsd: 0.9912, capUsd: 1, day: '2026-12-26' },
      fallback: 'budget',
    });
  });

  it('後面有一輪接上了模型，就不再說沒有接模型', () => {
    const events = [...asTurn(FIXTURES['over-budget'].flat(), 1), ...asTurn(FIXTURES.shipping.flat(), 2)];
    expect(ledgerOf(events).fallback).toBeUndefined();
    const reversed = [...asTurn(FIXTURES.shipping.flat(), 1), ...asTurn(FIXTURES['over-budget'].flat(), 2)];
    expect(ledgerOf(reversed).fallback).toBe('budget');
  });

  it('跑到一半退回：前面接模型的花費算進這段對話，並帶著退回的原因', () => {
    const { events, head, tail } = midway('tail');
    const spent = head.reduce((a, s) => a + (s.costUsd ?? 0), 0);
    const ledger = ledgerOf(events);
    expect(ledger.fallback).toBe('error');
    expect(ledger.costUsd).toBeCloseTo(spent, 9);
    expect(ledger.costUsd).toBeGreaterThan(0);
    expect(ledger.ms).toBe([...head, ...tail].reduce((a, s) => a + s.ms, 0));
    // 回報的合計本來就完整時，結果一樣
    expect(ledgerOf(midway('whole').events)).toEqual(ledger);
    // 後面再接一輪，前一輪的花費還在
    const next = asTurn(FIXTURES.blocked.flat(), 2);
    expect(ledgerOf([...events, ...next]).costUsd).toBeCloseTo(spent + 0.0005, 9);
  });

  it('回覆確認時才退回（unsigned）：等確認之前的步驟和花費留著，原因是 unsigned；下一輪接上模型就不再說', () => {
    // 步驟和數字借用退鞋子的範例，只在兩段中間插進後端的退回
    const [first = [], second = []] = FIXTURES['return-shoes'];
    const events: AssistantEvent[] = [...first, { type: 'fallback', reason: 'unsigned' }, ...second];
    const ledger = ledgerOf(events);
    expect(ledger.fallback).toBe('unsigned');
    expect(ledger).toMatchObject({ costUsd: 0.0072, ms: 12998 });
    // 邊界：只收到退回、還沒有任何一輪，原因照樣留著
    expect(ledgerOf([{ type: 'fallback', reason: 'unsigned' }])).toEqual({
      costUsd: 0,
      ms: 0,
      fallback: 'unsigned',
    });
    const next = asTurn(FIXTURES.shipping.flat(), 2);
    expect(ledgerOf([...events, ...next]).fallback).toBeUndefined();
    expect(ledgerOf([...events, ...next]).costUsd).toBeCloseTo(0.0072 + 0.0031, 9);
  });

  it('後端把這一句當成新對話的第一句（turn-start 帶 restarted）：這一輪照常算進合計，前一輪退回的原因不再適用', () => {
    const restarted = asTurn(FIXTURES.shipping.flat(), 2).map((e) =>
      e.type === 'turn-start' ? { ...e, restarted: true as const } : e,
    );
    const before = asTurn(FIXTURES['over-budget'].flat(), 1);
    const ledger = ledgerOf([...before, ...restarted]);
    expect(ledger).toEqual(ledgerOf([...before, ...asTurn(FIXTURES.shipping.flat(), 2)]));
    expect(ledger.fallback).toBeUndefined();
    expect(ledger.costUsd).toBeCloseTo(0.0031, 9);
    expect(ledger.ms).toBe(11 + 4204);
  });

  it('還原（一次給全部事件）跟逐一餵進來的結果一樣', () => {
    const events = [...asTurn(FIXTURES.shipping.flat(), 1), ...asTurn(FIXTURES['return-shoes'].flat(), 2)];
    const pushed: AssistantEvent[] = [];
    let last = ledgerOf(pushed);
    for (const event of events) {
      pushed.push(event);
      last = ledgerOf(pushed);
    }
    expect(ledgerOf(events)).toEqual(last);
    // 存進 sessionStorage 再讀回來也一樣
    expect(ledgerOf(JSON.parse(JSON.stringify(events)) as AssistantEvent[])).toEqual(last);
  });
});
