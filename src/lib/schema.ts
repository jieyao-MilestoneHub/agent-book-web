import { z } from 'astro/zod';

/** 三種結果：✗ 不能退、△ 不敢保證、✓ 可以退。符號固定，文字依語系。 */
export const OUTCOME_KINDS = ['no', 'unsure', 'yes'] as const;
export const outcomeKind = z.enum(OUTCOME_KINDS);
export type OutcomeKind = z.infer<typeof outcomeKind>;

const text = z.string().min(1);

export const stationsSchema = z.object({
  parts: z.array(z.object({ id: z.number().int(), label: text })).length(3),
  stations: z
    .array(
      z.object({
        num: z.number().int().min(1).max(9),
        part: z.number().int().min(1).max(3),
        name: text,
        chapter: text,
        hook: text,
        lab: text,
        teaser: text.optional(),
        playable: z.boolean(),
      }),
    )
    .length(9),
});
export type StationsContent = z.infer<typeof stationsSchema>;
export type StationMeta = StationsContent['stations'][number];

/** quote 是小晴的原話，畫在對話泡泡裡；summary 是實測結果的說明，畫在泡泡外面，不冒充她說的話。 */
const answer = z.union([z.object({ quote: text }).strict(), z.object({ summary: text }).strict()]);

/** 紙上「顧客那一行」的位置記號：放進 paper 裡，顧客的話就排在這裡，不放就排在最後。 */
export const ASK_SLOT = '@ask';

const unlockItem = z.object({ term: text, text });

export const levelStateSchema = z.object({
  /** 左上角清單（文件櫃、工具箱、步驟紀錄…）裡列出的項目；沒有清單的站留空。 */
  shelf: z.array(text).default([]),
  /** 這一次放上紙（送進模型的 context）的項目，排在系統提示後面；可以放 ASK_SLOT 指定顧客那一行的位置。 */
  paper: z.array(text).max(6),
  highlight: z.array(text).optional(),
  cut: z.array(text).optional(),
  answer,
  /** 同一題問好幾次的結果，書裡多半問 3 次，第 1 章問 10 次。 */
  tries: z.array(outcomeKind).min(1).max(10),
  note: text.optional(),
  /** 先猜再看揭曉時說「為什麼」：一句話指出紙上哪一行讓她這樣答。 */
  why: text.optional(),
  /** why 之外的實測細節（次數、token、代價），摺在透視窗的次數下面，讀者想看再打開。 */
  whyMore: text.optional(),
  /** 泡泡外另外攤開的一段，例如程式交給真人的交接摘要。 */
  aside: z.object({ title: text, text }).optional(),
});
export type LevelStateView = z.infer<typeof levelStateSchema>;

const task = z.discriminatedUnion('type', [
  z.object({ type: z.literal('find-line'), instruction: text, answer: text, hint: text }),
  z.object({
    type: z.literal('choose'),
    options: z.array(z.object({ id: text, label: text, state: text })).min(2),
  }),
  z.object({ type: z.literal('fix'), label: text, state: text }),
]);
export type Task = z.infer<typeof task>;

export const levelSchema = z.object({
  title: text,
  brief: text,
  /** 關卡說明的前情，摺起來；brief 只留讀者開始這一關需要知道的事。 */
  briefMore: text.optional(),
  ask: text,
  prompt: text,
  lesson: text,
  /** 碎片的補充，摺起來；lesson 只留這一關的重點。 */
  lessonMore: text.optional(),
  /** 這一關演出的新詞，一關最多三個；單一個也可以直接寫物件。 */
  unlock: z
    .union([unlockItem, z.array(unlockItem).max(3)])
    .optional()
    .transform((u) => (u === undefined ? [] : Array.isArray(u) ? u : [u])),
  /** 這一關的透視窗步驟要換說法時填；null 表示沿用整站的說法。 */
  steps: z
    .array(z.object({ label: text.optional(), explain: text.optional() }).nullable())
    .length(5)
    .optional(),
  task,
  start: text,
  win: text,
  states: z.record(z.string(), levelStateSchema),
});
export type Level = z.infer<typeof levelSchema>;

