import { describe, expect, it } from 'vitest';
import { FIXTURES, type FixtureName } from '../../../src/lib/assistant/fixtures';
import type { AssistantEvent, TurnTotals } from '../../../src/lib/assistant/types';
import {
  costSegments,
  emptyTurn,
  isRetry,
  reconcile,
  reduceTurn,
  shownTotals,
  stopTurn,
  sumSteps,
  turnOf,
  waterfall,
} from '../../../src/scripts/assistant-trace/model';

const NAMES = Object.keys(FIXTURES) as FixtureName[];
const all = (name: FixtureName): AssistantEvent[] => FIXTURES[name].flat();
const endOf = (name: FixtureName): TurnTotals => {
  const end = all(name).find((e) => e.type === 'turn-end');
  if (end?.type !== 'turn-end') throw new Error('範例沒有 turn-end');
  return end.totals;
};
const stepIds = (name: FixtureName): string[] => [
  ...new Set(all(name).flatMap((e) => (e.type === 'step' ? [e.step.id] : []))),
];

describe('一輪的事件整理成時間線', () => {
  for (const name of NAMES) {
    it(`${name}：每個步驟一列，照發生的順序，合計等於 turn-end`, () => {
      const turn = turnOf(all(name));
      expect(turn.steps.map((s) => s.id)).toEqual(stepIds(name));
      expect(turn.phase).toBe('done');
      expect(turn.current).toBeUndefined();
      expect(shownTotals(turn)).toEqual({ totals: endOf(name), partial: false });
    });

    it(`${name}：模型呼叫次數、token、花費跟各步驟加起來一致`, () => {
      const sum = sumSteps(turnOf(all(name)).steps);
      const end = endOf(name);
      expect(sum.modelCalls).toBe(end.modelCalls);
      expect(sum.inputTokens).toBe(end.inputTokens);
      expect(sum.outputTokens).toBe(end.outputTokens);
      expect(sum.costUsd).toBeCloseTo(end.costUsd, 9);
    });
  }

  it('核對：三段範例完全一致', () => {
    for (const name of ['shipping', 'over-budget', 'guide'] as const)
      expect(reconcile(turnOf(all(name))), name).toEqual([]);
  });

  it('核對：兩段範例的秒數對不上，照實列出差多少', () => {
    expect(reconcile(turnOf(all('return-shoes')))).toEqual([{ field: 'ms', sum: 13006, total: 12998 }]);
    expect(reconcile(turnOf(all('blocked')))).toEqual([{ field: 'ms', sum: 1029, total: 1034 }]);
  });

  it('固定規則決定的步驟不算模型呼叫', () => {
    const turn = turnOf(all('over-budget'));
    expect(turn.mode).toBe('offline');
    expect(turn.fallback).toBe('budget');
    expect(sumSteps(turn.steps)).toMatchObject({ modelCalls: 0, costUsd: 0 });
  });
});

describe('進行中、等確認、接下去', () => {
  it('step-start 之後知道現在走到哪一步，結果回來就清掉', () => {
    const events = all('return-shoes');
    const at = events.findIndex((e) => e.type === 'step-start' && e.kind === 'tool');
    const during = turnOf(events.slice(0, at + 1));
    expect(during.phase).toBe('running');
    expect(during.current).toMatchObject({
      kind: 'tool',
      actor: 'program',
      tool: 'check_return_eligibility',
    });
    expect(turnOf(events.slice(0, at + 2)).current).toBeUndefined();
  });

  it('停下來等確認：還沒有合計，用到目前為止的步驟加起來', () => {
    const [first = []] = FIXTURES['return-shoes'];
    const waiting = turnOf(first);
    expect(waiting.phase).toBe('waiting');
    expect(waiting.steps).toHaveLength(7);
    expect(shownTotals(waiting).partial).toBe(true);
    expect(shownTotals(waiting).totals.modelCalls).toBe(3);
    // finish() 在等確認時不定案
    expect(stopTurn(waiting)).toBe(waiting);
  });

  it('按下確認後接在同一輪：同一個 id 的步驟取代原本那一列', () => {
    const [first = [], second = []] = FIXTURES['return-shoes'];
    const waiting = turnOf(first);
    const resumed = reduceTurn(waiting, second[0]!);
    expect(resumed.phase).toBe('running');
    expect(resumed.steps).toHaveLength(7);
    const confirm = resumed.steps.find((s) => s.id === '1-7');
    expect(confirm).toMatchObject({ kind: 'confirm', status: 'ok', ms: 6200 });
    const done = second.reduce(reduceTurn, waiting);
    expect(done.steps).toHaveLength(12);
    expect(done.phase).toBe('done');
  });

  it('沒有 turn-end 就結束：標成沒跑完，數字用各步驟加起來的', () => {
    const cut = all('shipping').slice(0, 6);
    const stopped = stopTurn(turnOf(cut));
    expect(stopped.phase).toBe('stopped');
    expect(stopped.current).toBeUndefined();
    expect(shownTotals(stopped)).toEqual({ totals: sumSteps(stopped.steps), partial: true });
    expect(reconcile(stopped)).toEqual([]);
  });

  it('已經結束的一輪，finish() 不改任何東西', () => {
    const done = turnOf(all('guide'));
    expect(stopTurn(done)).toBe(done);
    expect(stopTurn(emptyTurn()).phase).toBe('idle');
  });
});

