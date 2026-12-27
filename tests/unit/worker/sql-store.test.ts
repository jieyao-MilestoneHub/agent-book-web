/**
 * 帳本的 SQL 在真的 SQLite 上跑一遍（Node 內建的 node:sqlite，不是 Cloudflare 的執行環境）。
 *
 * 其他測試用的是記憶體裡的假儲存，測不到 SQL 寫錯。這裡確認語法、ON CONFLICT 的行為，
 * 以及資料庫關掉再開（等於 Durable Object 被回收後重建）之後資料還在。
 * 沒有驗證到的：Cloudflare 的 SQLite 版本和 ctx.storage.sql 本身。
 */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { MAX_FAQ_ROWS } from '../../../worker/src/faq';
import { LedgerCore, RESERVATION_TTL_MS } from '../../../worker/src/ledger';
import { admitTurn, TURNS_PER_IP_PER_DAY } from '../../../worker/src/rate';
import { sqliteStore, type Sql } from '../../../worker/src/sql-store';
import { NOON } from './helpers';

/** 把 node:sqlite 包成 Durable Object 的 sql.exec 那個形狀。 */
const sqlOf = (db: DatabaseSync): Sql => ({
  exec: <T>(query: string, ...bindings: unknown[]) => {
    const statement = db.prepare(query);
    const rows = /^\s*SELECT/i.test(query)
      ? (statement.all(...(bindings as never[])) as T[])
      : (statement.run(...(bindings as never[])), [] as T[]);
    return { toArray: () => rows.map((row) => ({ ...row })) };
  },
});

const open = () => {
  const db = new DatabaseSync(':memory:');
  return { db, store: sqliteStore(sqlOf(db)) };
};
const DAY = '2026-12-26';
const question = (text: string) => ({ question: text, role: 'shop' as const, locale: 'zh-hant', day: DAY });

describe('每天花了多少', () => {
  it('沒有紀錄的那一天是 0（邊界）', () => {
    expect(open().store.spent(DAY)).toBe(0);
  });

  it('同一天加兩次是累加，不是蓋掉；不同天分開記', () => {
    const { store } = open();
    store.addSpent(DAY, 0.25);
    store.addSpent(DAY, 0.5);
    store.addSpent('2026-12-27', 0.1);
    expect(store.spent(DAY)).toBeCloseTo(0.75, 12);
    expect(store.spent('2026-12-27')).toBeCloseTo(0.1, 12);
  });

  it('退回差額（加負數）也照算', () => {
    const { store } = open();
    store.addSpent(DAY, 0.5);
    store.addSpent(DAY, -0.2);
    expect(store.spent(DAY)).toBeCloseTo(0.3, 12);
  });

  it('有人想讓金額變成不是數字（NaN 存進去會變成 NULL）：資料表不收，原本的數字不動', () => {
    const { store } = open();
    store.addSpent(DAY, 0.5);
    expect(() => store.addSpent(DAY, Number.NaN)).toThrow();
    expect(store.spent(DAY)).toBe(0.5);
  });
});

describe('還沒結算的預留', () => {
  const hold = { usd: 0.3, day: DAY, at: NOON };

  it('存進去、列得出來、取出來就沒有了', () => {
    const { store } = open();
    store.saveHold('a', hold);
    expect(store.listHolds()).toEqual([{ id: 'a', ...hold }]);
    expect(store.takeHold('a')).toEqual(hold);
    expect(store.takeHold('a')).toBeUndefined();
    expect(store.listHolds()).toEqual([]);
  });

  it('取一個不存在的編號：沒有東西，別人的預留不受影響', () => {
    const { store } = open();
    store.saveHold('a', hold);
    expect(store.takeHold("x' OR '1'='1")).toBeUndefined();
    expect(store.listHolds()).toHaveLength(1);
  });

  it('同一個編號存兩次：第二次被拒絕，不會蓋掉第一筆', () => {
    const { store } = open();
    store.saveHold('a', hold);
    expect(() => store.saveHold('a', { ...hold, usd: 0 })).toThrow();
    expect(store.takeHold('a')).toEqual(hold);
  });
});

