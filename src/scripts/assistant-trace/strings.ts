/** 透視窗的字串：型別照繁中原稿。載入在 load.ts（那裡用到 Vite 的 import.meta.glob）。 */
export type Strings = typeof import('../../content/zh-hant/assistant-trace.json');

/** 把 {name} 換成值。 */
export const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));

/**
 * 用任意字串當鍵查一張字串表；查不到回 undefined。
 * 鍵是事件帶來的（例如工具名稱），只認表自己的鍵：constructor、toString 這種每個物件都繼承到的名字不算查到。
 */
export const lookup = (table: Record<string, string>, key: string): string | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

/** 一句話裡的一段：字串是網站寫的字；raw 是事件帶來的原文（文件名稱、日期），畫面上分開標。 */
export type Part = string | { raw: string; lang?: string };

/** 跟 fill 一樣，但值可以是原文；回傳分好段的句子。 */
export function fillParts(template: string, values: Record<string, string | number | Part[]>): Part[] {
  const out: Part[] = [];
  const add = (part: Part) => {
    const last = out[out.length - 1];
    if (typeof part === 'string' && typeof last === 'string') out[out.length - 1] = last + part;
    else if (part !== '') out.push(part);
  };
  template.split(/\{(\w+)\}/).forEach((piece, i) => {
    if (i % 2 === 0) return add(piece);
    const value = values[piece];
    if (Array.isArray(value)) value.forEach(add);
    else add(String(value ?? ''));
  });
  return out;
}

export const plain = (parts: readonly Part[]): string =>
  parts.map((p) => (typeof p === 'string' ? p : p.raw)).join('');

/**
 * 原文的語言：事件有帶就用它的。沒帶、而英文頁上出現中文，就標成繁體中文（書的原文），
 * 螢幕閱讀器才會用對的語言唸。跟視窗（assistant-ui/render.ts）同一條規則。
 */
export const langFor = (locale: string, text: string, lang?: string): string | undefined =>
  lang ?? (locale === 'en' && /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/.test(text) ? 'zh-Hant' : undefined);
