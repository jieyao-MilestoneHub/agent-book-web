/**
 * 帳本的儲存：把 ledger.ts 的 LedgerStore 寫成 SQL。資料表：每天花了多少、還沒結算的預留、常見問題的候選清單，
 * 加上限流用的兩張（rate.ts）：今天的鹽、每個鍵今天跑了幾輪。鍵是加鹽的雜湊，資料表裡沒有 IP。
 *
 * 這個檔案不 import Cloudflare 的任何東西，只要求一個「執行一句 SQL」的函式，
 * 所以同一組 SQL 可以在測試裡用 Node 內建的 SQLite 真的跑一遍（tests/unit/worker/sql-store.test.ts）。
 */
import type { FaqRow } from './faq';
import type { Hold, LedgerStore } from './ledger';
import type { DailySalt } from './rate';

/** 執行一句 SQL：問號依序換成後面的值，回傳查到的列。Durable Object 的 ctx.storage.sql 就是這個形狀。 */
export interface Sql {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): { toArray(): T[] };
}

export const sqliteStore = (sql: Sql): LedgerStore => {
  sql.exec('CREATE TABLE IF NOT EXISTS budget (day TEXT PRIMARY KEY, spent REAL NOT NULL)');
  sql.exec(
    'CREATE TABLE IF NOT EXISTS faq (question TEXT NOT NULL, role TEXT NOT NULL, locale TEXT NOT NULL, ' +
      'count INTEGER NOT NULL, first_day TEXT NOT NULL, last_day TEXT NOT NULL, PRIMARY KEY (question, role, locale))',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS holds (id TEXT PRIMARY KEY, usd REAL NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL)',
  );
  sql.exec('CREATE TABLE IF NOT EXISTS rate_salt (day TEXT PRIMARY KEY, salt TEXT NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS rate_turns (key TEXT PRIMARY KEY, turns INTEGER NOT NULL)');
  const listHolds = () => sql.exec<Hold & { id: string }>('SELECT id, usd, day, at FROM holds').toArray();
  return {
    saveHold: (id, hold) =>
      void sql.exec(
        'INSERT INTO holds (id, usd, day, at) VALUES (?, ?, ?, ?)',
        id,
        hold.usd,
        hold.day,
        hold.at,
      ),
    takeHold: (id) => {
      const hold = sql.exec<Hold>('SELECT usd, day, at FROM holds WHERE id = ?', id).toArray()[0];
      if (hold) sql.exec('DELETE FROM holds WHERE id = ?', id);
      return hold;
    },
    listHolds,
    spent: (day) =>
      sql.exec<{ spent: number }>('SELECT spent FROM budget WHERE day = ?', day).toArray()[0]?.spent ?? 0,
    addSpent: (day, usd) =>
      void sql.exec(
        'INSERT INTO budget (day, spent) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET spent = spent + excluded.spent',
        day,
        usd,
      ),
    dailySalt: () => sql.exec<DailySalt>('SELECT day, salt FROM rate_salt').toArray()[0],
    startDay: ({ day, salt }) => {
      // 舊的鹽和用它算出來的鍵一起刪：留下任何一邊都沒有用處，也不該留
      sql.exec('DELETE FROM rate_turns');
      sql.exec('DELETE FROM rate_salt');
      sql.exec('INSERT INTO rate_salt (day, salt) VALUES (?, ?)', day, salt);
    },
    turns: (key) =>
      sql.exec<{ turns: number }>('SELECT turns FROM rate_turns WHERE key = ?', key).toArray()[0]?.turns ?? 0,
    addTurn: (key) =>
      void sql.exec(
        'INSERT INTO rate_turns (key, turns) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET turns = turns + 1',
        key,
      ),
    hasFaq: ({ question, role, locale }) =>
      sql
        .exec('SELECT 1 FROM faq WHERE question = ? AND role = ? AND locale = ?', question, role, locale)
        .toArray().length > 0,
    faqCount: () => sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM faq').toArray()[0]?.n ?? 0,
    upsertFaq: ({ question, role, locale, day }) =>
      void sql.exec(
        'INSERT INTO faq (question, role, locale, count, first_day, last_day) VALUES (?, ?, ?, 1, ?, ?) ' +
          'ON CONFLICT(question, role, locale) DO UPDATE SET count = count + 1, last_day = excluded.last_day',
        question,
        role,
        locale,
        day,
        day,
      ),
    listFaq: () =>
      sql
        .exec<{
          question: string;
          role: FaqRow['role'];
          locale: string;
          count: number;
          first_day: string;
          last_day: string;
        }>(
          'SELECT question, role, locale, count, first_day, last_day FROM faq ORDER BY count DESC, question LIMIT 500',
        )
        .toArray()
        .map((r) => ({
          question: r.question,
          role: r.role,
          locale: r.locale,
          count: r.count,
          firstDay: r.first_day,
          lastDay: r.last_day,
        })),
  };
};
