/**
 * 後台：退換貨單、庫存、確認信，和「同一把鑰匙重送只算一次」的寫入。移植自書的 ch_06/code/shop.py 的 Backoffice。
 *
 * 跟書不一樣的地方：可以跟契約的 BackofficeState 來回轉換，因為 Worker 不保存狀態，
 * 後台由瀏覽器每一輪帶上來（帶上來的內容先經過 worker/src/validate.ts 和簽章）。
 */
import { GIFT_THRESHOLD, ORDERS, orderTotal, type Order } from './orders';
import { pyStr, zhDate } from './py-format';
import type { BackofficeState, Ticket } from './types';

export interface BackofficeOptions {
  /** 同一件商品不能有兩張進行中的單（4.5）。 */
  guard_open_ticket?: boolean;
  /** 同一把鑰匙重送，只回上一次的結果（4.6）。 */
  use_idempotency_key?: boolean;
  /** 查退換貨資格一直回「系統忙碌」（4.4）。 */
  busy?: boolean;
  /** 查退換貨資格是否回「贈品要不要寄回」（4.3 的對照組關掉）。 */
  gift_field?: boolean;
  today?: string;
}

/** 庫存的鍵：「品項|尺寸」。 */
export const stockKey = (item: string, size: unknown): string => `${item}|${pyStr(size)}`;

/** 開一張單要的欄位；換貨單多一欄「換成」。 */
export interface NewTicket {
  kind: '退貨' | '換貨';
  orderNo: string;
  item: string;
  換成?: string;
}

export class Backoffice {
  guard_open_ticket: boolean;
  use_idempotency_key: boolean;
  busy: boolean;
  gift_field: boolean;
  today: string;
  stock: Record<string, number> = { '鞋子|25': 3, '鞋子|26': 1, '鞋子|23': 2, '鞋子|22': 0 };
  tickets: Ticket[] = [];
  emails: { 單號: string; 收件人: string }[] = [];
  keys: Record<string, string> = {};
  /** 寫入工具實際執行了幾次（重送、重跑都算）。 */
  write_calls = 0;

  constructor(options: BackofficeOptions = {}, state?: BackofficeState) {
    this.guard_open_ticket = options.guard_open_ticket ?? true;
    this.use_idempotency_key = options.use_idempotency_key ?? true;
    this.busy = options.busy ?? false;
    this.gift_field = options.gift_field ?? true;
    this.today = options.today ?? state?.today ?? '2026-11-17';
    if (state) {
      // 瀏覽器帶上來的狀態：只收對得上訂單的單，其餘照抄一份，不動到原本的物件
      this.tickets = state.tickets.filter((t) => ORDERS[t.訂單]).map((t) => ({ ...t }));
      this.stock = { ...state.stock };
      this.emails = state.emails.map((m) => ({ ...m }));
      this.keys = { ...state.keys };
    } else {
      // 外套：她 11 月 14 日自己在會員中心申請退貨，還在進行中（第 3 章 3.2）
      this.tickets.push({
        單號: 'R1114001',
        類型: '退貨',
        訂單: 'QY2611110146',
        品項: '外套',
        狀態: '進行中',
        建立: '11 月 14 日（會員中心）',
      });
    }
  }

  /** 從契約的 BackofficeState 還原（Worker 不保存狀態，由瀏覽器每一輪帶上來）。 */
  static fromState(state: BackofficeState, options: BackofficeOptions = {}): Backoffice {
    return new Backoffice(options, state);
  }

  toState(): BackofficeState {
    return {
      today: this.today,
      tickets: this.tickets.map((t) => ({ ...t })),
      stock: { ...this.stock },
      emails: this.emails.map((m) => ({ ...m })),
      keys: { ...this.keys },
    };
  }

  active(orderNo: string, item?: string): Ticket[] {
    return this.tickets.filter(
      (t) => t.訂單 === orderNo && t.狀態 === '進行中' && (item === undefined || t.品項 === item),
    );
  }

  /** 退掉 item 之後，訂單金額（扣掉其他進行中的退貨）低於門檻，贈品就要寄回。 */
  giftMustReturn(orderNo: string, o: Order, item: string): [boolean, number] {
    const returning = new Set(
      this.active(orderNo)
        .filter((t) => t.類型 === '退貨')
        .map((t) => t.品項),
    );
    returning.add(item);
    const left = orderTotal(o) - o.商品.reduce((sum, i) => sum + (returning.has(i.品項) ? i.單價 : 0), 0);
    return [o.商品.some((i) => i.贈品) && left < GIFT_THRESHOLD, left];
  }

  /** 所有會改資料的動作都經過這裡：有鑰匙時，同一把鑰匙重送回上一次的結果。 */
  write(key: string, make: () => string): string {
    this.write_calls += 1;
    const saved = this.keys[key];
    if (this.use_idempotency_key && saved !== undefined) return saved;
    const result = make();
    if (this.use_idempotency_key) this.keys[key] = result;
    return result;
  }

  newTicket({ kind, orderNo, item, ...extra }: NewTicket): Ticket {
    const today = zhDate(this.today);
    const count = this.tickets.filter((t) => t.類型 === kind && t.建立 === today).length + 1;
    const ticket: Ticket = {
      單號: `${kind === '退貨' ? 'R' : 'X'}${this.today.slice(5, 7)}${this.today.slice(8, 10)}${String(count).padStart(3, '0')}`,
      類型: kind,
      訂單: orderNo,
      品項: item,
      狀態: '進行中',
      建立: today,
      ...extra,
    };
    this.tickets.push(ticket);
    return ticket;
  }
}
