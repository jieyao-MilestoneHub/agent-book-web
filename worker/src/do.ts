/**
 * 帳本的 Durable Object：一個薄殼，把帳本（LedgerCore）和限流（RateLimiter）接到 SQLite（SQL 在 sql-store.ts）。整個站只有一個實例（名字是 'global'）。
 * 單元測試不載入這個檔案（它 import 的 cloudflare:workers 只存在於 Workers 的執行環境）；邏輯都在 ledger.ts。
 */
import { DurableObject, type DurableObjectState } from 'cloudflare:workers';
import { configOf, type Env } from './config';
import { nextTaipeiMidnightMs } from './day';
import { applyOp, openBooks, type Books, type LedgerOp } from './ledger';
import { sqliteStore } from './sql-store';

export class BudgetLedger extends DurableObject<Env> {
  private readonly books: Books;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const config = configOf(env);
    this.books = openBooks(sqliteStore(ctx.storage.sql), {
      capUsd: config.capUsd,
      ratePerMinute: config.ratePerMinute,
    });
  }

  async fetch(request: Request): Promise<Response> {
    const op = (await request.json()) as LedgerOp;
    // 預留和結算在 applyOp 裡是一段沒有 await 的同步程式：一次操作不會被別的請求插隊
    const result = await applyOp(this.books, op);
    // 訂一個台北午夜的鬧鐘：換日之後就算沒有人再來，前一天的鹽和計數也會刪掉
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(nextTaipeiMidnightMs(Date.now()));
    return Response.json(result);
  }

  /** 鬧鐘響：換成今天的鹽，前一天的鹽和每個 IP 的計數一起刪（rate.ts）。下一個請求進來時會再訂明天的。 */
  alarm(): void {
    this.books.rate.saltOfToday();
  }
}
