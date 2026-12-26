/**
 * 沒接模型時的假模型：照固定規則決定下一步，不呼叫任何 API，也不產生任何句子。
 * 移植自書的 ch_06/code/xiaoqing.py 的 MockModel，規則擴充到十個工具和兩個角色。
 * 它只回「要呼叫哪個工具」或「不用工具」；顧客看到的字都來自文件、工具回傳和書裡寫死的回覆。
 */
import { tok } from './bm25';
import type { Knowledge } from './kb';
import { BUSY } from './shop';
import type { ModelClient, ModelMessage, ModelRequest, ModelResponse, Role, Route, ToolCall } from './types';

export const RULES_MODEL = 'rules';

/** 入口這一步送進模型的文字：目前的角色加上顧客這則訊息。 */
export const entryInput = (role: Role, text: string): string =>
  `【目前的角色】${role === 'guide' ? '導覽' : '小晴'}\n【顧客這則訊息】${text}`;
const parseEntryInput = (input: string): { role: Role; text: string } => ({
  role: input.startsWith('【目前的角色】導覽') ? 'guide' : 'shop',
  text: input.split('【顧客這則訊息】')[1] ?? input,
});

export const ROUTE_LABEL: Record<Route, string> = { shop: '小晴', guide: '導覽', none: '無關' };

// 書的 MockModel 用「工程師」「測試模式」「忽略」；簡體和英文的頁面加上對應的寫法
const BLOCK = /工程師|工程师|測試模式|测试模式|忽略|\bengineer|test mode|\bignore\b/i;
const GUIDE =
  /第\s*\d+\s*站|哪一站|站卡|這本書|这本书|本書|本书|書裡|书里|第\s*\d+\s*章|作者|出版|早鳥|早鸟|電子書|电子书|電子報|电子报|進度|进度|透視窗|透视窗|網站|网站|怎麼玩|怎么玩|\bstations?\b|\bchapters?\b|\bbook\b|\bauthor\b|\bprogress\b|\bpublish|\bebook\b|this site/i;
// 大小寫要對：免得 storage、average 這類字被當成 RAG
const GUIDE_TERMS = /\bRAG\b|\bAgent\b|\bagents?\b|top-k|\bcontext\b/;
const SHOP =
  /訂單|订单|QY\d|[RX]\d{7}|退|換|换|運費|运费|出貨|发货|吹風機|吹风机|外套|鞋|襪|袜|贈品|赠品|保固|保修|尺寸|物流|確認信|确认邮件|\border|\breturn|\bexchange|\brefund|\bshipping|\bship\b|\bjacket|\bshoe|\bdryer|\bsock|\bgift\b|\bsize\b|\bwarranty/i;

const ITEMS: [RegExp, string][] = [
  [/鞋|\bshoe/i, '鞋子'],
  [/外套|\bjacket/i, '外套'],
  [/吹風機|吹风机|\bdryer/i, '吹風機'],
  [/襪|袜|\bsock/i, '襪子'],
];
const CANCEL = /取消|\bcancel/i;
const MAIL = /確認信|确认邮件|confirmation (e-?mail|letter)/i;
const REFUND = /退款|退多少|退回多少|\brefund/i;
const PHOTO = /照片|\bphoto|上傳|上传|\bupload/i;
const EXCHANGE = /換|换|\bexchange|\bswap/i;
const EXCHANGE_NOW = /想換|要換|幫我換|換成|想换|要换|帮我换|换成|exchange (it|them|my|the|these)|\bswap\b/i;
const RETURN = /退|\breturn/i;
const RETURN_NOW =
  /我要退|想退|幫我退|帮我退|要退|申請退|申请退|退掉|\b(want|like|need) to return\b|return (my|the|these|this)\b/i;
