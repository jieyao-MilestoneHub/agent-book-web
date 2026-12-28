/**
 * 透視窗的字串：三個語系的鍵一致、每一種事件都有說法，文字照 docs/copy-style.md。
 * 文字規則跟 tests/unit/review.test.ts 用同一組；整合時這份 JSON 會納入那支測試。
 */
import { describe, expect, it } from 'vitest';
import en from '../../../src/content/en/assistant-trace.json';
import hans from '../../../src/content/zh-hans/assistant-trace.json';
import zh from '../../../src/content/zh-hant/assistant-trace.json';
import type { FallbackReason, SectionKey, StepKind, StepStatus } from '../../../src/lib/assistant/types';
import { loadStrings } from '../../../src/scripts/assistant-trace/load';
import { fill, fillParts, langFor, plain, lookup } from '../../../src/scripts/assistant-trace/strings';

function strings(value: unknown, path = ''): { path: string; text: string }[] {
  if (typeof value === 'string') return [{ path, text: value }];
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k));
  return [];
}
const offending = (source: unknown, pattern: RegExp): string[] =>
  strings(source)
    .filter(({ text }) => pattern.test(text))
    .map(({ path, text }) => `${path}：${text.slice(0, 60)}`);
const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

const KINDS: StepKind[] = [
  'budget',
  'entry',
  'retrieve',
  'think',
  'tool',
  'confirm',
  'exit-links',
  'exit-promise',
  'stop',
  'handoff',
  'compact',
  'log',
];
const SECTIONS: SectionKey[] = [
  'system',
  'passages',
  'history',
  'tools',
  'input',
  'output',
  'args',
  'result',
  'rule',
  'ranking',
  'tokens',
  'summary',
];
/** 寫成每個原因都要列到的表：契約多一個退回原因而這裡沒跟上，編譯器會報錯。 */
const REASON_TABLE: Record<FallbackReason, true> = {
  budget: true,
  unconfigured: true,
  unreachable: true,
  'rate-limited': true,
  unsigned: true,
  error: true,
};
const REASONS = Object.keys(REASON_TABLE) as FallbackReason[];
const STATUSES: Exclude<StepStatus, 'ok'>[] = ['blocked', 'failed', 'waiting', 'declined'];
/** 書的十個工具，加上本書導覽的兩個。 */
const TOOLS = [
  'get_order',
  'get_shipping',
  'search_docs',
  'check_return_eligibility',
  'create_return',
  'cancel_return',
  'create_exchange',
  'upload_photo',
  'send_confirmation',
  'ask_refund_agent',
  'search_site',
  'open_station',
];

describe('三個語系同一套字串', () => {
  it('鍵和每一句的 {變數} 都一致', () => {
    const shape = (source: unknown) => strings(source).map(({ path, text }) => [path, placeholders(text)]);
    expect(shape(hans)).toEqual(shape(zh));
    expect(shape(en)).toEqual(shape(zh));
  });

  it('沒有空字串和佔位字', () => {
    for (const source of [zh, hans, en]) {
      expect(offending(source, /^\s*$/)).toEqual([]);
      expect(offending(source, /［|待作者|TODO|TBD/)).toEqual([]);
    }
  });

  it('每一種步驟、段落、狀態、退回原因、工具都有說法', () => {
    for (const S of [zh, hans, en]) {
      for (const kind of KINDS) {
        expect(S.title[kind], kind).toBeTruthy();
        expect(S.now[kind], kind).toContain('{who}');
      }
      for (const key of SECTIONS) expect(S.section[key], key).toBeTruthy();
      for (const status of STATUSES) expect(S.status[status], status).toBeTruthy();
      for (const reason of REASONS) expect(S.ledger.fallback[reason], reason).toBeTruthy();
      expect(Object.keys(S.tool).sort()).toEqual([...TOOLS].sort());
    }
  });

  it('依語系載入', async () => {
    expect(await loadStrings('zh-hant')).toEqual(zh);
    expect(await loadStrings('zh-hans')).toEqual(hans);
    expect(await loadStrings('en')).toEqual(en);
  });
});

