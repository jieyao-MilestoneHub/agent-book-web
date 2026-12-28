/**
 * 常見問題的候選清單只存「去掉個資的問法」。入口那一步的模型已經改寫過一次，這裡再用程式遮一次：
 * 信箱、電話、訂單編號以外的長數字。不存 IP、不存回答、不存對話。
 */
export interface FaqRow {
  question: string;
  role: 'shop' | 'guide';
  locale: string;
  count: number;
  firstDay: string;
  lastDay: string;
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/**
 * 幾組數字中間用空白、連字號、句點、斜線或括號隔開（可以帶國際碼），加起來 8 位以上才算電話。
 * 這樣寫的日期（2026/12/28）也會被遮掉：寧可多遮。
 */
const PHONE = /\+?\(?\d{1,4}(?:[\s./()-]{1,2}\d{1,4}){1,4}(?!\d)/g;
/** 訂單編號（QY 加 10 位數字）原樣留下，其餘 6 位以上的數字都遮掉。 */
const LONG_DIGITS = /QY\d{10}(?!\d)|\d{6,}/g;

export const MAX_QUESTION_CHARS = 200;
/**
 * 候選清單最多幾筆（docs/assistant-security.md 的 R16）。滿了就只更新既有問句的次數，不收新的：
 * 有人一直灌不同的問句時，帳本的儲存不會跟著一直長大。
 */
export const MAX_FAQ_ROWS = 2000;

export const maskPii = (text: string): string =>
  text
    .replace(EMAIL, '〔信箱〕')
    .replace(PHONE, (m) => (m.replace(/\D/g, '').length >= 8 ? '〔電話〕' : m))
    .replace(LONG_DIGITS, (m) => (m.startsWith('QY') ? m : '〔數字〕'))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUESTION_CHARS);
