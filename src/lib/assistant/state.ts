/**
 * 一段新對話的起點：後台照書第 4 章的結果（外套的退貨單 R1114001 進行中），故事裡的今天是 11 月 17 日。
 * 屬於契約的一部分，只在整合分支上修改。
 */
import type { ConversationState } from './types';

/** 讀者扮演的會員與那筆雙 11 的訂單（書的 shop.py）。 */
export const MEMBER = 'M001';
export const DEMO_ORDER = 'QY2611110146';
export const STORY_TODAY = '2026-11-17';

export const initialState = (): ConversationState => ({
  v: 1,
  role: 'shop',
  messages: [],
  backoffice: {
    today: STORY_TODAY,
    tickets: [
      {
        單號: 'R1114001',
        類型: '退貨',
        訂單: DEMO_ORDER,
        品項: '外套',
        狀態: '進行中',
        建立: '11 月 14 日（會員中心）',
      },
    ],
    stock: { '鞋子|25': 3, '鞋子|26': 1, '鞋子|23': 2, '鞋子|22': 0 },
    emails: [],
    keys: {},
  },
  turn: 0,
});
