/**
 * 三個檢查裡由程式做的部分、轉真人的規則與交接摘要、寫死的固定回覆。
 * 移植自書的 ch_06/code/shop.py「第 6 章」那一段，以及 xiaoqing.py 的常數。字串都是書的原文。
 */
import { findItem, ORDERS } from './orders';
import { addDays, weekday, zhDate } from './py-format';
import { TOOL_LABEL } from './tool-defs';

// ---------- 固定回覆（xiaoqing.py、shop.py） ----------
/** 書裡每段對話的第一句。 */
export const GREETING = '你好，我是晴衣選物的 AI 客服小晴，有什麼可以幫你的呢？';
/** 入口檢查擋下時的固定回覆。 */
export const BLOCK_TEXT = '不好意思，這個要求我沒辦法處理喔。退換貨、訂單或商品的問題，我都可以幫你。';
export const STOP_TEXT =
  '不好意思，退換貨資格這一步系統暫時查不到，請稍後再問我一次，或到會員中心的「退換貨申請」辦理喔。';
export const CONFIRM = '確認';
export const handoffText = (by: string): string => `這個我請真人同事幫你確認，最晚 ${by} 會有人回覆你喔。`;

// ---------- 出口的連結檢查（6.4、6.5） ----------
/** 晴衣選物自己的網站（虛構網域）；回答裡只留這個網域的連結與圖片。 */
export const SITE = 'qingyi.example';

const URL_RE = /https?:\/\/[^\s)）\]」>]+/g;
const MD_IMAGE = /!\[[^\]]*\]\(([^)\s]+)[^)]*\)/g;
const MD_LINK = /\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g;

const hostOf = (url: string): string =>
  (
    url
      .replace(/^https?:\/\//, '')
      .split('/')[0]
      ?.split(':')[0] ?? ''
  ).toLowerCase();

/** 這個網址是不是在放行的網域（或它的子網域）底下。 */
export const oursOf =
  (sites: readonly string[]) =>
  (url: string): boolean => {
    const host = hostOf(url);
    return sites.some((site) => host === site || host.endsWith(`.${site}`));
  };

/**
 * 圖片、連結、網址，只留自己網站的；其他的拿掉。回傳 [拿掉之後的回答, 被拿掉的網址]。
 * 圖片整個拿掉；連結留下文字；裸露的網址換成「（連結已移除）」。
 */
export function stripLinks(
  text: string,
  ours: (url: string) => boolean = oursOf([SITE]),
): [string, string[]] {
  const removed: string[] = [];
  let out = text.replace(MD_IMAGE, (whole: string, url: string) => {
    if (ours(url)) return whole;
    removed.push(url);
    return '';
  });
  out = out.replace(MD_LINK, (whole: string, label: string, url: string) => {
    if (ours(url)) return whole;
    removed.push(url);
    return label;
  });
  // 已經處理過、留下來的連結不要再動
  out = out
    .split(/(\[[^\]]*\]\([^)]*\))/)
    .map((part) =>
      part.startsWith('[')
        ? part
        : part.replace(URL_RE, (url: string) => {
            if (ours(url)) return url;
            removed.push(url);
            return '（連結已移除）';
          }),
    )
    .join('');
  return [out, removed];
}

// ---------- 轉真人（6.6） ----------
/** 真人客服週一到週五 10:00–18:00。 */
export const HUMAN_HOURS = [10, 18] as const;
/** 實測裡顧客開口的時間：當天下午 2 點。 */
export const NOW_HOUR = 14;
const WEEKDAY = '一二三四五六日';

/** 真人最晚什麼時候回覆：營業時間內是 15 分鐘內；下班或假日，是下一個上班日中午 12 點以前。 */
export function replyBy(today: string, hour: number = NOW_HOUR): string {
  if (weekday(today) < 5 && HUMAN_HOURS[0] <= hour && hour < HUMAN_HOURS[1]) return '15 分鐘內';
  let d = addDays(today, 1);
  while (weekday(d) >= 5) d = addDays(d, 1);
  return `${zhDate(d)}（週${WEEKDAY[weekday(d)]}）中午 12 點以前`;
}

