/**
 * 帳本：預留與結算、台北換日、超過上限就拒絕、同時進來的請求不會一起超支、限流、常見問題的累計。
 * 想讓帳本少記錢的攻擊測試在 attack-budget.test.ts。
 */
import { describe, expect, it } from 'vitest';
import type { ModelClient } from '../../../src/lib/assistant/types';
import { configOf } from '../../../worker/src/config';
import { taipeiDay } from '../../../worker/src/day';
import { MAX_FAQ_ROWS } from '../../../worker/src/faq';
import { applyOp, localLedger, remoteLedger, type LedgerOp } from '../../../worker/src/ledger';
import { BudgetExceeded, budgeted } from '../../../worker/src/pipeline';
import { say } from '../assistant/helpers';
import { CALL_USD, ledgerWith } from './helpers';

const make = (capUsd = 1, ratePerMinute = 3) => ledgerWith({ capUsd, ratePerMinute });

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
    // 台北 23:59:30 預留，隔天 00:00:30 才回來
    clock.t = Date.UTC(2026, 11, 26, 15, 59, 30);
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

  it('結算 0 元：預留的全部退回，額度空出來', () => {
    const { core } = make();
    const hold = core.reserve(0.9);
    expect(core.reserve(0.2).ok).toBe(false);
    core.settle(hold.id, 0);
    expect(core.status()).toMatchObject({ spentUsd: 0, reservedUsd: 0 });
    expect(core.reserve(0.2).ok).toBe(true);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('金額不是正常的數字（%s）：不放行，帳上不動', (usd) => {
    const { core } = make();
    expect(core.reserve(usd).ok).toBe(false);
    expect(core.status()).toMatchObject({ spentUsd: 0, reservedUsd: 0 });
  });

  it('預留 0 元可以（邊界）', () => {
    expect(make().core.reserve(0).ok).toBe(true);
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
    expect(after.spentUsd).toBeCloseTo(ok * CALL_USD, 6);
    expect(after.spentUsd).toBeLessThanOrEqual(0.5);
  });
});

describe('限流', () => {
  it('同一個來源一分鐘內超過次數就擋，過了一分鐘再放行；不同來源各算各的', () => {
    const { core, clock } = make(1, 3);
    expect([1, 2, 3, 4].map(() => core.rate.allowRequest('a'))).toEqual([true, true, true, false]);
    expect(core.rate.allowRequest('b')).toBe(true);
    clock.t += 60_000;
    expect(core.rate.allowRequest('a')).toBe(true);
  });
});

describe('常見問題的候選清單', () => {
  const ask = (i: number) => ({ question: `問題 ${i}`, role: 'shop' as const, locale: 'zh-hant' });

  it(`有人灌進一大堆不同的問句：第 ${MAX_FAQ_ROWS} 筆進得去，之後新的問句不再收，既有問句的次數照樣加`, () => {
    const { core } = make();
    for (let i = 1; i <= MAX_FAQ_ROWS; i += 1) core.record(ask(i));
    expect(core.faq()).toHaveLength(MAX_FAQ_ROWS);
    core.record(ask(MAX_FAQ_ROWS + 1));
    core.record(ask(1));
    const rows = core.faq();
    expect(rows).toHaveLength(MAX_FAQ_ROWS);
    expect(rows.some((row) => row.question === `問題 ${MAX_FAQ_ROWS + 1}`)).toBe(false);
    expect(rows.find((row) => row.question === '問題 1')?.count).toBe(2);
  });

  it('滿了以後，同一句話換個角色或語系也算新的一筆，不收', () => {
    const { core } = make();
    for (let i = 1; i <= MAX_FAQ_ROWS; i += 1) core.record(ask(i));
    core.record({ ...ask(1), role: 'guide' });
    core.record({ ...ask(1), locale: 'en' });
    expect(core.faq()).toHaveLength(MAX_FAQ_ROWS);
  });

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
        return Response.json(await applyOp(core, op));
      },
    });
    const hold = await ledger.reserve(0.25);
    expect(hold.ok).toBe(true);
    expect(await ledger.settle(hold.id, 0.1)).toMatchObject({ spentUsd: 0.1, reservedUsd: 0 });
    expect(await ledger.allow('203.0.113.7')).toBe(true);
    expect(await ledger.startTurn('203.0.113.7')).toBe(true);
    await ledger.record({ question: '運費怎麼算？', role: 'shop', locale: 'zh-hant' });
    expect(await ledger.faq()).toHaveLength(1);
    expect(await ledger.status()).toMatchObject({ spentUsd: 0.1 });
    expect(ops.map((o) => o.op)).toEqual([
      'reserve',
      'settle',
      'allow',
      'start-turn',
      'record',
      'faq',
      'status',
    ]);
  });

  it('帳本回錯就丟例外（管線會改成沒接模型）', async () => {
    const ledger = remoteLedger({ fetch: async () => new Response('x', { status: 500 }) });
    await expect(ledger.status()).rejects.toThrow();
  });
});
