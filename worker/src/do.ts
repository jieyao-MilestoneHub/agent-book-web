/**
 * 帳本的 Durable Object：一個薄殼，把 LedgerCore 接到 SQLite。整個站只有一個實例（名字是 'global'）。
 * 單元測試不載入這個檔案（它 import 的 cloudflare:workers 只存在於 Workers 的執行環境）；邏輯都在 ledger.ts。
 */
import { DurableObject, type DurableObjectState } from 'cloudflare:workers';
import { configOf, type Env } from './config';
import type { FaqRow } from './faq';
import { applyOp, LedgerCore, type Hold, type LedgerOp, type LedgerStore } from './ledger';

const sqliteStore = (ctx: DurableObjectState): LedgerStore => {
  const { sql } = ctx.storage;
  sql.exec('CREATE TABLE IF NOT EXISTS budget (day TEXT PRIMARY KEY, spent REAL NOT NULL)');
  sql.exec(
    'CREATE TABLE IF NOT EXISTS faq (question TEXT NOT NULL, role TEXT NOT NULL, locale TEXT NOT NULL, ' +
      'count INTEGER NOT NULL, first_day TEXT NOT NULL, last_day TEXT NOT NULL, PRIMARY KEY (question, role, locale))',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS holds (id TEXT PRIMARY KEY, usd REAL NOT NULL, day TEXT NOT NULL, at INTEGER NOT NULL)',
  );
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

export class BudgetLedger extends DurableObject<Env> {
  private readonly core: LedgerCore;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const config = configOf(env);
    this.core = new LedgerCore(sqliteStore(ctx), {
      capUsd: config.capUsd,
      ratePerMinute: config.ratePerMinute,
    });
  }

  async fetch(request: Request): Promise<Response> {
    const op = (await request.json()) as LedgerOp;
    // 從這裡到回傳之間沒有 await：一次操作不會被別的請求插隊
    return Response.json(applyOp(this.core, op));
  }
}