export const stationSchema = z
  .object({
    num: z.number().int(),
    mission: text,
    outcomes: z.object({ no: text, unsure: text, yes: text }),
    system: z.object({ tag: text, text }),
    /** tag 是紙上那一行左邊的標籤（例如「工具定義」「工具結果」）；省略時用 peek.itemTag。 */
    docs: z.record(z.string(), z.object({ name: text, text: z.string(), tag: text.optional() })),
    /** 透視窗裡各區塊的標題，每一站看的東西不同。{total}、{more}、{n} 會換成數字。 */
    peek: z.object({
      shelfTitle: text.optional(),
      shelfSub: text.optional(),
      paperTitle: text,
      paperSub: text,
      itemTag: text,
      triesTitle: text,
      /** 清單裡被拿掉的項目旁邊寫什麼；省略時用介面的「篩掉」。 */
      cut: text.optional(),
    }),
    /**
     * 這一站換掉介面上的通用說法。多數站的主角是小晴的回答，省略即可；
     * 透視窗放的不是小晴讀到的紙（例如評分表、框架的程式），或讀者扮演的不是店長時才填。
     */
    voice: z
      .object({
        peekSub: text.optional(),
        scene: text.optional(),
        actChoose: text.optional(),
        actFix: text.optional(),
        predictQuestion: text.optional(),
        /** 揭曉時「她答」那一格的名稱 */
        result: text.optional(),
      })
      .optional(),
    /** 清單裡總共有幾項；moreNames 是畫面上沒列出、可以展開看的其餘項目。沒有清單的站省略。 */
    shelf: z
      .object({ total: z.number().int(), more: z.number().int(), moreNames: z.array(text).optional() })
      .optional(),
    pipeline: z
      .array(
        z.object({
          label: text,
          explain: text,
          reviewed: z.boolean(),
          /** 走到這一步時要看哪裡；省略時用預設。 */
          focus: z
            .array(z.enum(['chat', 'shelf', 'paper', 'tries']))
            .min(1)
            .optional(),
        }),
      )
      .length(5),
    levels: z.array(levelSchema).length(3),
    card: z.object({
      gained: text,
      titleLead: text,
      titleMark: text,
      summary: text,
      mapLabel: text,
      /** 站卡上的小地圖：前一站（第 1 站沒有）、這一站、下一站。 */
      mapStops: z.object({ prev: text.optional(), now: text, next: text }),
      mapAlt: text,
      cantDoLabel: text,
      cantDoAsk: text,
      cantDoText: text,
      next: text,
      replay: text,
      heading: text,
      footnote: text,
      qa: z
        .array(
          z.object({
            q: text,
            /** 換行分段；list 為 true 時一行一條（延伸閱讀）。 */
            a: text,
            list: z.boolean().optional(),
            recall: z.boolean(),
            /** 地圖側欄「進站前，先想一題」用的問題；recall 為 true 時要有。 */
            ask: text.optional(),
            links: z.array(z.object({ label: text, url: z.string().url() })).optional(),
          }),
        )
        .length(6),
    }),
  })
  .superRefine((s, ctx) => {
    // 每一關引用的文件、狀態都要存在，避免資料打錯字時靜靜壞掉。
    s.levels.forEach((level, i) => {
      const where = (msg: string) => ctx.addIssue({ code: 'custom', message: `第 ${i + 1} 關：${msg}` });
      for (const key of [level.start, level.win]) if (!level.states[key]) where(`找不到狀態 ${key}`);
      if (level.task.type === 'choose')
        level.task.options.forEach((o) => !level.states[o.state] && where(`找不到狀態 ${o.state}`));
      if (level.task.type === 'fix' && !level.states[level.task.state])
        where(`找不到狀態 ${level.task.state}`);
      if (level.task.type === 'find-line' && !s.docs[level.task.answer])
        where(`找不到文件 ${level.task.answer}`);
      for (const [name, st] of Object.entries(level.states)) {
        for (const doc of [...st.shelf, ...st.paper, ...(st.highlight ?? []), ...(st.cut ?? [])])
          if (doc !== ASK_SLOT && !s.docs[doc]) where(`狀態 ${name} 用到不存在的文件 ${doc}`);
        if (st.paper.filter((d) => d !== ASK_SLOT).length > 4) where(`狀態 ${name} 紙上超過 4 段`);
        // 讀者會走到、需要先猜的狀態，都要寫揭曉時的那一句「為什麼」
        if (name !== level.start && name !== level.win && level.task.type !== 'find-line' && !st.why)
          where(`狀態 ${name} 少了 why`);
      }
      if (level.task.type !== 'find-line' && !level.states[level.win]?.why) where(`過關的狀態少了 why`);
    });
    s.card.qa.forEach((q, i) => {
      if (q.recall && !q.ask)
        ctx.addIssue({ code: 'custom', message: `站卡第 ${i + 1} 題：recall 的題目要有 ask` });
    });
  });
