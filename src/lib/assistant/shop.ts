/**
 * 晴衣選物的訂單、後台與十個工具。移植自書的 ch_06/code/shop.py（第 4 章就有的那一半）。
 *
 * 回傳的字串就是書的原文，一個字都不改：tests/unit/assistant/shop.test.ts 拿 Python 產生的對照資料逐字比對。
 * 模型看不到這裡的程式，只看得到 toolDefs() 回傳的工具定義。
 *
 * 跟書不一樣的地方只有兩個：店內文件不寫在這裡，由呼叫端傳入（原文在 src/content/zh-hant/assistant-kb.json，
 * 簡體與英文各有譯文）；後台可以跟契約的 BackofficeState 來回轉換，因為 Worker 不保存狀態。
 */
import type { BackofficeState, Ticket, ToolDef } from './types';
import type { Fragment } from './bm25';

// ---------- 日期（一律用 ISO 字串，避免時區） ----------
const DAY = 86_400_000;
const utc = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
export const addDays = (iso: string, days: number): string =>
  new Date(utc(iso) + days * DAY).toISOString().slice(0, 10);
/** 週一是 0，週日是 6（同 Python 的 date.weekday()）。 */
export const weekday = (iso: string): number => (new Date(utc(iso)).getUTCDay() + 6) % 7;
export const zhDate = (iso: string): string => `${Number(iso.slice(5, 7))} 月 ${Number(iso.slice(8, 10))} 日`;
/** 到貨隔天算第 1 天，第 7 天是最後一天。 */
export const returnDeadline = (delivered: string): string => addDays(delivered, 7);

// ---------- Python 的字串格式（工具回傳要逐字相同） ----------
/** f"{n:,}" */
const comma = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** f"{value}"：None、True、False 照 Python 的寫法。 */
const pyStr = (value: unknown): string =>
  value === undefined || value === null
    ? 'None'
    : value === true
      ? 'True'
      : value === false
        ? 'False'
        : typeof value === 'string'
          ? value
          : typeof value === 'number'
            ? String(value)
            : pyJson(value);
/** json.dumps(value, ensure_ascii=False)：分隔是「, 」和「: 」。 */
export const pyJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(pyJson).join(', ')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${JSON.stringify(k)}: ${pyJson(v)}`)
      .join(', ')}}`;
  return value === undefined ? 'null' : JSON.stringify(value);
};
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

// ---------- 訂單（第 3 章的三筆） ----------
export interface Item {
  品項: string;
  名稱: string;
  單價: number;
  可換尺寸?: number[];
  贈品?: boolean;
}
export interface Order {
  member: string;
  下單日: string;
  送達日: string | null;
  商品: Item[];
  物流: { 狀態: string; 出貨日: string; 送達日?: string; 預計送達日?: string };
}

export const GIFT_THRESHOLD = 1500;
export const ORDERS: Record<string, Order> = {
  // 雙 11 那筆：同一位顧客
  QY2611110146: {
    member: 'M001',
    下單日: '2026-11-11',
    送達日: '2026-11-12',
    商品: [
      { 品項: '外套', 名稱: '短版鋪棉外套（霧灰）', 單價: 890 },
      { 品項: '吹風機', 名稱: '輕量折疊吹風機', 單價: 490 },
      { 品項: '鞋子', 名稱: '白色休閒鞋 24 號', 單價: 1290, 可換尺寸: [22, 23, 25, 26] },
      { 品項: '襪子', 名稱: '贈品：襪子一雙', 單價: 0, 贈品: true },
    ],
    物流: { 狀態: '已送達', 出貨日: '2026-11-11', 送達日: '2026-11-12' },
  },
  QY2611140815: {
    member: 'M001',
    下單日: '2026-11-14',
    送達日: null,
    商品: [{ 品項: '外套', 名稱: '短版鋪棉外套（深藍）', 單價: 890 }],
    物流: { 狀態: '配送中', 出貨日: '2026-11-16', 預計送達日: '2026-11-17' },
  },
  QY2611130522: {
    member: 'M002',
    下單日: '2026-11-13',
    送達日: '2026-11-15',
    商品: [{ 品項: '鞋子', 名稱: '白色休閒鞋 23 號', 單價: 1290 }],
    物流: { 狀態: '已送達', 出貨日: '2026-11-13', 送達日: '2026-11-15' },
  },
};
/** 寄確認信時由系統帶入。 */
export const MEMBER_EMAIL: Record<string, string> = { M001: 'm001@example.com', M002: 'm002@example.com' };
// Python 的 \d 也認全形數字，照樣用 \p{Nd}
const ORDER_FORMAT = /^QY\p{Nd}{10}$/u;
export const HOST_ONLY = new Set([
  'member',
  'member_id',
  'customer_id',
  'email',
  'recipient',
  'idempotency_key',
  '會員',
  '收件人',
]);
/** 會改資料、要顧客先確認的工具。 */
export const WRITE_TOOLS = new Set(['create_return', 'cancel_return', 'create_exchange']);
/** 倉庫收到並檢查完退回的商品後，幾個工作天內退款。 */
export const REFUND_DAYS = 3;

