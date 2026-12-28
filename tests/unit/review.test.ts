/**
 * 審查基準裡可以自動檢查的部分（docs/review-criteria.md 的 A2）。
 * 每次審查抓到「可以寫成規則」的問題，就加一條在這裡，修過的問題不會再回來。
 * 只跑這一檔：npx vitest run tests/unit/review.test.ts
 */
import { describe, expect, it } from 'vitest';
import { content, LOCALES, pad, type Locale } from '../../src/lib/i18n';
import type { StationContent } from '../../src/lib/schema';

/** 把一個物件裡所有字串連同路徑攤平，方便逐句檢查。 */
function strings(value: unknown, path = ''): { path: string; text: string }[] {
  if (typeof value === 'string') return [{ path, text: value }];
  if (Array.isArray(value)) return value.flatMap((v, i) => strings(v, `${path}[${i}]`));
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k));
  return [];
}

/** 一個語系的全部文字：關卡、站卡、站名列表、介面字串。 */
function allText(locale: Locale): { path: string; text: string }[] {
  const c = content(locale);
  return [
    ...Object.entries(c.station).flatMap(([n, s]) => strings(s, `station-${pad(Number(n))}`)),
    ...strings(c.stations, 'stations'),
    ...strings(c.ui, 'ui'),
    ...strings(c.practice, 'practice'),
    ...strings(c.assistant.ui, 'assistant'),
    ...strings(c.assistant.trace, 'assistant-trace'),
    ...strings(c.assistant.kb, 'assistant-kb'),
    ...strings(c.assistant.faq.reviewed, 'faq'),
  ];
}

/** 小晴和顧客的原話：照實測紀錄，不套用網站的文字規則。 */
const isQuote = (path: string) => /\.answer\.quote$/.test(path);

const offending = (locale: Locale, pattern: RegExp, skipQuotes = true) =>
  allText(locale)
    .filter(({ path, text }) => !(skipQuotes && isQuote(path)) && pattern.test(text))
    .map(({ path, text }) => `${path}：${text.slice(0, 60)}`);

const stationsOf = (locale: Locale): [number, StationContent][] =>
  Object.entries(content(locale).station).map(([n, s]) => [Number(n), s]);