export type StationContent = z.infer<typeof stationSchema>;

export const uiSchema = z.object({
  site: z.object({
    wordmark: text,
    name: text,
    description: text,
    skip: text,
    home: text,
    language: text,
    translationNote: z.string(),
    /** 瀏覽器分頁標題：首頁一句，其他頁用「{page}｜{site}」。 */
    homeTitle: text,
    pageTitle: text,
  }),
  nav: z.object({ map: text, how: text, book: text, continue: text }),
  /** who：這個網站寫給誰。 */
  hero: z.object({ line1: text, line2: text, lede: text, who: text, cta: text, ctaAgain: text }),
  progress: z.object({
    label: text,
    unit: text,
    next: text,
    allDone: text,
    /** 開放的站都走完時，進度卡裡前往完成頁的連結。 */
    toComplete: text,
    glossary: text,
    glossaryEmpty: text,
    reset: text,
    resetDone: text,
    undo: text,
  }),
  map: z.object({
    heading: text,
    lead: text,
    start: text,
    end: text,
    startBubble: text,
    endBubble: text,
    stationNum: text,
    status: z.object({ done: text, now: text, open: text, soon: text }),
    doLabel: text,
    enter: text,
    again: text,
    soonNote: text,
    recallLabel: text,
    recallFrom: text,
    recallShow: text,
    /** 預覽卡裡章名前面的標籤，讓讀者分得出站名和章名。 */
    chapterLabel: text,
  }),
  how: z.object({
    heading: text,
    lead: text,
    steps: z.array(z.object({ title: text, text })).length(3),
  }),
  book: z.object({
    heading: text,
    text,
    earlyBird: text,
    buy: text,
    newsletter: text,
    checklist: text,
    checklistNote: text,
    /** 早鳥表單下面那一句：填了表單會得到什麼。 */
    earlyBirdNote: text,
  }),
  footer: z.object({
    legal: text,
    source: text,
    tagline: text,
    mailLabel: text,
    book: text,
    buy: text,
    earlyBird: text,
    checklist: text,
    follow: text,
    articles: text,
    newsletter: text,
    vocus: text,
    dcard: text,
    medium: text,
    blog: text,
    /** 說明讀者來信、Medium、部落格都是作者本人的帳號。 */
    author: text,
  }),
  station: z.object({
    back: text,
    label: text,
    levels: text,
    level: text,
    levelLocked: text,
    pieces: text,
    mission: text,
    gotPiece: text,
    learned: text,
    /** 摺起來的細節的標題：揭曉的實測細節、碎片的補充、關卡的前情。 */
    moreWhy: text,
    moreLesson: text,
    moreBrief: text,
    unlock: text,
    next: text,
    toCard: text,
    tabLevel: text,
    tabPeek: text,
    noscript: text,
    pageTitle: text,
  }),
  predict: z.object({ question: text, skip: text, you: text, her: text, match: text, miss: text }),
  peek: z.object({
    title: text,
    sub: text,
    replay: text,
    prev: text,
    next: text,
    stepOf: text,
    more: text,
    /** 合併後的次數，例如「10 次」。 */
    count: text,
    cut: text,
    askTag: text,
    waiting: text,
    /** 泡泡外的實測結果說明前面的標籤。 */
    resultLabel: text,
    /** 紙上比上一次多出來的那一行旁邊的標記。 */
    fresh: text,
    /** 可以點的那一行旁邊的提示。 */
    pick: text,
  }),
  complete: z.object({
    pageTitle: text,
    crumb: text,
    gained: text,
    heading: text,
    lead: text,
    cardsHeading: text,
    openCard: text,
    soon: text,
    shareHeading: text,
    shareText: text,
    copy: text,
    copied: text,
    bookHeading: text,
    bookText: text,
  }),
  card: z.object({
    /** 下一站還沒開放時，站卡的主要按鈕改成前往完成頁。 */
    toComplete: text,
    crumbCard: text,
    stationOf: text,
    pageTitle: text,
    bookLine: text,
    earlyBird: text,
    subscribe: text,
    /** 延伸閱讀裡，可以直接打開的連結前面的小標。 */
    linksLabel: text,
  }),
  guide: z.object({
    region: text,
    labels: z.object({ scene: text, walk: text, act: text, predict: text, reveal: text, done: text }),
    scene: text,
    open: text,
    next: text,
    back: text,
    toAct: text,
    actChoose: text,
    actFix: text,
    rewatch: text,
    /** 從第 3 步看起時，先說為什麼跳過前兩步。 */
    skipNote: text,
    /** 換了一張紙：{names} 是多出來或拿掉的那幾行。 */
    paperAdded: text,
    paperRemoved: text,
    paperSame: text,
    toPredict: text,
    continue: text,
    retry: text,
    done: text,
    doneLast: text,
  }),
});
export type Ui = z.infer<typeof uiSchema>;