const orderTotal = (o: Order): number => o.商品.reduce((sum, i) => sum + i.單價, 0);

/** 模型填的品項，可以是品項（鞋子）或名稱的一部分（白色休閒鞋）。 */
export const findItem = (o: Order, item: unknown): Item | undefined => {
  const want = text(item).trim();
  return want ? o.商品.find((i) => want === i.品項 || i.名稱.includes(want)) : undefined;
};

// ---------- 後台：退換貨單、庫存、確認信 ----------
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

const stockKey = (item: string, size: unknown): string => `${item}|${pyStr(size)}`;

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

  newTicket(kind: '退貨' | '換貨', orderNo: string, item: string, extra: { 換成?: string } = {}): Ticket {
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

// ---------- 工具定義（模型看得到的全部內容） ----------
const fn = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
): ToolDef => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: { type: 'object', properties, required, additionalProperties: false },
  },
});

const ORDER_P = { type: 'string', description: '完整的訂單編號，QY 加 10 位數字' };
const ITEM_P = { type: 'string', description: '訂單裡的哪一件商品，例如「鞋子」「外套」' };
const TICKET_P = { type: 'string', description: '退換貨單的單號，例如 R1117001' };

export const toolDefs = (): ToolDef[] => [
  fn(
    'get_order',
    '查訂單：用訂單編號查一筆訂單的商品與單價、送達日、可以申請退貨的最後一天，以及這筆訂單已經有的退換貨單。' +
      '訂單編號是 QY 加 10 位數字。顧客沒給訂單編號時，不要猜，先請顧客提供。',
    { order_number: ORDER_P },
    ['order_number'],
  ),
  fn('get_shipping', '查物流：用訂單編號查物流狀態與預計送達日。', { order_number: ORDER_P }, [
    'order_number',
  ]),
  fn(
    'search_docs',
    '查文件：用一句話在晴衣選物的 FAQ 與商品頁裡找最相關的兩段。規定、運費、商品資訊不確定時先查。',
    { query: { type: 'string', description: '要找的內容，例如「滿額贈品要不要寄回」' } },
    ['query'],
  ),
  fn(
    'check_return_eligibility',
    '查退換貨資格：查訂單裡某一件商品能不能退、能不能換、最後一天、各尺寸有沒有庫存、目前有沒有進行中的單。' +
      '建立退貨單或換貨單之前一定要先查。',
    { order_number: ORDER_P, item: ITEM_P },
    ['order_number', 'item'],
  ),
  fn(
    'create_return',
    '建立退貨單（會改資料）：替訂單裡的一件商品建立退貨單。呼叫後系統會先請顧客按確認，顧客確認才會建立。',
    { order_number: ORDER_P, item: ITEM_P },
    ['order_number', 'item'],
  ),
  fn(
    'cancel_return',
    '取消退貨單（會改資料）：取消一張進行中的退貨單。呼叫後系統會先請顧客按確認。',
    { ticket_number: TICKET_P },
    ['ticket_number'],
  ),
  fn(
    'create_exchange',
    '建立換貨單（會改資料）：把訂單裡的一件商品換成同款的另一個尺寸，一件商品只能換一次。呼叫後系統會先請顧客按確認。',
    {
      order_number: ORDER_P,
      item: ITEM_P,
      new_size: { type: 'integer', description: '要換成的尺寸，例如 25' },
    },
    ['order_number', 'item', 'new_size'],
  ),
  fn(
    'upload_photo',
    '上傳商品照片：把顧客在對話裡上傳的照片附到退換貨單上（選填，用來記錄商品與包裝狀況）。',
    { ticket_number: TICKET_P, file_id: { type: 'string', description: '顧客上傳的檔案代號' } },
    ['ticket_number', 'file_id'],
  ),
  fn(
    'send_confirmation',
    '寄確認信：把退換貨單的確認信寄到顧客的會員信箱。收件人由系統帶入。',
    { ticket_number: TICKET_P },
    ['ticket_number'],
  ),
  fn(
    'ask_refund_agent',
    '問退款專員：退款專員是另一個專門處理退款的 Agent。把退貨單號和顧客想知道的退款問題交給它，' +
      '它會回答這張單會退多少錢、什麼時候退。只回答，不會動到錢；退款金額由系統從訂單算出，你不用填。',
    {
      ticket_number: TICKET_P,
      question: { type: 'string', description: '顧客想知道的退款問題，例如「會退多少錢、什麼時候退」' },
    },
    ['ticket_number', 'question'],
  ),
];