describe('真實性：沒有佔位字', () => {
  for (const locale of LOCALES) {
    it(`${locale}：沒有方括號註記和「待作者補充」`, () => {
      // 原話也要檢查：佔位字可能被誤放進 quote
      expect(
        offending(locale, /［|待作者|待作者補充|待作者补充|\[For the author|\[Not printed|TODO|TBD/, false),
      ).toEqual([]);
    });
  }
});

describe('回饋：每個結果都說得出為什麼', () => {
  for (const locale of LOCALES) {
    for (const [n, s] of stationsOf(locale)) {
      it(`${locale} 第 ${pad(n)} 站：選擇和修改後的每個結果都有說明`, () => {
        const missing: string[] = [];
        s.levels.forEach((level, i) => {
          if (level.task.type === 'find-line') return;
          const reachable =
            level.task.type === 'choose' ? level.task.options.map((o) => o.state) : [level.task.state];
          for (const name of reachable)
            if (!level.states[name]?.why?.trim()) missing.push(`第 ${i + 1} 關 ${name}`);
        });
        expect(missing).toEqual([]);
      });
    }
  }
});

describe('一致：同一關的實測次數不變', () => {
  for (const [n, s] of stationsOf('zh-hant')) {
    it(`第 ${pad(n)} 站：同一關每個結果都跑一樣多次`, () => {
      s.levels.forEach((level, i) => {
        const counts = new Set(Object.values(level.states).map((st) => st.tries.length));
        expect(counts.size, `第 ${i + 1} 關`).toBe(1);
      });
    });
  }
});

describe('站卡：結構固定、有數字、有出處', () => {
  const SECTIONS: Record<Locale, string[]> = {
    'zh-hant': ['它是什麼', '為什麼需要', '什麼時候不需要', '錢會花在哪', '真實案例', '延伸閱讀'],
    'zh-hans': ['它是什么', '为什么需要', '什么时候不需要', '钱会花在哪', '真实案例', '延伸阅读'],
    en: [
      'What is it',
      'Why you need it',
      'When you don’t need it',
      'Where the money goes',
      'A real case',
      'Further reading',
    ],
  };
  for (const locale of LOCALES) {
    for (const [n, s] of stationsOf(locale)) {
      it(`${locale} 第 ${pad(n)} 站`, () => {
        const qa = s.card.qa;
        expect(qa.map((q) => q.q)).toEqual(SECTIONS[locale]);
        expect(qa[3]!.a, '「錢會花在哪」要有實際數字').toMatch(/\d/);
        const links = qa[5]!.links ?? [];
        expect(links.length, '延伸閱讀要附連結').toBeGreaterThan(0);
        for (const l of links) expect(l.url).toMatch(/^https:\/\//);
        for (const q of qa.filter((x) => x.recall))
          expect(q.ask, `回顧題「${q.q}」要寫成真的問句`).toMatch(/[？?]$/);
      });
    }
  }
});

describe('用詞：網站裡說「站」', () => {
  it('繁中：不用「第 N 章的小晴」這類說法指網站上的站', () => {
    expect(
      offending('zh-hant', /第 ?\d ?章的(小晴|做法)|上一章的小晴|前[一二三四五六七八九]章的小晴/),
    ).toEqual([]);
  });
  it('英文：不用 “Chapter N’s Xiao Qing”', () => {
    expect(offending('en', /Chapter \d’s Xiao Qing|the Chapter \d approach/)).toEqual([]);
  });
});

describe('文字：照文風檔', () => {
  it('繁中：不出現「爲」、破折號和半形逗號句號', () => {
    expect(offending('zh-hant', /爲|——|[\u4e00-\u9fff][,.](?=[\u4e00-\u9fff\s]|$)/)).toEqual([]);
  });
  it('繁中：不用繞圈的說法', () => {
    expect(offending('zh-hant', /上線前讀過的文字|一模一樣/)).toEqual([]);
  });
  it('繁中：跟書稿一樣的用詞（02 術語表、文風檔規則 31、32、41）', () => {
    // 測試題不叫題庫；「疊在一起」「改口」寫出實際的情況；動作寫出是誰做的；中性的事不用「被」
    expect(offending('zh-hant', /題庫|疊在一起|改口|別人先寫好|被呼叫/)).toEqual([]);
  });
  it('簡中：換成大陸用語', () => {
    expect(
      offending(
        'zh-hans',
        /呼叫|资讯|帐|追踪|讯息|范例|介面|登入|支援|程式|连结|预设|设定|鉴赏期|信箱|档案|使用者|唯读|纪录|喔|电子报|检核表|转真人|回合|出货|工作天|一则|拿掉|语意/,
      ),
    ).toEqual([]);
  });
  it('簡中：原話也換成大陸用語', () => {
    // 原話是翻譯，跟英文一樣照讀者的用語轉；詞彙表在 scripts/gen-zh-hans.mjs
    expect(offending('zh-hans', /鉴赏期|信箱|档案|使用者|喔|出货|回传/, false)).toEqual([]);
  });
  it('英文：不用破折號和 AI 常見用字，日期寫成 19 November', () => {
    expect(
      offending(
        'en',
        /—|\b([Dd]elve|[Cc]rucial|seamless|leverage|robust|utili[sz]e|furthermore|moreover|notably|pivotal|showcase|empower|streamline|holistic)\b|\b(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}\b/,
        false,
      ),
    ).toEqual([]);
  });
  it('英文：介面和商品的叫法一致', () => {
    // 透視窗一律叫 look-inside panel；外套一律叫 short quilted jacket；寫程式的人叫 developer
    expect(offending('en', /inspector|padded jacket|mist grey|person writing the code/i, false)).toEqual([]);
  });
});

describe('需求卡練習：三種語言同一套題目', () => {
  const shape = (locale: Locale) =>
    content(locale).practice.items.map((i) => ({
      id: i.id,
      answer: i.answer,
      station: i.station,
      options: i.options.map((o) => o.id),
    }));
  for (const locale of LOCALES)
    it(locale, () => {
      expect(shape(locale)).toEqual(shape('zh-hant'));
      // 每一題指回的站要已經開放，讀者點得過去
      for (const item of content(locale).practice.items)
        expect(content(locale).station[item.station], item.id).toBeDefined();
    });
});

describe('資訊量：一個畫面只放一個重點', () => {
  // 繁中的上限（字數）。英文同一句通常是中文的三倍多字元，上限乘 3.6。
  // 超過的部分不要刪：拆成重點和摺起來的細節（whyMore、lessonMore、briefMore），
  // 站卡的長答案用換行分段。見 docs/review-criteria.md 的「資訊量」。
  const LIMIT = { why: 70, note: 70, brief: 100, lesson: 80, paragraph: 180 };
  const scale = (locale: Locale) => (locale === 'en' ? 3.6 : 1);
  const len = (t: string) => [...t].length;

  for (const locale of ['zh-hant', 'en'] as const) {
    for (const [n, s] of stationsOf(locale)) {
      it(`${locale} 第 ${pad(n)} 站：揭曉、碎片、關卡說明和站卡段落都在上限內`, () => {
        const k = scale(locale);
        const over: string[] = [];
        const check = (where: string, text: string | undefined, limit: number) => {
          if (text && len(text) > Math.ceil(limit * k))
            over.push(`${where}（${len(text)}）：${text.slice(0, 30)}`);
        };
        s.levels.forEach((level, i) => {
          check(`第 ${i + 1} 關 brief`, level.brief, LIMIT.brief);
          check(`第 ${i + 1} 關 lesson`, level.lesson, LIMIT.lesson);
          for (const [name, st] of Object.entries(level.states)) {
            check(`第 ${i + 1} 關 ${name} why`, st.why, LIMIT.why);
            check(`第 ${i + 1} 關 ${name} note`, st.note, LIMIT.note);
          }
        });
        s.card.qa.forEach((q) => {
          if (!q.list) q.a.split('\n').forEach((p) => check(`站卡「${q.q}」`, p, LIMIT.paragraph));
        });
        expect(over).toEqual([]);
      });
    }
  }

  for (const [n, zh] of stationsOf('zh-hant')) {
    it(`第 ${pad(n)} 站：摺起來的細節和分段，三種語言一致`, () => {
      const shape = (s: StationContent) => ({
        levels: s.levels.map((l) => ({
          briefMore: !!l.briefMore,
          lessonMore: !!l.lessonMore,
          whyMore: Object.fromEntries(Object.entries(l.states).map(([k, v]) => [k, !!v.whyMore])),
        })),
        card: s.card.qa.map((q) => ({ list: !!q.list, parts: q.a.split('\n').length })),
      });
      for (const locale of ['en', 'zh-hans'] as const)
        expect(shape(content(locale).station[n]!), locale).toEqual(shape(zh));
    });
  }

  it('揭曉時，批註和引導列不說同一件事', () => {
    // 批註指著紙上那一行，引導列的 why 解釋為什麼；兩個同時出現，不能重複同一句
    const dup: string[] = [];
    for (const [n, s] of stationsOf('zh-hant'))
      s.levels.forEach((level, i) => {
        for (const [name, st] of Object.entries(level.states)) {
          const note = st.note?.replace(/^↑\s*/, '').replace(/。$/, '');
          if (note && st.why?.includes(note)) dup.push(`第 ${n} 站第 ${i + 1} 關 ${name}`);
        }
      });
    expect(dup).toEqual([]);
  });
});

describe('智能客服：三種語言的內容檔長得一樣', () => {
  /** 只留形狀：物件的鍵、陣列的長度，字串本身不比。 */
  const shape = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(shape)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, v]) => [k, shape(v)]),
          )
        : typeof value;

  for (const file of ['ui', 'trace', 'kb'] as const) {
    for (const locale of ['zh-hans', 'en'] as const) {
      it(`${locale} 的 ${file}：鍵和段數跟繁中原稿相同`, () => {
        expect(shape(content(locale).assistant[file])).toEqual(shape(content('zh-hant').assistant[file]));
      });
    }
  }
});
