import { describe, expect, it } from 'vitest';
import { FIXTURES, type FixtureName } from '../../../src/lib/assistant/fixtures';
import type { AssistantEvent, TurnTotals } from '../../../src/lib/assistant/types';
import {
  costSegments,
  emptyTurn,
  MIN_DRAWABLE_TURN_MS,
  isFlat,
  isRetry,
  reconcile,
  reduceTurn,
  shownTotals,
  stopTurn,
  sumSteps,
  tailOnly,
  timeBars,
  turnOf,
  waitMs,
  waterfall,
} from '../../../src/scripts/assistant-trace/model';
import { midway } from './midway';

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
    expect(waiting.steps).toHaveLength(8);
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
    expect(resumed.steps).toHaveLength(8);
    const confirm = resumed.steps.find((s) => s.id === '1-8');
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

describe('整輪太短就不畫比例橫條', () => {
  const shipping = turnOf(all('shipping'));
  it('沒接模型、每一步只有幾毫秒：不畫', () => {
    const quick = shipping.steps.map((s, i) => ({ ...s, ms: i === 1 ? 1 : 0 }));
    expect(isFlat(quick, 1)).toBe(true);
    // 照比例畫的話，1 毫秒的那一步會佔滿整條
    expect(waterfall(quick, 1)[1]?.len).toBe(1);
  });
  it('門檻是 0.05 秒：剛好到門檻就照畫；回報的合計和各步驟加總取大的來比', () => {
    expect(MIN_DRAWABLE_TURN_MS).toBe(50);
    const one = shipping.steps.slice(0, 1).map((s) => ({ ...s, ms: 49 }));
    expect(isFlat(one, 49)).toBe(true);
    expect(isFlat(one, 50)).toBe(false);
    expect(
      isFlat(
        one.map((s) => ({ ...s, ms: 50 })),
        0,
      ),
    ).toBe(false);
  });
  it('還沒有任何步驟不算', () => {
    expect(isFlat([], 0)).toBe(false);
  });
  it('還在跑的時候太短：先不畫，也先不下結論；結束後才說不畫', () => {
    const quick = all('over-budget');
    const running = turnOf(quick.filter((e) => e.type !== 'turn-end'));
    expect(running.phase).toBe('running');
    expect(timeBars(running)).toEqual({ state: 'pending', spans: new Map() });
    expect(timeBars(turnOf(quick))).toEqual({ state: 'none', spans: new Map() });
  });
  it('照畫的時候，每一步都有一條，最短也有一個刻度', () => {
    const bars = timeBars(shipping);
    expect(bars.state).toBe('drawn');
    expect([...bars.spans.keys()]).toEqual(shipping.steps.map((s) => s.id));
    for (const span of bars.spans.values()) expect(span.len).toBeGreaterThanOrEqual(0.008);
  });
  it('範例：接了模型的幾段照畫，額度用完那一段（整輪 0.01 秒）不畫', () => {
    for (const name of NAMES) {
      const turn = turnOf(all(name));
      expect(isFlat(turn.steps, endOf(name).ms), name).toBe(name === 'over-budget');
    }
  });
});