describe('常見問題的候選清單', () => {
  it('同一個問法問兩次：次數加一、最後日期更新、第一次的日期不變', () => {
    const { store } = open();
    store.upsertFaq(question('運費怎麼算？'));
    store.upsertFaq({ ...question('運費怎麼算？'), day: '2026-12-27' });
    expect(store.listFaq()).toEqual([
      {
        question: '運費怎麼算？',
        role: 'shop',
        locale: 'zh-hant',
        count: 2,
        firstDay: DAY,
        lastDay: '2026-12-27',
      },
    ]);
  });

  it('數得出有幾筆、查得到某一筆在不在；角色或語系不同就是另一筆', () => {
    const { store } = open();
    expect(store.faqCount()).toBe(0);
    store.upsertFaq(question('運費怎麼算？'));
    store.upsertFaq(question('運費怎麼算？'));
    store.upsertFaq(question('可以退貨嗎？'));
    expect(store.faqCount()).toBe(2);
    expect(store.hasFaq(question('運費怎麼算？'))).toBe(true);
    expect(store.hasFaq({ ...question('運費怎麼算？'), role: 'guide' })).toBe(false);
    expect(store.hasFaq({ ...question('運費怎麼算？'), locale: 'en' })).toBe(false);
  });

  it(`接上真的 SQLite：滿 ${MAX_FAQ_ROWS} 筆之後新的問句不收，既有的照樣加次數`, () => {
    const { db, store } = open();
    const core = new LedgerCore(store, { capUsd: 1, ratePerMinute: 100, now: () => NOON });
    const ask = (i: number) => ({ question: `問題 ${i}`, role: 'shop' as const, locale: 'zh-hant' });
    for (let i = 1; i <= MAX_FAQ_ROWS + 5; i += 1) core.record(ask(i));
    core.record(ask(1));
    expect(db.prepare('SELECT COUNT(*) AS n FROM faq').get()).toEqual({ n: MAX_FAQ_ROWS });
    expect(db.prepare("SELECT count FROM faq WHERE question = '問題 1'").get()).toEqual({ count: 2 });
  });

  it('同一句話、不同角色或語系：各記各的', () => {
    const { store } = open();
    store.upsertFaq(question('運費怎麼算？'));
    store.upsertFaq({ ...question('運費怎麼算？'), role: 'guide' });
    store.upsertFaq({ ...question('運費怎麼算？'), locale: 'en' });
    expect(store.listFaq()).toHaveLength(3);
  });

  it('問得多的排前面', () => {
    const { store } = open();
    store.upsertFaq(question('甲'));
    store.upsertFaq(question('乙'));
    store.upsertFaq(question('乙'));
    expect(store.listFaq().map((row) => row.question)).toEqual(['乙', '甲']);
  });

  it('有人把 SQL 寫在問句裡：照字面存成一筆，資料表還在', () => {
    const { store } = open();
    const attack = "'); DROP TABLE faq; --";
    store.upsertFaq(question(attack));
    store.upsertFaq(question('運費怎麼算？'));
    expect(
      store
        .listFaq()
        .map((row) => row.question)
        .sort(),
    ).toEqual([attack, '運費怎麼算？'].sort());
  });
});

