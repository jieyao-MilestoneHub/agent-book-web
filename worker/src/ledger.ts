/**
 * 帳本：今天花了多少、能不能再呼叫一次模型、同一個 IP 這一分鐘來了幾次、常見問題的候選清單。
 *
 * LedgerCore 的每個方法都是同步的，中間沒有 await：在 Durable Object 裡同一個物件一次只跑一段同步程式，
 * 所以「看餘額、預留」是一個不會被插隊的動作，同時進來的請求不會一起超支。
 * 儲存抽成 LedgerStore：Durable Object 裡是 SQLite（do.ts），測試裡是記憶體。
 */
import { roundUsd } from '../../src/lib/assistant/pricing';
import type { FaqRow } from './faq';

export interface LedgerStore {
  spent(day: string): number;
  addSpent(day: string, usd: number): void;
  upsertFaq(row: { question: string; role: FaqRow['role']; locale: string; day: string }): void;
  listFaq(): FaqRow[];
}

export interface BudgetView {
  day: string;
  spentUsd: number;
  /** 已經預留、還沒結算的金額。 */
  reservedUsd: number;
  capUsd: number;
}
export interface Reservation extends BudgetView {
  ok: boolean;
  /** 結算時帶回來的編號。 */
  id: string;
}

/** 管線用的帳本介面。Worker 裡每個方法是一次對 Durable Object 的呼叫。 */
export interface Ledger {
  status(): Promise<BudgetView>;
  reserve(usd: number): Promise<Reservation>;
  settle(id: string, actualUsd: number): Promise<BudgetView>;
  /** 這個（雜湊過的）來源這一分鐘還能不能再來一次。 */
  allow(key: string): Promise<boolean>;
  record(entry: { question: string; role: FaqRow['role']; locale: string }): Promise<void>;
  faq(): Promise<FaqRow[]>;
}

/** 台北的日期（UTC+8，沒有日光節約時間）。每日上限照這個換日。 */
export const taipeiDay = (ms: number): string => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);

/** 預留超過這麼久沒結算，就當成那次呼叫沒有回來，放掉。 */
export const RESERVATION_TTL_MS = 120_000;
const WINDOW_MS = 60_000;

export class LedgerCore {
  /** 預留只放記憶體：物件被回收時還沒結算的預留本來就該放掉。 */
  private readonly holds = new Map<string, { usd: number; day: string; at: number }>();
  /** 限流只放記憶體，鍵是雜湊過的 IP，不落地。 */
  private readonly hits = new Map<string, { from: number; count: number }>();
  private seq = 0;

  constructor(
    private readonly store: LedgerStore,
    private readonly options: { capUsd: number; ratePerMinute: number; now?: () => number },
  ) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private held(day: string, now: number): number {
    let sum = 0;
    for (const [id, hold] of this.holds) {
      if (now - hold.at > RESERVATION_TTL_MS) this.holds.delete(id);
      else if (hold.day === day) sum += hold.usd;
    }
    return sum;
  }

  status(): BudgetView {
    const now = this.now();
    const day = taipeiDay(now);
    return {
      day,
      spentUsd: roundUsd(this.store.spent(day)),
      reservedUsd: roundUsd(this.held(day, now)),
      capUsd: this.options.capUsd,
    };
  }

  /** 已經花的＋別人預留的＋這一次最壞會花的，不超過上限才放行。 */
  reserve(usd: number): Reservation {
    const view = this.status();
    const ok = usd >= 0 && view.spentUsd + view.reservedUsd + usd <= view.capUsd + 1e-9;
    if (!ok) return { ...view, ok, id: '' };
    this.seq += 1;
    const id = `${view.day}-${this.seq}`;
    this.holds.set(id, { usd, day: view.day, at: this.now() });
    return { ...view, reservedUsd: roundUsd(view.reservedUsd + usd), ok, id };
  }