describe('跑到一半才退回沒接模型的版本', () => {
  it('一輪只有一個 turn-start；先前接模型跑過的步驟留著，後面接著是程式的步驟', () => {
    const { events, head, tail } = midway();
    expect(events.filter((e) => e.type === 'turn-start')).toHaveLength(1);
    const turn = turnOf(events);
    expect(turn.phase).toBe('done');
    expect(turn.mode).toBe('live');
    expect(turn.fallback).toBe('error');
    expect(turn.stepsBeforeFallback).toBe(head.length);
    expect(turn.steps.map((s) => s.id)).toEqual([...head, ...tail].map((s) => s.id));
    expect(turn.steps.map((s) => s.id)).toEqual(turn.steps.map((_, i) => `1-${i + 1}`));
    // 前面有一步真的呼叫了模型；退回之後沒有任何一步呼叫模型
    expect(turn.steps.slice(0, head.length).some((s) => s.actor === 'model' && s.model !== 'rules')).toBe(
      true,
    );
    expect(turn.steps.slice(head.length).every((s) => s.actor === 'program' || s.model === 'rules')).toBe(
      true,
    );
  });
  it('回報的合計只算了退回之後的步驟：畫面的合計改用全部步驟加起來的，花費不少算', () => {
    const { events, head } = midway('tail');
    const turn = turnOf(events);
    const spent = head.reduce((a, s) => a + (s.costUsd ?? 0), 0);
    expect(spent).toBeGreaterThan(0);
    expect(turn.totals?.costUsd).toBe(0);
    expect(tailOnly(turn)).toBe(true);
    expect(shownTotals(turn)).toEqual({ totals: sumSteps(turn.steps), partial: false, tailOnly: true });
    expect(shownTotals(turn).totals.costUsd).toBeCloseTo(spent, 9);
    expect(shownTotals(turn).totals.modelCalls).toBe(1);
    // 這種情況另外用一句話說明，不列成「對不上」
    expect(reconcile(turn)).toEqual([]);
    // 花費只來自前面那一次模型呼叫
    expect(costSegments(turn.steps)).toEqual([{ id: '1-2', share: 1 }]);
    const spans = waterfall(turn.steps, shownTotals(turn).totals.ms);
    expect(spans.find((s) => s.id === '1-2')?.len).toBeGreaterThan(0.9);
  });
  it('回覆確認的那一段才退回：回報的合計只漏了一部分接模型的步驟，照樣改用全部步驟加起來的', () => {
    const { events, head, tail } = midway('tail');
    // 確認之前的合計接下去算，確認之後、退回之前的那一次模型呼叫（1-2）沒算進去
    const before = sumSteps(head.slice(0, 1));
    const after = sumSteps(tail);
    const reported = {
      modelCalls: before.modelCalls + after.modelCalls,
      inputTokens: before.inputTokens + after.inputTokens,
      outputTokens: before.outputTokens + after.outputTokens,
      costUsd: before.costUsd + after.costUsd,
      ms: before.ms + after.ms,
    };
    const turn = turnOf(events.map((e) => (e.type === 'turn-end' ? { ...e, totals: reported } : e)));
    expect(reported.costUsd).toBeLessThan(sumSteps(turn.steps).costUsd);
    expect(tailOnly(turn)).toBe(true);
    expect(shownTotals(turn).totals.costUsd).toBeCloseTo(sumSteps(turn.steps).costUsd, 9);
    expect(reconcile(turn)).toEqual([]);
  });
  it('故意亂來：沒有退回的一輪，回報的花費比各步驟少，不能悄悄改用加起來的，要列成對不上', () => {
    const turn = turnOf(
      all('shipping').map((e) => (e.type === 'turn-end' ? { ...e, totals: { ...e.totals, costUsd: 0 } } : e)),
    );
    expect(tailOnly(turn)).toBe(false);
    expect(shownTotals(turn).totals.costUsd).toBe(0);
    expect(reconcile(turn).map((m) => m.field)).toEqual(['costUsd']);
  });
  it('回報的合計已經算進前面的步驟：照回報的，不另外處理', () => {
    const turn = turnOf(midway('whole').events);
    expect(tailOnly(turn)).toBe(false);
    expect(shownTotals(turn)).toEqual({ totals: turn.totals, partial: false });
    expect(reconcile(turn)).toEqual([]);
  });
  it('額度檢查之後就退回、回報的合計是完整的（額度用完的範例）：照回報的', () => {
    const turn = turnOf(all('over-budget'));
    expect(turn.fallback).toBe('budget');
    expect(turn.stepsBeforeFallback).toBe(1);
    expect(tailOnly(turn)).toBe(false);
    expect(shownTotals(turn)).toEqual({ totals: endOf('over-budget'), partial: false });
  });
  it('還沒有任何步驟就退回，不算跑到一半', () => {
    const turn = turnOf([
      { type: 'turn-start', turn: 1, mode: 'offline' },
      { type: 'fallback', reason: 'unconfigured' },
    ]);
    expect(turn.fallback).toBe('unconfigured');
    expect(turn.stepsBeforeFallback).toBeUndefined();
  });
  it('還沒收到 turn-end：合計是到目前為止各步驟加起來的', () => {
    const { events } = midway();
    const turn = turnOf(events.slice(0, -1));
    expect(shownTotals(turn)).toEqual({ totals: sumSteps(turn.steps), partial: true });
  });
});

describe('後端把這一句當成新對話的第一句（turn-start 帶 restarted）', () => {
  it('時間線、合計、核對都跟不帶 restarted 的同一輪一樣', () => {
    const restarted = all('shipping').map((e) =>
      e.type === 'turn-start' ? { ...e, restarted: true as const } : e,
    );
    const turn = turnOf(restarted);
    expect(turn).toEqual(turnOf(all('shipping')));
    expect(turn.steps.map((s) => s.id)).toEqual(stepIds('shipping'));
    expect(shownTotals(turn)).toEqual({ totals: endOf('shipping'), partial: false });
    expect(reconcile(turn)).toEqual([]);
  });
});

describe('等讀者按確認的時間', () => {
  it('只算「請你確認」那一步', () => {
    expect(waitMs(turnOf(all('return-shoes')).steps)).toBe(6200);
    expect(waitMs(turnOf(all('shipping')).steps)).toBe(0);
  });
});

describe('合計列的花費佔比', () => {
  it('有花費的步驟各一段，照順序，加起來是 1', () => {
    const turn = turnOf(all('return-shoes'));
    const segs = costSegments(turn.steps);
    expect(segs.map((s) => s.id)).toEqual(turn.steps.filter((s) => (s.costUsd ?? 0) > 0).map((s) => s.id));
    expect(segs).toHaveLength(5);
    expect(segs.reduce((a, s) => a + s.share, 0)).toBeCloseTo(1, 9);
    expect(segs.find((s) => s.id === '1-10')?.share).toBeCloseTo(0.0024 / 0.0072, 6);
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