describe('限流的鹽和每天的輪數', () => {
  const KEY = 'ab'.repeat(32);

  it('還沒有鹽時是 undefined；存了之後讀得回來（邊界）', () => {
    const { store } = open();
    expect(store.dailySalt()).toBeUndefined();
    store.startDay({ day: DAY, salt: 'salt-1' });
    expect(store.dailySalt()).toEqual({ day: DAY, salt: 'salt-1' });
  });

  it('同一個鍵加兩次是累加；沒見過的鍵是 0', () => {
    const { store } = open();
    store.addTurn(KEY);
    store.addTurn(KEY);
    expect(store.turns(KEY)).toBe(2);
    expect(store.turns('cd'.repeat(32))).toBe(0);
  });

  it('換日：舊的鹽和全部的計數都從資料表裡消失，只剩新的鹽', () => {
    const { db, store } = open();
    store.startDay({ day: DAY, salt: 'salt-1' });
    store.addTurn(KEY);
    store.startDay({ day: '2026-12-27', salt: 'salt-2' });
    expect(store.turns(KEY)).toBe(0);
    expect(db.prepare('SELECT day, salt FROM rate_salt').all()).toEqual([
      { day: '2026-12-27', salt: 'salt-2' },
    ]);
    expect(db.prepare('SELECT * FROM rate_turns').all()).toEqual([]);
  });

  it('帳本被回收後重建：今天的鹽和計數還在，第 41 輪照樣被擋；資料庫裡找不到 IP', async () => {
    const clock = { t: NOON };
    const db = new DatabaseSync(':memory:');
    const coreOn = () =>
      new LedgerCore(sqliteStore(sqlOf(db)), { capUsd: 1, ratePerMinute: 100, now: () => clock.t });
    const ip = '203.0.113.7';
    const first = coreOn();
    for (let i = 0; i < TURNS_PER_IP_PER_DAY; i += 1) expect(await admitTurn(first.rate, ip)).toBe(true);
    expect(await admitTurn(coreOn().rate, ip)).toBe(false);
    const dump = JSON.stringify([
      db.prepare('SELECT * FROM rate_salt').all(),
      db.prepare('SELECT * FROM rate_turns').all(),
    ]);
    expect(dump).not.toContain(ip);
    expect(db.prepare('SELECT turns FROM rate_turns').all()).toEqual([{ turns: TURNS_PER_IP_PER_DAY }]);
  });

  it('有人把 SQL 寫在鍵裡：照字面存成一筆，資料表還在', () => {
    const { store } = open();
    const attack = "'; DROP TABLE rate_turns; --";
    store.addTurn(attack);
    expect(store.turns(attack)).toBe(1);
  });
});

describe('帳本接上真的 SQLite', () => {
  const coreOn = (db: DatabaseSync, clock: { t: number }) =>
    new LedgerCore(sqliteStore(sqlOf(db)), { capUsd: 1, ratePerMinute: 100, now: () => clock.t });

  it('預留、結算、退差額：數字跟記憶體版的帳本一樣', () => {
    const clock = { t: NOON };
    const core = coreOn(new DatabaseSync(':memory:'), clock);
    const hold = core.reserve(0.3);
    expect(core.status()).toMatchObject({ spentUsd: 0, reservedUsd: 0.3 });
    if (hold.ok) core.settle(hold.id, 0.1);
    expect(core.status().spentUsd).toBeCloseTo(0.1, 12);
    expect(core.status().reservedUsd).toBe(0);
  });

  it('帳本被回收後重建（同一個資料庫、新的 LedgerCore）：預留還在，照樣可以結算退差額', () => {
    const clock = { t: NOON };
    const db = new DatabaseSync(':memory:');
    const hold = coreOn(db, clock).reserve(0.3);
    const reborn = coreOn(db, clock);
    expect(reborn.status().reservedUsd).toBeCloseTo(0.3, 12);
    if (hold.ok) reborn.settle(hold.id, 0.1);
    expect(reborn.status().spentUsd).toBeCloseTo(0.1, 12);
  });

  it('重建之後預留已經過期：整筆算花掉，之後拿舊編號來結算退不到錢', () => {
    const clock = { t: NOON };
    const db = new DatabaseSync(':memory:');
    const hold = coreOn(db, clock).reserve(0.3);
    clock.t += RESERVATION_TTL_MS + 1;
    const reborn = coreOn(db, clock);
    expect(reborn.status().spentUsd).toBeCloseTo(0.3, 12);
    if (hold.ok) reborn.settle(hold.id, 0);
    expect(reborn.status().spentUsd).toBeCloseTo(0.3, 12);
  });

  it('連續預留到超過上限：被拒絕，資料庫裡記的花費不超過上限', () => {
    const clock = { t: NOON };
    const db = new DatabaseSync(':memory:');
    const core = coreOn(db, clock);
    const results = Array.from({ length: 5 }, () => core.reserve(0.3).ok);
    expect(results).toEqual([true, true, true, false, false]);
    expect(sqliteStore(sqlOf(db)).spent(DAY)).toBeLessThanOrEqual(1);
  });
});