/**
 * 練習頁：拿第 4 站那位要退鞋子的顧客，照第 8 章的需求卡和五個問題，
 * 決定每一部分交給模型、程式還是真人。答案照書中表 8-6、8-7，不是實測結果。
 */
const practiceItem = z.object({
  id: z.string().regex(/^[a-z-]+$/),
  part: text,
  options: z.array(z.object({ id: z.string().regex(/^[a-z]$/), label: text })).length(3),
  answer: z.string().regex(/^[a-z]$/),
  /** 書中的分法（表 8-7「交給誰」與「怎麼做」） */
  book: text,
  why: text,
  /** 用到第 8 章五條原則的哪幾條（1～5），揭曉時列出原則全文 */
  principles: z.array(z.number().int().min(1).max(5)).min(1),
  /** 五個問題的答案（表 8-6），流程確定時機看整項需求，不逐項列 */
  tags: z.array(z.object({ label: text, value: text })).min(1),
  /** 這個決定在前七站的出處 */
  station: z.number().int().min(1).max(9),
  evidence: text,
});
export const practiceSchema = z
  .object({
    pageTitle: text,
    crumb: text,
    eyebrow: text,
    title: text,
    lead: text,
    cardTitle: text,
    cardNote: text,
    card: z.array(z.object({ label: text, value: z.array(text).min(1) })).min(1),
    questionsTitle: text,
    questionsNote: text,
    questions: z.array(z.object({ name: text, cut: text, kinds: text })).length(5),
    itemsTitle: text,
    ask: text,
    progress: text,
    match: text,
    miss: text,
    bookLabel: text,
    principleLabel: text,
    toStation: text,
    items: z.array(practiceItem).min(1),
    endTitle: text,
    endText: text,
    principlesTitle: text,
    principles: z.array(text).length(5),
    backToMap: text,
    sourcesTitle: text,
    sources: z.array(z.object({ label: text, url: z.string().url() })).min(1),
    /** 完成頁與首頁指到這一頁時用的一句話 */
    teaser: text,
    open: text,
  })
  .superRefine((p, ctx) => {
    for (const item of p.items)
      if (!item.options.some((o) => o.id === item.answer))
        ctx.addIssue({ code: 'custom', message: `${item.id} 的答案不在選項裡` });
  });
export type PracticeContent = z.infer<typeof practiceSchema>;

/**
 * 智能客服的內容檔：assistant.json（入口與視窗）、assistant-trace.json（過程）、assistant-kb.json（知識內容）。
 * 這裡只要求每個字串都不是空的。欄位有沒有少，由 TypeScript 擋（各線的型別照繁中原稿），
 * 三種語言的鍵是否一致由 tests/unit/review.test.ts 檢查。
 */
type TextTree = string | number | boolean | TextTree[] | { [key: string]: TextTree };
const textTree: z.ZodType<TextTree> = z.lazy(() =>
  z.union([text, z.number(), z.boolean(), z.array(textTree), z.record(z.string(), textTree)]),
);
export const assistantTextSchema = z.record(z.string(), textTree);
export type AssistantText = z.infer<typeof assistantTextSchema>;

/** 常見問答：reviewed 是人工審過、會進知識庫的；draft 是 npm run faq:pull 拉回來的候選，網站不讀。 */
export const faqSchema = z
  .object({
    reviewed: z.array(z.object({ question: text, answer: text }).strict()),
    draft: z.array(z.unknown()),
  })
  .strict();
export type FaqContent = z.infer<typeof faqSchema>;
