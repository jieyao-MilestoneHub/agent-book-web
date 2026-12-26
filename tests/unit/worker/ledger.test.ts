/**
 * 帳本：預留與結算、台北換日、超過上限就拒絕、同時進來的請求不會一起超支、限流、常見問題的累計。
 */
import { describe, expect, it } from 'vitest';
import { GPT_5_5_PRICING, costOf } from '../../../src/lib/assistant/pricing';
import type { ModelClient } from '../../../src/lib/assistant/types';
import { configOf } from '../../../worker/src/config';
import {
  applyOp,
  createMemoryStore,
  LedgerCore,
  localLedger,
  remoteLedger,
  RESERVATION_TTL_MS,
  taipeiDay,
  type LedgerOp,
} from '../../../worker/src/ledger';
import { BudgetExceeded, budgeted } from '../../../worker/src/pipeline';
import { say, USAGE } from '../assistant/helpers';

/** 2026-12-26 12:00（台北）。 */
const NOON = Date.UTC(2026, 11, 26, 4);
const make = (capUsd = 1, ratePerMinute = 3) => {
  const clock = { t: NOON };
  const store = createMemoryStore();
  const core = new LedgerCore(store, { capUsd, ratePerMinute, now: () => clock.t });
  return { clock, store, core };
};

describe('台北換日', () => {
  it('UTC 15:59 還是當天，16:00 就是台北的隔天', () => {
    expect(taipeiDay(Date.UTC(2026, 11, 26, 15, 59, 59))).toBe('2026-12-26');
    expect(taipeiDay(Date.UTC(2026, 11, 26, 16, 0, 0))).toBe('2026-12-27');
    expect(taipeiDay(Date.UTC(2026, 11, 31, 16, 0, 0))).toBe('2027-01-01');
  });

  it('換日後從 0 開始算，前一天的帳還在', () => {
    const { core, clock, store } = make();
    core.settle(core.reserve(0.5).id, 0.4);
    expect(core.status()).toMatchObject({ day: '2026-12-26', spentUsd: 0.4 });
    clock.t = Date.UTC(2026, 11, 26, 16, 0, 1);
    expect(core.status()).toMatchObject({ day: '2026-12-27', spentUsd: 0, reservedUsd: 0 });
    expect(store.spent('2026-12-26')).toBeCloseTo(0.4);
  });

  it('跨了午夜才回來的呼叫，錢記在預留的那一天', () => {
    const { core, clock, store } = make();
    const hold = core.reserve(0.2);
    clock.t = Date.UTC(2026, 11, 26, 16, 0, 30);
    expect(core.settle(hold.id, 0.1)).toMatchObject({ day: '2026-12-27', spentUsd: 0 });
    expect(store.spent('2026-12-26')).toBeCloseTo(0.1);
  });
});

describe('預留與結算', () => {
  it('預留佔住額度，結算後換成實際花的錢', () => {
    const { core } = make();
    const hold = core.reserve(0.3);
    expect(hold).toMatchObject({ ok: true, spentUsd: 0, reservedUsd: 0.3, capUsd: 1 });
    expect(core.status()).toMatchObject({ spentUsd: 0, reservedUsd: 0.3 });
    expect(core.settle(hold.id, 0.12)).toMatchObject({ spentUsd: 0.12, reservedUsd: 0 });
  });

  it('已經花的＋別人預留的＋這一次的，超過上限就拒絕；剛好等於上限可以', () => {
    const { core } = make();
    core.settle(core.reserve(0.5).id, 0.5);
    expect(core.reserve(0.3).ok).toBe(true);
    const refused = core.reserve(0.21);
    expect(refused).toMatchObject({ ok: false, id: '', spentUsd: 0.5, reservedUsd: 0.3 });
    expect(core.reserve(0.2).ok).toBe(true);
    expect(core.reserve(0.000001).ok).toBe(false);
  });

  it('呼叫失敗：結算 0 元，預留放掉', () => {
    const { core } = make();
    const hold = core.reserve(0.9);
    expect(core.reserve(0.2).ok).toBe(false);
    core.settle(hold.id, 0);
    expect(core.status()).toMatchObject({ spentUsd: 0, reservedUsd: 0 });
    expect(core.reserve(0.2).ok).toBe(true);
  });

  it('預留太久沒結算就放掉，不會卡住一整天', () => {
    const { core, clock } = make();
    core.reserve(0.9);
    clock.t += RESERVATION_TTL_MS + 1;
    expect(core.status().reservedUsd).toBe(0);
    expect(core.reserve(0.9).ok).toBe(true);
  });

  it('負數不放行', () => {
    expect(make().core.reserve(-1).ok).toBe(false);
  });
});