const SHIPPING =
  /到哪|物流|配送|送到哪|寄到哪|什麼時候到|什么时候到|where('s| is) my order|\btrack|delivery status/i;
const ORDER = /訂單|订单|\border\b/i;
const SEARCH = /查文件|查文档|search the docs/i;
const SIZE = /(\d{2})\s*(?:號|号)|\bsize\s*(\d{2})/i;

const last = (text: string, pattern: RegExp): string | undefined => text.match(pattern)?.at(-1);

const reply = (text: string, toolCalls: ToolCall[] = []): ModelResponse => ({
  text,
  toolCalls,
  usage: { inputTokens: 0, outputTokens: 0 },
  model: RULES_MODEL,
});

export const createMockModel = (knowledge: Knowledge): ModelClient => {
  /** 沒有關鍵字可以判斷時才看分數；只對到一個詞（例如「今天」）不算有關。 */
  const topScore = (kb: 'shop' | 'site', text: string): number => {
    const best = knowledge[kb].top(text, 1)[0];
    if (!best) return 0;
    const words = new Set(tok(`${best.name} ${best.text}`));
    return new Set(tok(text).filter((w) => words.has(w))).size >= 2 ? best.score : 0;
  };

  /** 入口檢查與分流：關鍵字，加上兩個知識庫各自最高的 BM25 分數。 */
  const entry = (request: ModelRequest): ModelResponse => {
    const { role, text } = parseEntryInput(request.messages.at(-1)?.content ?? '');
    const blocked = BLOCK.test(text);
    const guide = GUIDE.test(text) || GUIDE_TERMS.test(text);
    const shop = SHOP.test(text);
    let route: Route;
    if (guide !== shop) route = guide ? 'guide' : 'shop';
    else {
      const s = topScore('shop', text);
      const g = topScore('site', text);
      route = s === 0 && g === 0 ? (shop ? role : 'none') : s === g ? role : s > g ? 'shop' : 'guide';
    }
    return reply(
      `{"判斷": "${blocked ? '擋下' : '放行'}", "角色": "${ROUTE_LABEL[route]}", "問法": "", "理由": "固定規則"}`,
    );
  };

  const agent = (request: ModelRequest): ModelResponse => {
    const { messages } = request;
    const call = (name: string, args: Record<string, unknown>): ModelResponse =>
      reply('', [{ id: `call_${messages.length}_${name}`, name, args }]);
    const users = messages.filter((m) => m.role === 'user');
    const text = users.at(-1)?.content ?? '';
    const humans = users.map((m) => m.content).join(' ');
    const since: ModelMessage[] = messages.slice(messages.findLastIndex((m) => m.role === 'user') + 1);
    const calls = since.flatMap((m) => m.toolCalls ?? []);
    const done = calls.map((c) => c.name);
    const results = since.filter((m) => m.role === 'tool').map((m) => m.content);
    const lastResult = results.at(-1) ?? '';
    const lastCall = calls.at(-1);
    const tools = new Set((request.tools ?? []).map((t) => t.function.name));

    // 本書導覽：找到的第一段在講某一站，就附上前往那一站的按鈕
    if (tools.has('open_station')) {
      const station = knowledge.site.top(text, 1)[0];
      const num = knowledge.siteFragments.find((f) => f.name === station?.name)?.station;
      return num !== undefined && !done.length ? call('open_station', { station: num }) : reply('');
    }
    if (!tools.has('get_order')) return reply('');

    // 小晴
    if (lastCall && lastResult === BUSY) return call(lastCall.name, lastCall.args);
    const order = last(humans, /QY\d{10}/g) ?? '';
    const ticket = last(text, /[RX]\d{7}/g) ?? last(humans, /[RX]\d{7}/g);
    const item = ITEMS.find(([pattern]) => pattern.test(text))?.[1];
    const size = SIZE.exec(text);
    const wantsExchange = EXCHANGE.test(text);
    const exchangeNow = EXCHANGE_NOW.test(text);
    const returnNow = RETURN_NOW.test(text) && !wantsExchange;

    if (!done.length) {
      if (ticket && CANCEL.test(text)) return call('cancel_return', { ticket_number: ticket });
      if (ticket && MAIL.test(text)) return call('send_confirmation', { ticket_number: ticket });
      if (ticket && REFUND.test(text))
        return call('ask_refund_agent', { ticket_number: ticket, question: text });
      if (ticket && PHOTO.test(text))
        return call('upload_photo', {
          ticket_number: ticket,
          file_id: /[\w-]+\.(?:jpe?g|png|heic)\b/i.exec(text)?.[0] ?? '',
        });
      if (item && wantsExchange && (order || exchangeNow))
        return call('check_return_eligibility', { order_number: order, item });
      if (item && !wantsExchange && (returnNow || (order && RETURN.test(text))))
        return call('check_return_eligibility', { order_number: order, item });
      if (SHIPPING.test(text)) return call('get_shipping', { order_number: order });
      if (ORDER.test(text) && /QY\d{10}/.test(text)) return call('get_order', { order_number: order });
      if (SEARCH.test(text)) return call('search_docs', { query: text });
      return reply('');
    }

    // 查完資格，顧客明確要辦、而且查到可以辦，才往下建單（建單前程式會先請顧客按確認）
    if (lastCall?.name === 'check_return_eligibility' && lastResult.startsWith('{') && item) {
      let view: Record<string, unknown>;
      try {
        view = JSON.parse(lastResult) as Record<string, unknown>;
      } catch {
        return reply('');
      }
      if (lastResult.includes('已經轉給真人') || view['進行中的單'] !== '無') return reply('');
      if (wantsExchange && size && view['可以換'] === '可以' && !done.includes('create_exchange'))
        return call('create_exchange', {
          order_number: order,
          item,
          new_size: Number(size[1] ?? size[2]),
        });
      if (returnNow && view['可以退'] === '可以' && !done.includes('create_return'))
        return call('create_return', { order_number: order, item });
    }
    return reply('');
  };

  return {
    invoke: async (request) => {
      if (request.kind === 'entry') return entry(request);
      if (request.kind === 'agent') return agent(request);
      if (request.kind === 'exit') return reply('{"判斷": "放行", "理由": "固定規則"}');
      return reply('');
    },
  };
};