describe('文字：照文風檔', () => {
  it('繁中：不出現「爲」、破折號和半形逗號句號', () => {
    expect(offending(zh, /爲|——|[\u4e00-\u9fff][,.](?=[\u4e00-\u9fff\s]|$)/)).toEqual([]);
  });
  it('繁中：用網站的詞', () => {
    expect(offending(zh, /題庫|疊在一起|改口|別人先寫好|被呼叫|一模一樣/)).toEqual([]);
    expect(offending(zh, /機器人|上下文|prompt|調用|函式|面板|數據|用戶|默認|質量/i)).toEqual([]);
  });
  it('繁中：每一句進行中的說法都交代是誰做的', () => {
    for (const text of Object.values(zh.now)) expect(text).toMatch(/^\{who\}正在/);
    for (const text of Object.values(zh.ledger.fallback)) expect(text).toContain('固定規則決定');
  });
  it('簡中：換成大陸用語', () => {
    expect(
      offending(
        hans,
        /呼叫|资讯|帐|追踪|讯息|范例|介面|登入|支援|程式|连结|预设|设定|鉴赏期|信箱|档案|使用者|唯读|纪录|喔|电子报|检核表|转真人|回合|出货|工作天|一则|拿掉|语意|回传/,
      ),
    ).toEqual([]);
    // 繁體字不該留在簡中裡
    expect(offending(hans, /[這個們為國過還沒說問題態層]/)).toEqual([]);
  });
  it('英文：沒有中文、破折號、直引號和 AI 常見用字', () => {
    expect(offending(en, /[㐀-鿿]|[，。、：；「」（）／]/)).toEqual([]);
    expect(
      offending(
        en,
        /—|["']|\b([Dd]elve|[Cc]rucial|seamless|leverage|robust|utili[sz]e|furthermore|moreover|notably|pivotal|showcase|empower|streamline|holistic)\b|inspector/,
      ),
    ).toEqual([]);
  });
});

describe('填字', () => {
  it('fill 把 {name} 換成值', () => {
    expect(fill('{a}／{b}', { a: 'US$0.37', b: '1.00' })).toBe('US$0.37／1.00');
    expect(fill('{n} 次', { n: 3 })).toBe('3 次');
  });
  it('fillParts 把原文留成獨立的一段', () => {
    const parts = fillParts('前 {n} 段：{names}。', {
      n: 2,
      names: [{ raw: 'A' }, '、', { raw: 'B', lang: 'en' }],
    });
    expect(parts).toEqual(['前 2 段：', { raw: 'A' }, '、', { raw: 'B', lang: 'en' }, '。']);
    expect(plain(parts)).toBe('前 2 段：A、B。');
  });
});

describe('原文的語言', () => {
  it('事件有帶就用它的；英文頁上沒標的中文標成繁體中文；其餘不標', () => {
    expect(langFor('en', '運費說明・運費')).toBe('zh-Hant');
    expect(langFor('en', '運費說明', 'ja')).toBe('ja');
    // 只有全形標點的原文（工具清單用頓號隔開）也算中文
    expect(langFor('en', 'get_order、get_shipping')).toBe('zh-Hant');
    expect(langFor('en', '{"order":"QY2611110146"}')).toBeUndefined();
    expect(langFor('zh-hant', '運費說明・運費')).toBeUndefined();
    expect(langFor('zh-hans', '運費說明・運費')).toBeUndefined();
    expect(langFor('zh-hant', 'shipping', 'en')).toBe('en');
  });
});

describe('lookup：用事件帶來的字串查字串表', () => {
  const table = { get_order: '查訂單' };
  it('表裡有的鍵回傳那一句', () => {
    expect(lookup(table, 'get_order')).toBe('查訂單');
  });
  it('邊界：表裡沒有的鍵、空字串回 undefined', () => {
    expect(lookup(table, 'get_orders')).toBeUndefined();
    expect(lookup(table, '')).toBeUndefined();
  });
  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf'])(
    '故意亂來：%s 是每個物件都繼承到的名字，不是表裡的鍵，回 undefined',
    (key) => {
      expect(lookup(table, key)).toBeUndefined();
    },
  );
});