describe('同時進來的請求', () => {
  it('50 個請求一起來，放行的那幾個加起來不超過上限', async () => {
    const config = configOf({ DAILY_BUDGET_USD: '0.5' });
    const { core } = make(0.5);
    const ledger = localLedger(core);
    let calls = 0;
    const slow: ModelClient = {
      invoke: async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 5));
        return say('好');
      },
    };
    const model = budgeted(slow, ledger, config);
    const request = {
      kind: 'agent' as const,
      system: '系統提示',
      messages: [{ role: 'user' as const, content: '運費多少？' }],
    };
    const results = await Promise.allSettled(Array.from({ length: 50 }, () => model.invoke(request)));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const refused = results.filter(
      (r) => r.status === 'rejected' && r.reason instanceof BudgetExceeded,
    ).length;
    expect(ok).toBeGreaterThan(0);
    expect(ok + refused).toBe(50);
    expect(refused).toBeGreaterThan(0);
    // 被拒絕的沒有呼叫模型
    expect(calls).toBe(ok);
    const after = core.status();
    expect(after.reservedUsd).toBe(0);
    expect(after.spentUsd).toBeCloseTo(ok * costOf(USAGE, GPT_5_5_PRICING), 6);
    expect(after.spentUsd).toBeLessThanOrEqual(0.5);
  });

  it('模型丟錯：預留放掉，錯誤照樣往外丟', async () => {
    const { core } = make();
    const model = budgeted(
      { invoke: async () => Promise.reject(new Error('boom')) },
      localLedger(core),
      configOf({}),
    );
    await expect(model.invoke({ kind: 'entry', system: '', messages: [] })).rejects.toThrow('boom');
    expect(core.status()).toMatchObject({ spentUsd: 0, reservedUsd: 0 });
  });
});

describe('限流', () => {
  it('同一個來源一分鐘內超過次數就擋，過了一分鐘再放行；不同來源各算各的', () => {
    const { core, clock } = make(1, 3);
    expect([1, 2, 3, 4].map(() => core.allow('a'))).toEqual([true, true, true, false]);
    expect(core.allow('b')).toBe(true);
    clock.t += 60_000;
    expect(core.allow('a')).toBe(true);
  });
});

describe('常見問題的候選清單', () => {
  it('同一個問法、角色、語系累計次數，記第一次和最後一次的日期', () => {
    const { core, clock } = make();
    core.record({ question: '運費怎麼算？', role: 'shop', locale: 'zh-hant' });
    core.record({ question: '第 2 站在學什麼？', role: 'guide', locale: 'zh-hant' });
    clock.t += 24 * 3600_000;
    core.record({ question: '運費怎麼算？', role: 'shop', locale: 'zh-hant' });
    core.record({ question: '運費怎麼算？', role: 'shop', locale: 'en' });
    core.record({ question: '', role: 'shop', locale: 'en' });
    expect(core.faq()).toEqual([
      {
        question: '運費怎麼算？',
        role: 'shop',
        locale: 'zh-hant',
        count: 2,
        firstDay: '2026-12-26',
        lastDay: '2026-12-27',
      },
      {
        question: '第 2 站在學什麼？',
        role: 'guide',
        locale: 'zh-hant',
        count: 1,
        firstDay: '2026-12-26',
        lastDay: '2026-12-26',
      },
      {
        question: '運費怎麼算？',
        role: 'shop',
        locale: 'en',
        count: 1,
        firstDay: '2026-12-27',
        lastDay: '2026-12-27',
      },
    ]);
  });
});

describe('Worker 和 Durable Object 之間的傳遞', () => {
  it('remoteLedger 送出的操作，applyOp 照樣執行', async () => {
    const { core } = make();
    const ops: LedgerOp[] = [];
    const ledger = remoteLedger({
      fetch: async (_url, init) => {
        const op = JSON.parse(String(init.body)) as LedgerOp;
        ops.push(op);
        return Response.json(applyOp(core, op));
      },
    });
    const hold = await ledger.reserve(0.25);
    expect(hold.ok).toBe(true);
    expect(await ledger.settle(hold.id, 0.1)).toMatchObject({ spentUsd: 0.1, reservedUsd: 0 });
    expect(await ledger.allow('k')).toBe(true);
    await ledger.record({ question: '運費怎麼算？', role: 'shop', locale: 'zh-hant' });
    expect(await ledger.faq()).toHaveLength(1);
    expect(await ledger.status()).toMatchObject({ spentUsd: 0.1 });
    expect(ops.map((o) => o.op)).toEqual(['reserve', 'settle', 'allow', 'record', 'faq', 'status']);
  });

  it('帳本回錯就丟例外（管線會改成沒接模型）', async () => {
    const ledger = remoteLedger({ fetch: async () => new Response('x', { status: 500 }) });
    await expect(ledger.status()).rejects.toThrow();
  });
});
