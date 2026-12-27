/**
 * 十個工具的定義：模型看得到的全部內容就是這些名稱、說明和參數。移植自書的 ch_06/code/shop.py 的 TOOLS。
 * 工具怎麼執行在 shop.ts；模型看不到那一邊的程式。
 */
import type { ToolDef } from './types';

/** 這些欄位由程式從登入狀態帶入；模型自己填了，工具就拒絕執行。 */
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
