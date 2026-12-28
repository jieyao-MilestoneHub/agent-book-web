/**
 * 事件帶來的原文怎麼放進畫面。原文（文件、提示、模型的輸出、工具的回傳）一律當文字放（R11），
 * 標上 data-at-raw，跟這條線自己寫的字分開；語言不是這一頁的語言時再標 lang，螢幕閱讀器才唸得對。
 * 透視窗的每一塊（view-step.ts、view-chips.ts）都從這裡拿，標法才只有一種。
 */
import { h } from '../dom';
import { langFor, type Part, type Strings } from './strings';

/** 放原文的四個函式。這一頁是什麼語言在建立時說一次，之後每一塊照同一條規則標 lang。 */
export interface RawKit {
  /** 這段原文要標成什麼語言；跟這一頁相同就不標。 */
  langOf(text: string, lang?: string): string | undefined;
  /** 事件帶來的原文：標上 data-at-raw，有 lang 就寫上去。 */
  raw(text: string, lang?: string, cls?: string): HTMLElement;
  /** 一句話裡網站寫的字照放，原文的那幾段各自包起來。 */
  renderParts(parts: readonly Part[]): (Node | string)[];
  /** 原文：一字不差，放在透視窗那張紙上；長的在紙裡面捲動。 */
  paper(text: string, label: string, lang?: string): HTMLElement;
}

/** 畫透視窗要的兩樣東西：這條線自己寫的字，和放原文的函式。 */
export interface Page {
  S: Strings;
  kit: RawKit;
}

/** locale：這一頁的語言（zh-hant、zh-hans、en），決定沒標語言的原文要不要標成中文。 */
export function rawKit(locale: string): RawKit {
  const langOf = (text: string, lang?: string): string | undefined => langFor(locale, text, lang);
  const raw = (text: string, lang?: string, cls?: string): HTMLElement =>
    h('span', { 'data-at-raw': '', lang: langOf(text, lang), class: cls }, text);
  return {
    langOf,
    raw,
    renderParts: (parts) => parts.map((p) => (typeof p === 'string' ? p : raw(p.raw, p.lang))),
    paper: (text, label, lang) =>
      h(
        'div',
        {
          class: 'at-paper',
          tabindex: '0',
          role: 'group',
          'aria-label': label,
          'data-at-raw': '',
          lang: langOf(text, lang),
        },
        text,
      ),
  };
}
