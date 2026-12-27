/**
 * 事件帶來的原文怎麼放進畫面。原文（文件、提示、模型的輸出、工具的回傳）一律當文字放（R11），
 * 標上 data-at-raw，跟這條線自己寫的字分開；語言不是這一頁的語言時再標 lang，螢幕閱讀器才唸得對。
 * 透視窗的每一塊（view-step.ts、view-chips.ts）都從這裡拿，標法才只有一種。
 */
import { h } from '../dom';
import { langFor, type Part } from './strings';

/** 這一頁的語言：決定沒標語言的原文要不要標成中文。 */
let pageLocale = 'zh-hant';
/** 掛上透視窗之前先說這一頁是什麼語言（mount-trace.ts 呼叫）。 */
export const usePageLocale = (locale: string): void => {
  pageLocale = locale;
};
export const langOf = (text: string, lang?: string): string | undefined => langFor(pageLocale, text, lang);

/** 事件帶來的原文：標上 data-at-raw，有 lang 就寫上去。 */
export const raw = (text: string, lang?: string, cls?: string): HTMLElement =>
  h('span', { 'data-at-raw': '', lang: langOf(text, lang), class: cls }, text);

/** 一句話裡網站寫的字照放，原文的那幾段各自包起來。 */
export const renderParts = (parts: readonly Part[]): (Node | string)[] =>
  parts.map((p) => (typeof p === 'string' ? p : raw(p.raw, p.lang)));

/** 原文：一字不差，放在透視窗那張紙上；長的在紙裡面捲動。 */
export const paper = (text: string, label: string, lang?: string): HTMLElement =>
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
  );