  /** 放掉預留，記下實際花的錢。錢記在預留那一天（跨了午夜的呼叫算前一天的）。 */
  settle(id: string, actualUsd: number): BudgetView {
    const hold = this.holds.get(id);
    this.holds.delete(id);
    const day = hold?.day ?? taipeiDay(this.now());
    if (actualUsd > 0) this.store.addSpent(day, actualUsd);
    return this.status();
  }

  allow(key: string): boolean {
    const now = this.now();
    for (const [k, hit] of this.hits) if (now - hit.from >= WINDOW_MS) this.hits.delete(k);
    const hit = this.hits.get(key);
    if (!hit) {
      this.hits.set(key, { from: now, count: 1 });
      return this.options.ratePerMinute >= 1;
    }
    hit.count += 1;
    return hit.count <= this.options.ratePerMinute;
  }

  record(entry: { question: string; role: FaqRow['role']; locale: string }): void {
    if (!entry.question) return;
    this.store.upsertFaq({ ...entry, day: taipeiDay(this.now()) });
  }

  faq(): FaqRow[] {
    return this.store.listFaq();
  }
}

/** 記憶體版的儲存：測試用。 */
export const createMemoryStore = (): LedgerStore => {
  const spent = new Map<string, number>();
  const faq = new Map<string, FaqRow>();
  return {
    spent: (day) => spent.get(day) ?? 0,
    addSpent: (day, usd) => void spent.set(day, (spent.get(day) ?? 0) + usd),
    upsertFaq: ({ question, role, locale, day }) => {
      const key = JSON.stringify([question, role, locale]);
      const row = faq.get(key);
      if (row) {
        row.count += 1;
        row.lastDay = day;
      } else faq.set(key, { question, role, locale, count: 1, firstDay: day, lastDay: day });
    },
    listFaq: () =>
      [...faq.values()].sort((a, b) => b.count - a.count || a.question.localeCompare(b.question)),
  };
};

/** 直接包住一個 LedgerCore 的帳本：測試用，也給沒有 Durable Object 的環境用。 */
export const localLedger = (core: LedgerCore): Ledger => ({
  status: async () => core.status(),
  reserve: async (usd) => core.reserve(usd),
  settle: async (id, actualUsd) => core.settle(id, actualUsd),
  allow: async (key) => core.allow(key),
  record: async (entry) => core.record(entry),
  faq: async () => core.faq(),
});

/** 帳本的操作，Worker 和 Durable Object 之間用 JSON 傳。 */
export type LedgerOp =
  | { op: 'status' }
  | { op: 'reserve'; usd: number }
  | { op: 'settle'; id: string; actualUsd: number }
  | { op: 'allow'; key: string }
  | { op: 'record'; entry: { question: string; role: FaqRow['role']; locale: string } }
  | { op: 'faq' };

export const applyOp = (core: LedgerCore, op: LedgerOp): unknown => {
  switch (op.op) {
    case 'status':
      return core.status();
    case 'reserve':
      return core.reserve(op.usd);
    case 'settle':
      return core.settle(op.id, op.actualUsd);
    case 'allow':
      return core.allow(op.key);
    case 'record':
      core.record(op.entry);
      return null;
    case 'faq':
      return core.faq();
  }
};

/** 透過 Durable Object 的 fetch 呼叫帳本。網址只是形式，不會真的連出去。 */
export const remoteLedger = (stub: { fetch(url: string, init: RequestInit): Promise<Response> }): Ledger => {
  const call = async <T>(op: LedgerOp): Promise<T> => {
    const response = await stub.fetch('https://ledger.internal/op', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(op),
    });
    if (!response.ok) throw new Error(`帳本回了 ${response.status}`);
    return (await response.json()) as T;
  };
  return {
    status: () => call({ op: 'status' }),
    reserve: (usd) => call({ op: 'reserve', usd }),
    settle: (id, actualUsd) => call({ op: 'settle', id, actualUsd }),
    allow: (key) => call({ op: 'allow', key }),
    record: async (entry) => void (await call({ op: 'record', entry })),
    faq: () => call({ op: 'faq' }),
  };
};
