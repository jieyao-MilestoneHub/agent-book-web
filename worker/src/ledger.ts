/**
 * 帳本：今天花了多少、能不能再呼叫一次模型、常見問題的候選清單。
 * 限流（rate.ts）是另一個物件，跟帳本放在同一個 Durable Object 裡、用同一份儲存和同一個時鐘（openBooks）。
 *
 * LedgerCore 的每個方法都是同步的，中間沒有 await：在 Durable Object 裡同一個物件一次只跑一段同步程式，
 * 所以「看餘額、預留」是一個不會被插隊的動作，同時進來的請求不會一起超支。
 * 出錯就算最貴：預留的最壞金額當下就記成花費，模型正常回來結算才退回差額（docs/assistant-security.md 的 R7）。
 * 儲存抽成 LedgerStore：Durable Object 裡是 SQLite（do.ts），測試裡是記憶體。
 */
import { roundUsd } from '../../src/lib/assistant/pricing';
import { taipeiDay } from './day';
import { MAX_FAQ_ROWS, type FaqRow } from './faq';
import { admitRequest, admitTurn, createMemoryRateStore, RateLimiter, type RateStore } from './rate';

/** 一筆還沒結算的預留。 */
export interface Hold {
  usd: number;
  /** 預留那一刻的台北日期；錢記在這一天。 */
  day: string;
  /** 預留的時間（毫秒）。 */
  at: number;
}

/** 常見問題的一筆是用這三樣認的。 */
export interface FaqKey {
  question: string;
  role: FaqRow['role'];
  locale: string;
}

export interface LedgerStore extends RateStore {
  /** 這一天記了多少，包含還沒結算的預留。 */
  spent(day: string): number;
  addSpent(day: string, usd: number): void;
  saveHold(id: string, hold: Hold): void;
  /** 拿走一筆預留；找不到回 undefined。 */
  takeHold(id: string): Hold | undefined;
  listHolds(): (Hold & { id: string })[];
  upsertFaq(row: FaqKey & { day: string }): void;
  /** 清單裡有沒有這一筆（問法、角色、語系都相同）。 */
  hasFaq(row: FaqKey): boolean;
  /** 清單現在有幾筆。 */
  faqCount(): number;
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
  /** 這個 IP 這一分鐘還能不能再來一次（每個 IP 和全站兩層）。IP 只在記憶體裡經過，不存。 */
  allow(ip: string): Promise<boolean>;
  /** 這個 IP 今天還能不能再跑一輪；可以就記一輪。 */
  startTurn(ip: string): Promise<boolean>;
  record(entry: FaqKey): Promise<void>;
  faq(): Promise<FaqRow[]>;
}

/** 預留超過這麼久沒結算，就當成那次呼叫不會回來結算了：預留的錢維持記成花費，不退。 */
export const RESERVATION_TTL_MS = 120_000;

const isExpired = (hold: Hold, now: number): boolean => now - hold.at > RESERVATION_TTL_MS;

export class LedgerCore {
  /**
   * 預留跟花費一起放在儲存裡，不放記憶體：Durable Object 閒置幾秒就可能被回收，
   * 而一次模型呼叫常常比那更久。放記憶體的話，回收之後正常的呼叫退不到差額，帳會白白多記。
   */
  constructor(
    private readonly store: LedgerStore,
    private readonly options: {
      capUsd: number;
      now?: () => number;
      /** 產生預留的編號。要猜不到、重啟後也不會重複，不然一次結算可能退到別人的預留。 */
      newId?: () => string;
    },
  ) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** 這一天還能結算的預留加起來多少。過期的從表裡拿掉：它的錢已經在儲存裡，就留在那裡。 */
  private held(day: string, now: number): number {
    let sum = 0;
    for (const hold of this.store.listHolds()) {
      if (isExpired(hold, now)) this.store.takeHold(hold.id);
      else if (hold.day === day) sum += hold.usd;
    }
    return sum;
  }

  /** 儲存裡的數字包含還沒結算的預留；對外分成「已經結算的」和「還在預留的」兩個數字。 */
  status(): BudgetView {
    const now = this.now();
    const day = taipeiDay(now);
    const reservedUsd = this.held(day, now);
    return {
      day,
      spentUsd: roundUsd(this.store.spent(day) - reservedUsd),
      reservedUsd: roundUsd(reservedUsd),
      capUsd: this.options.capUsd,
    };
  }

  /**
   * 已經花的＋別人預留的＋這一次最壞會花的，不超過上限才放行。
   * 放行的當下就把最壞的金額記成花費：之後不管這次呼叫有沒有回來結算，帳都不會少記。
   */
  reserve(usd: number): Reservation {
    const view = this.status();
    // 儲存裡的數字已經包含別人的預留
    const ok = Number.isFinite(usd) && usd >= 0 && this.store.spent(view.day) + usd <= view.capUsd + 1e-9;
    if (!ok) return { ...view, ok, id: '' };
    const id = (this.options.newId ?? (() => crypto.randomUUID()))();
    this.store.addSpent(view.day, usd);
    this.store.saveHold(id, { usd, day: view.day, at: this.now() });
    return { ...view, reservedUsd: roundUsd(view.reservedUsd + usd), ok, id };
  }

