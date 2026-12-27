/**
 * 晴衣選物的三筆訂單（書第 3 章）和跟訂單有關的規則：滿額贈品的門檻、退款天數、訂單編號的格式。
 * 移植自書的 ch_06/code/shop.py；全部是故事裡的假資料。
 */
import { text } from './py-format';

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
export const ORDER_FORMAT = /^QY\p{Nd}{10}$/u;
/** 倉庫收到並檢查完退回的商品後，幾個工作天內退款。 */
export const REFUND_DAYS = 3;

/** 一筆訂單的商品金額合計。 */
export const orderTotal = (o: Order): number => o.商品.reduce((sum, i) => sum + i.單價, 0);

/** 模型填的品項，可以是品項（鞋子）或名稱的一部分（白色休閒鞋）。 */
export const findItem = (o: Order, item: unknown): Item | undefined => {
  const want = text(item).trim();
  return want ? o.商品.find((i) => want === i.品項 || i.名稱.includes(want)) : undefined;
};