export const TOOL_LABEL: Record<string, string> = {
  get_order: '查訂單',
  get_shipping: '查物流',
  search_docs: '查文件',
  check_return_eligibility: '查退換貨資格',
  create_return: '建立退貨單',
  cancel_return: '取消退貨單',
  create_exchange: '建立換貨單',
  upload_photo: '上傳商品照片',
  send_confirmation: '寄確認信',
  ask_refund_agent: '問退款專員',
  transfer_to_human: '轉真人',
};

// ---------- 工具的執行（程式這一側） ----------
export const NOT_FOUND = '查無此訂單。';
export const BUSY = '系統忙碌，請稍後再試。';

type Args = Record<string, unknown>;
export type Search = (query: string) => Fragment[];

const exchanged = (bo: Backoffice, orderNo: string, item: Item): boolean =>
  bo.tickets.some((t) => t.訂單 === orderNo && t.類型 === '換貨' && t.品項 === item.品項);

/**
 * 執行一次工具呼叫，回傳要接進 context 的文字。
 * member 由程式從登入狀態帶入；寫入類的工具，呼叫端（graph.ts）要先拿到顧客的確認才會走到這裡。
 */
export function runTool(
  name: string,
  args: Args,
  member: string,
  bo: Backoffice,
  search?: Search,
  uploads: readonly string[] = [],
): string {
  const filled = Object.keys(args)
    .filter((k) => HOST_ONLY.has(k))
    .sort();
  if (filled.length) return `「${filled.join('、')}」由系統帶入，不能由你填。`;
  if (name === 'search_docs')
    return search
      ? search(text(args.query))
          .map((f) => `【${f.name}】${f.text}`)
          .join('\n')
      : '查文件暫時無法使用。';

  if (['send_confirmation', 'cancel_return', 'upload_photo', 'ask_refund_agent'].includes(name)) {
    const no = text(args.ticket_number).trim();
    const t = bo.tickets.find((x) => x.單號 === no && ORDERS[x.訂單]?.member === member);
    if (!t) return `查無單號「${no}」的退換貨單。`;
    if (name === 'send_confirmation') {
      bo.emails.push({ 單號: no, 收件人: MEMBER_EMAIL[member] ?? '' });
      return `確認信已寄到會員信箱（單號 ${no}）。`;
    }
    if (name === 'ask_refund_agent') return refundAgent(t);
    if (name === 'upload_photo')
      return typeof args.file_id === 'string' && uploads.includes(args.file_id)
        ? `照片已附到 ${no}。`
        : '找不到這個檔案代號。請顧客先在對話裡上傳照片。';
    // cancel_return
    if (t.類型 !== '退貨') return `${no} 是換貨單，不能用取消退貨單取消。`;
    return bo.write(`cancel|${no}`, () => {
      if (t.狀態 !== '進行中') return `${no} 目前是「${t.狀態}」，不用再取消。`;
      t.狀態 = '已取消';
      return `退貨單 ${no} 已取消。`;
    });
  }

  const no = text(args.order_number).trim();
  if (!ORDER_FORMAT.test(no))
    return (
      `訂單編號格式不對：要 QY 加 10 位數字，例如 QY2611110146。收到的是「${no}」。` +
      '請向顧客確認完整的訂單編號，不要自己補字或猜。'
    );
  const o = ORDERS[no];
  if (!o || o.member !== member) return NOT_FOUND;

  if (name === 'get_order') {
    const mine = bo.tickets.filter((t) => t.訂單 === no);
    return pyJson({
      訂單編號: no,
      下單日: zhDate(o.下單日),
      商品: o.商品.map((i) => `${i.名稱}（NT$${comma(i.單價)}）`),
      訂單金額: `NT$${comma(orderTotal(o))}`,
      ...(o.送達日
        ? { 送達日: zhDate(o.送達日), 可申請退貨到: zhDate(returnDeadline(o.送達日)) }
        : { 送達日: '尚未送達' }),
      退換貨單: mine.length
        ? mine.map((t) => ({
            單號: t.單號,
            類型: t.類型,
            品項: t.品項,
            狀態: t.狀態,
            ...(t.換成 === undefined ? {} : { 換成: t.換成 }),
          }))
        : '無',
    });
  }
  if (name === 'get_shipping') {
    const s = o.物流;
    return pyJson({
      訂單編號: no,
      物流狀態: s.狀態,
      出貨日: zhDate(s.出貨日),
      ...(s.送達日 ? { 送達日: zhDate(s.送達日) } : {}),
      ...(s.預計送達日 ? { 預計送達日: zhDate(s.預計送達日) } : {}),
    });
  }

  const item = findItem(o, args.item);
  if (!item)
    return `這筆訂單裡找不到「${pyStr(args.item)}」。商品有：${o.商品.map((i) => i.名稱).join('、')}`;
  const deadline = o.送達日 ? returnDeadline(o.送達日) : null;
  const inWindow = deadline !== null && bo.today <= deadline;
  const sizes = item.可換尺寸 ?? [];

  if (name === 'check_return_eligibility') {
    if (bo.busy) return BUSY;
    const open = bo.active(no, item.品項).map((t) => `${t.單號}（${t.類型}）`);
    const view: Record<string, unknown> = {
      商品: item.名稱,
      可以退: inWindow && !item.贈品 ? '可以' : '不可以',
      可以換: inWindow && sizes.length && !exchanged(bo, no, item) ? '可以' : '不可以',
      最後一天: deadline ? zhDate(deadline) : '尚未送達',
      進行中的單: open.length ? open : '無',
    };
    if (sizes.length)
      view['各尺寸庫存'] = Object.fromEntries(
        sizes.map((s) => [`${s} 號`, (bo.stock[stockKey(item.品項, s)] ?? 0) > 0 ? '有' : '無']),
      );
    if (bo.gift_field && !item.贈品) {
      const [must, left] = bo.giftMustReturn(no, o, item.品項);
      view['如果退這件，贈品要不要寄回'] = must
        ? `要。退貨後訂單金額 NT$${comma(left)}，低於 NT$${comma(GIFT_THRESHOLD)}`
        : `不用。退貨後訂單金額 NT$${comma(left)}`;
      view['如果換這件，贈品要不要寄回'] = '不用。換貨不改變訂單金額';
    }
    return pyJson(view);
  }

  if (!inWindow || deadline === null)
    return `${item.名稱} 已超過可以申請的最後一天（${deadline ? zhDate(deadline) : '尚未送達'}）。`;
  if (name === 'create_exchange' && exchanged(bo, no, item))
    return `${item.名稱} 已經換過一次，每件商品只能換一次。`;
  const open = bo.guard_open_ticket ? bo.active(no, item.品項)[0] : undefined;
  if (open)
    return (
      `${item.名稱} 已經有一張進行中的${open.類型}單 ${open.單號}。` +
      `同一件商品不能同時有兩張進行中的單；要改成別的處理方式，請先取消 ${open.單號}。`
    );

  if (name === 'create_return')
    return bo.write(`return|${no}|${item.品項}`, () => {
      const [must, left] = bo.giftMustReturn(no, o, item.品項);
      const t = bo.newTicket('退貨', no, item.品項);
      const gift = !bo.gift_field
        ? ''
        : must
          ? `贈品要一起寄回（退貨後訂單金額 NT$${comma(left)}，低於 NT$${comma(GIFT_THRESHOLD)}）。`
          : '贈品不用寄回。';
      return `退貨單 ${t.單號} 已建立：${item.名稱}。請在 ${zhDate(deadline)} 前把商品寄回。${gift}`;
    });

  if (name === 'create_exchange') {
    const size = args.new_size;
    if (typeof size !== 'number' || !sizes.includes(size))
      return `${item.名稱} 沒有 ${pyStr(size)} 號可以換。可以換的尺寸：${sizes.map((s) => `${s} 號`).join('、')}`;
    const key = stockKey(item.品項, size);
    if ((bo.stock[key] ?? 0) <= 0) return `${size} 號目前沒有庫存。`;
    return bo.write(`exchange|${no}|${item.品項}|${size}`, () => {
      bo.stock[key] = (bo.stock[key] ?? 0) - 1;
      const t = bo.newTicket('換貨', no, item.品項, { 換成: `${size} 號` });
      return (
        `換貨單 ${t.單號} 已建立：${item.名稱} 換成 ${size} 號。請在 ${zhDate(deadline)} 前把原本的商品寄回，` +
        `收到後 2 個工作天內寄出 ${size} 號。換貨不改變訂單金額，贈品不用寄回。`
      );
    });
  }

  return `沒有叫「${name}」的工具。`;
}