  /**
   * 模型回來了：把預留的金額換成實際花的，差額退回。錢記在預留那一天（跨了午夜的呼叫算前一天的）。
   * 預留已經過期或找不到，就什麼都不退；實際金額不是正常的數字，也不退。
   */
  settle(id: string, actualUsd: number): BudgetView {
    const hold = this.store.takeHold(id);
    const isRefundable =
      !!hold && !isExpired(hold, this.now()) && Number.isFinite(actualUsd) && actualUsd >= 0;
    if (isRefundable && actualUsd !== hold.usd) this.store.addSpent(hold.day, actualUsd - hold.usd);
    return this.status();
  }

  record(entry: FaqKey): void {
    if (!entry.question) return;
    // 清單滿了：既有的問句照樣加次數，新的不收
    if (this.store.faqCount() >= MAX_FAQ_ROWS && !this.store.hasFaq(entry)) return;
    this.store.upsertFaq({ ...entry, day: taipeiDay(this.now()) });
  }

  faq(): FaqRow[] {
    return this.store.listFaq();
  }
}

/** Durable Object 裡的兩樣東西：錢和常見問答的帳本，以及三層限流。 */
export interface Books {
  core: LedgerCore;
  rate: RateLimiter;
}

/** 在同一份儲存上開帳本和限流，兩個用同一個時鐘。ratePerMinute：每個 IP 一分鐘最多幾次。 */
export const openBooks = (
  store: LedgerStore,
  options: { capUsd: number; ratePerMinute: number; now?: () => number },
): Books => {
  const clock = options.now ? { now: options.now } : {};
  return {
    core: new LedgerCore(store, { capUsd: options.capUsd, ...clock }),
    rate: new RateLimiter(store, { perIpPerMinute: options.ratePerMinute, ...clock }),
  };
};

/** 記憶體版的儲存：測試用。 */
export const createMemoryStore = (): LedgerStore => {
  const spent = new Map<string, number>();
  const holds = new Map<string, Hold>();
  const faq = new Map<string, FaqRow>();
  const faqKey = ({ question, role, locale }: FaqKey): string => JSON.stringify([question, role, locale]);
  return {
    ...createMemoryRateStore(),
    spent: (day) => spent.get(day) ?? 0,
    addSpent: (day, usd) => void spent.set(day, (spent.get(day) ?? 0) + usd),
    saveHold: (id, hold) => void holds.set(id, hold),
    takeHold: (id) => {
      const hold = holds.get(id);
      holds.delete(id);
      return hold;
    },
    listHolds: () => [...holds].map(([id, hold]) => ({ id, ...hold })),
    hasFaq: (row) => faq.has(faqKey(row)),
    faqCount: () => faq.size,
    upsertFaq: ({ question, role, locale, day }) => {
      const key = faqKey({ question, role, locale });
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

/** 直接包住帳本和限流：測試用，也給沒有 Durable Object 的環境用。 */
export const localLedger = ({ core, rate }: Books): Ledger => ({
  status: async () => core.status(),
  reserve: async (usd) => core.reserve(usd),
  settle: async (id, actualUsd) => core.settle(id, actualUsd),
  allow: (ip) => admitRequest(rate, ip),
  startTurn: (ip) => admitTurn(rate, ip),
  record: async (entry) => core.record(entry),
  faq: async () => core.faq(),
});

/** 帳本的操作，Worker 和 Durable Object 之間用 JSON 傳。 */
export type LedgerOp =
  | { op: 'status' }
  | { op: 'reserve'; usd: number }
  | { op: 'settle'; id: string; actualUsd: number }
  | { op: 'allow'; ip: string }
  | { op: 'start-turn'; ip: string }
  | { op: 'record'; entry: FaqKey }
  | { op: 'faq' };

/**
 * 執行一個操作。錢的操作（預留、結算）從頭到尾沒有 await，所以不會被別的請求插隊；
 * 限流要先算 HMAC（非同步），計數的那一步本身還是同步的（rate.ts）。
 */
export const applyOp = async ({ core, rate }: Books, op: LedgerOp): Promise<unknown> => {
  switch (op.op) {
    case 'status':
      return core.status();
    case 'reserve':
      return core.reserve(op.usd);
    case 'settle':
      return core.settle(op.id, op.actualUsd);
    case 'allow':
      return admitRequest(rate, op.ip);
    case 'start-turn':
      return admitTurn(rate, op.ip);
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
    allow: (ip) => call({ op: 'allow', ip }),
    startTurn: (ip) => call({ op: 'start-turn', ip }),
    record: async (entry) => void (await call({ op: 'record', entry })),
    faq: () => call({ op: 'faq' }),
  };
};
