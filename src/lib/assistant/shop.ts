/**
 * 十個工具的執行、退款專員、退換貨進度和系統提示的組法。移植自書的 ch_06/code/shop.py（第 4 章就有的那一半）。
 *
 * 回傳的字串就是書的原文，一個字都不改：tests/unit/assistant/book-parity.test.ts 拿 Python 產生的對照資料逐字比對。
 * 模型看不到這裡的程式，只看得到工具定義（tool-defs.ts）。訂單在 orders.ts，後台在 backoffice.ts，
 * 日期和 Python 的字串格式在 py-format.ts。
 *
 * 跟書不一樣的地方：店內文件不寫在這裡，由呼叫端傳入（原文在 src/content/zh-hant/assistant-kb.json，
 * 簡體與英文各有譯文）。runTool 照書的同一個函式一段一段對著寫，所以比一般的函式長。
 */
import { stockKey, type Backoffice } from './backoffice';
import type { Fragment } from './bm25';
import {
  findItem,
  GIFT_THRESHOLD,
  MEMBER_EMAIL,
  ORDER_FORMAT,
  ORDERS,
  orderTotal,
  REFUND_DAYS,
  type Item,
} from './orders';
import { comma, pyJson, pyStr, returnDeadline, text, zhDate } from './py-format';
import { HOST_ONLY } from './tool-defs';
import type { Ticket } from './types';

// ---------- 工具的執行（程式這一側） ----------
export const NOT_FOUND = '查無此訂單。';
export const BUSY = '系統忙碌，請稍後再試。';

type Args = Record<string, unknown>;
export type Search = (query: string) => Fragment[];

const exchanged = (bo: Backoffice, orderNo: string, item: Item): boolean =>
  bo.tickets.some((t) => t.訂單 === orderNo && t.類型 === '換貨' && t.品項 === item.品項);

/** 一次工具呼叫的環境，都由程式帶入，模型填不到：哪位會員、哪個後台、查文件的函式、顧客上傳的檔名。 */
export interface ToolHost {
  member: string;
  bo: Backoffice;
  search?: Search;
  uploads?: readonly string[];
}

/**
 * 執行一次工具呼叫，回傳要接進 context 的文字。
 * member 由程式從登入狀態帶入；寫入類的工具，呼叫端（graph-tools.ts）要先拿到顧客的確認才會走到這裡。
 */
export function runTool({ name, args }: { name: string; args: Args }, host: ToolHost): string {
  const { member, bo, search, uploads = [] } = host;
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
      const t = bo.newTicket({ kind: '退貨', orderNo: no, item: item.品項 });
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
      const t = bo.newTicket({ kind: '換貨', orderNo: no, item: item.品項, 換成: `${size} 號` });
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
  { progress, extra = '' }: { progress?: Progress | null; extra?: string } = {},
): string {
  const lines = [
    extra ? systemPrompt.replace('以下是從', `${extra}以下是從`) : systemPrompt,
    ...passages.map((p, i) => `【資料 ${i + 1}｜${p.name}】${p.text}`),
  ];
  if (progress) lines.push('以下是這位顧客目前的退換貨進度（由系統記錄）：', pyJson(progress));
  return lines.join('\n');
}
