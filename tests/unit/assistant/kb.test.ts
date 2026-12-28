/**
 * 知識內容：三個語系的結構一致；實測的原話在同語系的站內容裡一字不差；常見問題的草稿沒有被提交。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fragmentsOf, siteFragmentsOf, type Kb } from '../../../src/lib/assistant/kb';
import type { AssistantLocale } from '../../../src/lib/assistant/types';
import { KB, knowledge } from './helpers';

const LOCALES: AssistantLocale[] = ['zh-hant', 'zh-hans', 'en'];
const station = (locale: AssistantLocale, num: number): string =>
  JSON.stringify(
    JSON.parse(readFileSync(resolve('src/content', locale, `station-0${num}.json`), 'utf8')) as unknown,
  );
/** 只看結構：鍵的名稱和陣列長度，不看文字。 */
const outline = (kb: Kb) => ({
  docs: kb.docs.map((d) => d.sections.length),
  site: kb.site.map((d) => d.sections.map((s) => [s.station ?? 0, !!s.soon])),
  tool: Object.keys(kb.tool).sort(),
  rules: Object.keys(kb.rules).sort(),
  recorded: kb.recorded.map((r) => [r.station, r.level, r.state, r.needs.length]),
});

describe('assistant-kb.json', () => {
  it('三個語系的結構一樣', () => {
    expect(outline(KB['zh-hans'][0])).toEqual(outline(KB['zh-hant'][0]));
    expect(outline(KB.en[0])).toEqual(outline(KB['zh-hant'][0]));
  });

  it.each(LOCALES)('%s：16 段店內文件、九站各一段，沒有空的字串', (locale) => {
    const [kb, faq] = KB[locale];
    expect(fragmentsOf(kb)).toHaveLength(16);
    const site = siteFragmentsOf(kb, faq);
    expect(site.flatMap((f) => (f.station ? [f.station] : []))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    for (const f of [...fragmentsOf(kb), ...site]) {
      expect(f.name.trim()).not.toBe('');
      expect(f.text.trim()).not.toBe('');
    }
    for (const text of [...Object.values(kb.rules), ...Object.values(kb.tool)])
      expect(text.trim()).not.toBe('');
    // 片段名稱不重複，排名才對得回去
    const names = [...fragmentsOf(kb), ...site].map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(LOCALES)('%s：本書導覽的資料裡沒有網址（出口會拿掉所有連結）', (locale) => {
    const [kb, faq] = KB[locale];
    for (const f of siteFragmentsOf(kb, faq)) expect(f.text).not.toMatch(/https?:\/\/|www\./);
  });

  it.each(LOCALES)('%s：實測的原話和問句，在同語系那一站的內容裡一字不差', (locale) => {
    const [kb] = KB[locale];
    expect(kb.recorded.length).toBeGreaterThan(0);
    const names = fragmentsOf(kb).map((f) => f.name);
    for (const recorded of kb.recorded) {
      // 站內容存成 JSON 字串時引號會多一層反斜線，所以比對的是序列化後的樣子
      const body = station(locale, recorded.station);
      expect(body).toContain(JSON.stringify(recorded.quote).slice(1, -1));
      expect(body).toContain(JSON.stringify(recorded.ask).slice(1, -1));
      for (const need of recorded.needs) expect(names).toContain(need);
    }
  });
});

describe('faq.json', () => {
  it.each(LOCALES)('%s：提交的檔案沒有草稿；已審的每一筆都有問題和回答', (locale) => {
    const [, faq] = KB[locale];
    expect((faq as { draft?: unknown[] }).draft ?? []).toEqual([]);
    for (const item of faq.reviewed) {
      expect(item.question.trim()).not.toBe('');
      expect(item.answer.trim()).not.toBe('');
    }
  });

  it('已審的常見問題會進本書導覽的知識庫，草稿不會', () => {
    const [kb] = KB['zh-hant'];
    const faq = {
      reviewed: [{ question: '這個網站要錢嗎？', answer: '不用，九站都可以直接玩。' }],
      draft: [{ question: '草稿', count: 3 }],
    };
    const site = siteFragmentsOf(kb, faq as never);
    expect(site.at(-1)).toMatchObject({
      name: `${kb.faqDoc}${kb.sep}這個網站要錢嗎？`,
      text: '不用，九站都可以直接玩。',
    });
    expect(site.some((f) => f.name.includes('草稿'))).toBe(false);
  });
});

describe('找資料', () => {
  it('繁體中文的店內文件用書的問句找，第一名跟書一樣', () => {
    expect(
      knowledge()
        .shop.top('運費多少？')
        .map((p) => p.name),
    ).toEqual(['運費說明・運費']);
    expect(knowledge().shop.top(`我要退 QY2611110146 的鞋子。`)).toEqual([]);
  });
});
