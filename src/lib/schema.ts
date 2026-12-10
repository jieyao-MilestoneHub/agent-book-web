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

const answer = z.union([z.object({ quote: text }).strict(), z.object({ summary: text }).strict()]);

export const levelStateSchema = z.object({
  /** 左上角清單（文件櫃、工具箱、步驟紀錄…）裡列出的項目；沒有清單的站留空。 */
  shelf: z.array(text).default([]),
  /** 這一次放上紙（送進模型的 context）的項目，排在系統提示和顧客問題之間。 */
  paper: z.array(text).max(4),
  highlight: z.array(text).optional(),
  cut: z.array(text).optional(),
  answer,
  /** 同一題問好幾次的結果，書裡多半問 3 次，第 1 章問 10 次。 */
  tries: z.array(outcomeKind).min(1).max(10),
  note: text.optional(),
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
  ask: text,
  prompt: text,
  lesson: text,
  unlock: z.object({ term: text, text }).optional(),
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
    docs: z.record(z.string(), z.object({ name: text, text: z.string() })),
    /** 透視窗裡各區塊的標題，每一站看的東西不同。{total}、{more}、{n} 會換成數字。 */
    peek: z.object({
      shelfTitle: text.optional(),
      shelfSub: text.optional(),
      paperTitle: text,
      paperSub: text,
      itemTag: text,
      triesTitle: text,
    }),
    /** 清單裡總共有幾項、畫面上沒列出的還有幾項；沒有清單的站省略。 */
    shelf: z.object({ total: z.number().int(), more: z.number().int() }).optional(),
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
    /**
     * 開場先猜一題（選填）：第 1 關讀完情境、打開透視窗之前，讓讀者先下一個判斷。
     * answer 要是 options 其中一個；reveal 是揭曉時那一句，數字要跟書一致。
     */
    warmup: z
      .object({ ask: text, options: z.array(text).min(2).max(4), answer: text, reveal: text })
      .refine((w) => w.options.includes(w.answer), { message: 'warmup.answer 要是 options 其中一個' })
      .optional(),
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
      qa: z.array(z.object({ q: text, a: text, recall: z.boolean() })).length(6),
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
      for (const [name, st] of Object.entries(level.states))
        for (const doc of [...st.shelf, ...st.paper, ...(st.highlight ?? []), ...(st.cut ?? [])])
          if (!s.docs[doc]) where(`狀態 ${name} 用到不存在的文件 ${doc}`);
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
  hero: z.object({ line1: text, line2: text, lede: text, cta: text, ctaAgain: text }),
  progress: z.object({
    label: text,
    unit: text,
    next: text,
    allDone: text,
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
  }),
  footer: z.object({
    legal: text,
    source: text,
    feedback: text,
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
  }),
  card: z.object({
    crumbCard: text,
    stationOf: text,
    pageTitle: text,
    bookLine: text,
    earlyBird: text,
    subscribe: text,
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
    newPaper: text,
    toPredict: text,
    continue: text,
    retry: text,
    done: text,
    doneLast: text,
  }),
});
export type Ui = z.infer<typeof uiSchema>;