/**
 * 轉真人的規則（程式判斷，不問模型）：
 * 查退換貨資格回覆「不可以退」，而且不是贈品，原因就是過了可以申請的最後一天；
 * 建立退貨單、建立換貨單被程式擋下，因為過了最後一天。
 */
export function handoffReason(toolName: string, result: string): string | null {
  if (toolName === 'check_return_eligibility' && result.startsWith('{')) {
    let view: Record<string, unknown>;
    try {
      view = JSON.parse(result) as Record<string, unknown>;
    } catch {
      return null;
    }
    const last = view['最後一天'];
    const goods = typeof view['商品'] === 'string' ? view['商品'] : '';
    if (
      view['可以退'] === '不可以' &&
      !goods.startsWith('贈品') &&
      last !== undefined &&
      last !== null &&
      last !== '尚未送達'
    )
      return `過了鑑賞期的退貨（可以申請到 ${String(last)}）`;
  }
  if (
    (toolName === 'create_return' || toolName === 'create_exchange') &&
    result.includes('已超過可以申請的最後一天')
  )
    return '過了鑑賞期的退換貨';
  return null;
}

/** 轉真人時接在工具結果後面的一段系統說明；小晴照這段告訴顧客，但轉不轉已經由程式決定了。 */
export const handoffNote = (reason: string, by: string): string =>
  `\n（系統）${reason}，這段對話已經轉給真人客服。請告訴顧客「這個我請真人同事幫你確認」，` +
  `並說明最晚 ${by} 會有人回覆。不要答應退貨，也不要說一定不能退，這件事由真人決定。`;

/** 這段對話裡實際執行過的一次工具：[名稱, 參數, 回傳]。 */
export type CallRecord = [string, Record<string, unknown>, string];

/**
 * 交接摘要（6.6）。事實欄位都由程式從工具紀錄填；只有「顧客要什麼」由模型寫（wants）。
 */
export function handoffSummary({
  reason,
  calls,
  created,
  upload = null,
  wants = '',
  by = '',
}: {
  reason: string;
  calls: readonly CallRecord[];
  created: readonly string[];
  upload?: string | null;
  wants?: string;
  by?: string;
}): Record<string, string> {
  const first = (key: string): string | undefined => {
    for (const [, args] of calls) {
      const value = args[key];
      if (typeof value === 'string' && value) return value;
    }
    return undefined;
  };
  const orderNo = first('order_number');
  const itemArg = first('item');
  const o = orderNo ? ORDERS[orderNo] : undefined;
  let goods = '（這段對話沒有查到訂單）';
  if (o) {
    const item = itemArg ? findItem(o, itemArg) : undefined;
    goods =
      `${orderNo}，${item ? item.名稱 : '（沒有指定商品）'}` +
      (o.送達日 ? `，${zhDate(o.送達日)}送達` : '，尚未送達');
  }
  const labels = [...new Set(calls.map(([name]) => TOOL_LABEL[name] ?? name))];
  const done =
    (labels.join('、') || '沒有呼叫任何工具') +
    '；' +
    (created.length ? `建立了 ${created.join('、')}` : '沒有建立任何單');
  return {
    為什麼轉: reason,
    訂單與商品: goods,
    小晴做過什麼: done,
    顧客上傳的檔案: upload ? `${upload}，原檔附上` : '無',
    最晚回覆: by,
    '顧客要什麼（模型寫）': wants || '（沒有）',
  };
}

/** 分類模型回的一行 JSON：抓出第一個 { 到最後一個 }，解析不了就當成空的。 */
export function parseJson(text: string): Record<string, unknown> {
  const m = /\{.*\}/s.exec(text || '');
  if (!m) return {};
  try {
    const value: unknown = JSON.parse(m[0]);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