describe('瀑布圖：所有步驟共用一條時間軸', () => {
  for (const name of NAMES) {
    it(`${name}：每一步的起點是前面各步驟加起來的時間，橫條不超出軸`, () => {
      const turn = turnOf(all(name));
      const whole = Math.max(endOf(name).ms, sumSteps(turn.steps).ms);
      const spans = waterfall(turn.steps, endOf(name).ms);
      expect(spans.map((s) => s.id)).toEqual(turn.steps.map((s) => s.id));
      let at = 0;
      turn.steps.forEach((step, i) => {
        const span = spans[i]!;
        expect(span.start).toBeCloseTo(at / whole, 9);
        expect(span.len).toBeCloseTo(step.ms / whole, 9);
        expect(span.start + span.len).toBeLessThanOrEqual(1 + 1e-9);
        at += step.ms;
      });
    });
  }
  it('最久的那一步橫條最長', () => {
    const turn = turnOf(all('shipping'));
    const spans = waterfall(turn.steps, endOf('shipping').ms);
    const longest = spans.reduce((a, b) => (b.len > a.len ? b : a));
    expect(longest.id).toBe('1-4');
    expect(longest.len).toBeCloseTo(2740 / 4204, 3);
  });
  it('極短的步驟至少畫出一個刻度，而且不會被推到軸外', () => {
    const turn = turnOf(all('shipping'));
    for (const span of waterfall(turn.steps, endOf('shipping').ms, 0.01)) {
      expect(span.len).toBeGreaterThanOrEqual(0.01);
      expect(span.start + span.len).toBeLessThanOrEqual(1 + 1e-9);
      expect(span.start).toBeGreaterThanOrEqual(0);
    }
  });
  it('還沒有任何步驟、或時間都是 0 時不除以 0', () => {
    expect(waterfall([], 0)).toEqual([]);
    const zero = turnOf(all('shipping')).steps.map((s) => ({ ...s, ms: 0 }));
    expect(waterfall(zero, 0).every((s) => s.start === 0 && s.len === 0)).toBe(true);
  });
});

describe('合計列的花費佔比', () => {
  it('有花費的步驟各一段，照順序，加起來是 1', () => {
    const turn = turnOf(all('return-shoes'));
    const segs = costSegments(turn.steps);
    expect(segs.map((s) => s.id)).toEqual(turn.steps.filter((s) => (s.costUsd ?? 0) > 0).map((s) => s.id));
    expect(segs).toHaveLength(5);
    expect(segs.reduce((a, s) => a + s.share, 0)).toBeCloseTo(1, 9);
    expect(segs.find((s) => s.id === '1-9')?.share).toBeCloseTo(0.0024 / 0.0072, 6);
  });
  it('沒有接模型的那一輪沒有任何一段', () => {
    expect(costSegments(turnOf(all('over-budget')).steps)).toEqual([]);
  });
});

describe('重試', () => {
  it('同一個工具上一次失敗，這一次就是重試；範例裡沒有重試', () => {
    const tool = turnOf(all('return-shoes')).steps.find((s) => s.kind === 'tool');
    if (tool?.kind !== 'tool') throw new Error('範例沒有工具步驟');
    const failed = { ...tool, id: 'a', status: 'failed' as const };
    const again = { ...tool, id: 'b' };
    expect(isRetry([failed, again], 1)).toBe(true);
    expect(isRetry([failed, again], 0)).toBe(false);
    expect(isRetry([tool, again], 1)).toBe(false);
    const turn = turnOf(all('return-shoes'));
    expect(turn.steps.some((_, i) => isRetry(turn.steps, i))).toBe(false);
  });
});