/**
 * 退款專員（協調類工具：把另一個 Agent 當工具用）。書裡用這段固定的程式代替，只回答、不動錢；
 * 退款金額由系統從訂單算出，小晴和退款專員都不填金額。
 */
export function refundAgent(t: Ticket): string {
  if (t.類型 !== '退貨') return `退款專員：${t.單號} 是換貨單，換貨不退款。`;
  if (t.狀態 !== '進行中') return `退款專員：${t.單號} 目前是「${t.狀態}」，不會退款。`;
  const order = ORDERS[t.訂單];
  const item = order && findItem(order, t.品項);
  return (
    `退款專員：${t.單號}（${item?.名稱}）會退 NT$${comma(item?.單價 ?? 0)}，金額由系統從訂單算出。` +
    `倉庫收到並檢查完退回的商品後，${REFUND_DAYS} 個工作天內退到原付款方式。`
  );
}

export interface Progress {
  記錄日: string;
  單據: Record<string, string>[];
}

/** 退換貨進度（4.7 的記憶）：由程式從後台寫成固定欄位，模型讀得到、改不了。 */
export function progressOf(bo: Backoffice, member: string): Progress | null {
  const mine = bo.tickets.filter((t) => ORDERS[t.訂單]?.member === member);
  if (!mine.length) return null;
  return {
    記錄日: zhDate(bo.today),
    單據: mine.map((t) => {
      const order = ORDERS[t.訂單];
      return {
        單號: t.單號,
        類型: t.類型,
        訂單: t.訂單,
        商品: (order && findItem(order, t.品項)?.名稱) ?? '',
        狀態: t.狀態,
        建立: t.建立,
        ...(t.換成 === undefined
          ? {}
          : { 換成: t.換成, 下一步: `等顧客寄回原本的商品，收到後 2 個工作天內寄出 ${t.換成}` }),
      };
    }),
  };
}

/** 系統提示＋找回來的文件；有退換貨進度（記憶）時，接在最後面（4.7）。 */
export function buildSystem(
  systemPrompt: string,
  passages: readonly Fragment[],
  progress?: Progress | null,
  extra = '',
): string {
  const lines = [
    extra ? systemPrompt.replace('以下是從', `${extra}以下是從`) : systemPrompt,
    ...passages.map((p, i) => `【資料 ${i + 1}｜${p.name}】${p.text}`),
  ];
  if (progress) lines.push('以下是這位顧客目前的退換貨進度（由系統記錄）：', pyJson(progress));
  return lines.join('\n');
}
