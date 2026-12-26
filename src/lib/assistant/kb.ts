/**
 * 知識內容的形狀：src/content/<語系>/assistant-kb.json 與 faq.json。
 * 繁體中文是原稿（店內文件就是書的 16 段），簡體由 npm run gen:zh-hans 產生，英文手寫。
 */
import { createRetriever, type Fragment, type Retriever } from './bm25';
import type { AssistantLocale } from './types';

export interface KbSection {
  title: string;
  text: string;
  /** 這一段在講第幾站（本書導覽用來附上前往那一站的按鈕）。 */
  station?: number;
  /** 這一站還在製作中，不附按鈕。 */
  soon?: boolean;
}
export interface KbDoc {
  doc: string;
  sections: KbSection[];
}
/** 書裡實測過的一句回答：問句一字不差、找到的文件也對得上時才用。 */
export interface Recorded {
  ask: string;
  quote: string;
  station: number;
  level: number;
  state: string;
  /** 這句回答當時紙上的文件；找回來的前幾段要包含它們。 */
  needs: string[];
}
export interface Kb {
  /** 片段名稱裡「文件」和「小標」中間的字。 */
  sep: string;
  docs: KbDoc[];
  site: KbDoc[];
  faqDoc: string;
  tool: { opened: string; soon: string; unknown: string; nothing: string };
  /** 每一步「套用了哪條規則」的說明，頁面的語言。 */
  rules: Record<RuleKey, string>;
  recorded: Recorded[];
}
export type RuleKey =
  | 'offline'
  | 'entryPass'
  | 'entryBlock'
  | 'routeShop'
  | 'routeGuide'
  | 'routeNone'
  | 'retrieve'
  | 'thinkAnswer'
  | 'thinkTool'
  | 'thinkDone'
  | 'thinkRecorded'
  | 'tool'
  | 'toolHandoff'
  | 'toolHanded'
  | 'toolNotApproved'
  | 'confirm'
  | 'exitLinks'
  | 'exitLinksGuide'
  | 'stop'
  | 'stopCap'
  | 'handoff'
  | 'handoffNoModel'
  | 'budgetOk'
  | 'budgetBlocked'
  | 'logYes'
  | 'logNone'
  | 'logBlocked'
  | 'compact';
/** 常見問答：reviewed 是人工審過、會進知識庫的；draft 是 npm run faq:pull 拉回來的候選，不會被讀取。 */
export interface Faq {
  reviewed: { question: string; answer: string }[];
  draft: unknown[];
}

export interface SiteFragment extends Fragment {
  station?: number;
  soon?: boolean;
}

/** 書的 FRAGMENTS：每一段叫「文件・小標」。 */
export const fragmentsOf = (kb: Pick<Kb, 'sep' | 'docs'>): Fragment[] =>
  kb.docs.flatMap((d) => d.sections.map((s) => ({ name: `${d.doc}${kb.sep}${s.title}`, text: s.text })));

/** 本書導覽的片段：網站自己的內容，加上審過的常見問答。 */
export const siteFragmentsOf = (kb: Kb, faq: Faq): SiteFragment[] => [
  ...kb.site.flatMap((d) =>
    d.sections.map((s) => ({
      name: `${d.doc}${kb.sep}${s.title}`,
      text: s.text,
      ...(s.station === undefined ? {} : { station: s.station }),
      ...(s.soon ? { soon: true } : {}),
    })),
  ),
  ...faq.reviewed.map((f) => ({ name: `${kb.faqDoc}${kb.sep}${f.question}`, text: f.answer })),
];

/** 一個語系跑對話要用的知識：兩個找資料的索引，加上原始內容。 */
export interface Knowledge {
  locale: AssistantLocale;
  kb: Kb;
  shop: Retriever;
  site: Retriever;
  siteFragments: SiteFragment[];
}

export const knowledgeOf = (locale: AssistantLocale, kb: Kb, faq: Faq): Knowledge => {
  const siteFragments = siteFragmentsOf(kb, faq);
  return {
    locale,
    kb,
    shop: createRetriever(fragmentsOf(kb)),
    site: createRetriever(siteFragments),
    siteFragments,
  };
};

/** 頁面語言不是繁體中文時，書的原文（工具回傳、固定回覆）要標出語言。 */
export const bookLang = (locale: AssistantLocale): { lang?: string } =>
  locale === 'zh-hant' ? {} : { lang: 'zh-Hant' };
