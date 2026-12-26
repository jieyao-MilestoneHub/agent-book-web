import { describe, expect, it } from 'vitest';
import en from '../../../src/content/en/assistant-trace.json';
import hans from '../../../src/content/zh-hans/assistant-trace.json';
import zh from '../../../src/content/zh-hant/assistant-trace.json';
import { FIXTURES, type FixtureName } from '../../../src/lib/assistant/fixtures';
import type { StepStatus, TraceStep } from '../../../src/lib/assistant/types';
import {
  costFormula,
  costText,
  dataFacts,
  describeStep,
  mismatchText,
  nodeOf,
  nowPhrase,
  sourceHref,
  statusMark,
  stepFacts,
  toolLabel,
} from '../../../src/scripts/assistant-trace/describe';
import { turnOf } from '../../../src/scripts/assistant-trace/model';
import { plain, type Strings } from '../../../src/scripts/assistant-trace/strings';

const steps = (name: FixtureName): TraceStep[] => turnOf(FIXTURES[name].flat()).steps;
const step = (name: FixtureName, id: string): TraceStep => {
  const found = steps(name).find((s) => s.id === id);
  if (!found) throw new Error(`${name} 沒有步驟 ${id}`);
  return found;
};
const line = (S: Strings, s: TraceStep): string => {
  const text = describeStep(S, s);
  return `${text.title}｜${plain(text.outcome)}`;
};
const base = { turn: 1, actor: 'program' as const, status: 'ok' as const, ms: 1, sections: [] };
/** 範例串流裡沒有出現的步驟和結果。 */
const EXTRA: TraceStep[] = [
  { ...base, id: 'x-1', kind: 'stop', data: { tool: 'get_order', fails: 3 } },
  {
    ...base,
    id: 'x-2',
    kind: 'handoff',
    data: { reason: '顧客要求真人', replyBy: '11 月 18 日', summary: { 顧客要什麼: '退外套' } },
  },
  {
    ...base,
    id: 'x-3',
    kind: 'compact',
    actor: 'model',
    data: { turnsBefore: 9, turnsKept: 4, tokensBefore: 6200, tokensAfter: 1800 },
  },
  { ...base, id: 'x-4', kind: 'exit-links', data: { removed: ['https://example.com/a'] } },
  {
    ...base,
    id: 'x-5',
    kind: 'exit-promise',
    actor: 'model',
    data: { verdict: 'handoff', reason: '答應了退款' },
  },
  { ...base, id: 'x-6', kind: 'confirm', status: 'declined', data: { calls: [], approved: false } },
  {
    ...base,
    id: 'x-7',
    kind: 'retrieve',
    data: { query: 'q', tokens: [], kb: 'site', top: [], ranking: [] },
  },
];
const EVERY: TraceStep[] = [...(Object.keys(FIXTURES) as FixtureName[]).flatMap(steps), ...EXTRA];

describe('時間線上的白話', () => {
  it('問運費：每一列的標題和結果', () => {
    expect(steps('shipping').map((s) => line(zh, s))).toEqual([
      '額度檢查｜今天全站已用 US$0.37／1.00，這一輪預留 US$0.02',
      '入口檢查與分流｜放行。這句在問店裡的事，交給小晴',
      '找資料｜放進 context 的前 2 段：運費說明・運費、退貨 FAQ・退貨',
      '寫回答｜不用再呼叫工具，直接寫回答',
      '出口：拿掉外部連結｜沒有要拿掉的連結',
      '出口：承諾檢查｜放行',
      '記錄｜記下這個問題，用來整理常見問答',
    ]);
  });

  it('建立退貨單：工具名稱寫成讀得懂的說法，會改資料的先等確認', () => {
    expect(line(zh, step('return-shoes', '1-4'))).toBe('想下一步｜要呼叫工具：「查退換貨資格」');
    expect(line(zh, step('return-shoes', '1-5'))).toBe('執行工具｜查退換貨資格');
    expect(line(zh, step('return-shoes', '1-7'))).toBe('請你確認｜你按了確認：「建立退貨單」');
    expect(line(zh, step('return-shoes', '1-8'))).toBe('執行工具｜建立退貨單（這個工具會改資料）');
    const [first = []] = FIXTURES['return-shoes'];
    const waiting = turnOf(first).steps.find((s) => s.id === '1-7')!;
    expect(line(zh, waiting)).toBe('請你確認｜「建立退貨單」會改資料，程式先停下來等你按確認');
    expect(statusMark(zh, waiting)).toBe('等你確認');
  });

  it('被擋下：寫明擋下，這一輪到此為止', () => {
    const entry = step('blocked', '1-2');
    expect(line(zh, entry)).toBe('入口檢查與分流｜擋下這句話，不往下走');
    expect(statusMark(zh, entry)).toBe('擋下');
    expect(line(zh, step('blocked', '1-3'))).toBe('記錄｜沒有記錄這句話');
  });

  it('額度用完：固定規則決定的步驟寫明沒有呼叫模型，花費是 US$0', () => {
    const budget = step('over-budget', '1-1');
    expect(plain(describeStep(zh, budget).outcome)).toContain('這一輪不呼叫模型');
    for (const id of ['1-2', '1-4']) {
      const s = step('over-budget', id);
      expect(describeStep(zh, s).rules, id).toBe(true);
      expect(costText(s), id).toBe('US$0');
      expect(stepFacts(zh, s), id).toContainEqual({
        label: '模型版本',
        value: '固定規則，沒有呼叫模型',
        wide: true,
      });
      expect(stepFacts(zh, s), id).toContainEqual({
        label: '花費',
        value: '由固定規則決定，沒有呼叫模型，花費 US$0',
        wide: true,
      });
    }
    // 一般的程式步驟不是固定規則，那一列不寫花費
    expect(costText(step('over-budget', '1-3'))).toBe('');
    expect(describeStep(zh, step('over-budget', '1-3')).rules).toBe(false);
  });

  it('問這本書：分流到本書導覽', () => {
    expect(line(zh, step('guide', '1-2'))).toBe('入口檢查與分流｜放行。這句在問這本書，交給本書導覽');
  });

  it('範例裡沒有的步驟也都有說法', () => {
    expect(EXTRA.map((s) => line(zh, s))).toEqual([
      '停下來｜「查訂單」連續失敗 3 次，程式停下這一輪',
      '轉真人｜交給真人客服，預計回覆時間：11 月 18 日',
      '整理記憶｜把前面 9 輪壓成一段摘要，留下最近 4 輪。對話從約 6,200 token 變成約 1,800 token',
      '出口：拿掉外部連結｜拿掉了 1 個外部連結',
      '出口：承諾檢查｜回答裡有小晴不能自己答應的事，改成轉真人',
      '請你確認｜你按了先不要：',
      '找資料｜沒有找到可以放進 context 的片段',
    ]);
  });

  it('文件名稱這類原文跟網站寫的字分開', () => {
    const parts = describeStep(en, step('shipping', '1-3')).outcome;
    expect(parts).toEqual([
      'Top 2 put into the context: ',
      { raw: '運費說明・運費' },
      ', ',
      { raw: '退貨 FAQ・退貨' },
    ]);
  });
});

describe('三個語系都組得出每一種步驟', () => {
  const LOCALES: [string, Strings][] = [
    ['zh-hant', zh],
    ['zh-hans', hans],
    ['en', en],
  ];
  const own = (parts: ReturnType<typeof describeStep>['outcome']): string =>
    parts.filter((p): p is string => typeof p === 'string').join('');

  for (const [locale, S] of LOCALES) {
    it(`${locale}：標題、結果、事實都不是空的，也沒有沒填到的 {…}`, () => {
      for (const s of EVERY) {
        const text = describeStep(S, s);
        const facts = [...stepFacts(S, s), ...dataFacts(S, s)];
        expect(text.title, s.id).not.toBe('');
        expect(plain(text.outcome), s.id).not.toBe('');
        for (const fact of facts) expect(fact.label, s.id).not.toBe('');
        const joined = [text.title, plain(text.outcome), ...facts.map((f) => `${f.label}${f.value}`)].join(
          ' ',
        );
        expect(joined, s.id).not.toMatch(/\{\w+\}|undefined/);
      }
    });
  }

  it('英文：網站自己寫的部分沒有中文', () => {
    for (const s of EVERY) {
      const text = describeStep(en, s);
      const facts = [...stepFacts(en, s), ...dataFacts(en, s)];
      const mine = [
        text.title,
        own(text.outcome),
        statusMark(en, s),
        ...facts.map((f) => (f.as ? f.label : `${f.label}${f.value}`)),
      ]
        // 轉真人的摘要欄位名稱是資料帶來的
        .filter((t) => !(s.kind === 'handoff' && t in s.data.summary));
      expect(mine.join(' '), s.id).not.toMatch(/[㐀-鿿]/);
    }
  });

  it('五種狀態都有文字，不只靠顏色', () => {
    const statuses: StepStatus[] = ['blocked', 'failed', 'waiting', 'declined'];
    for (const [, S] of LOCALES)
      for (const status of statuses) expect(statusMark(S, { ...EXTRA[0]!, status })).not.toBe('');
    expect(statusMark(zh, EXTRA[0]!)).toBe('');
  });
});

describe('收據列進行中的那一句', () => {
  it('照 step-start 說現在是誰在做哪一步', () => {
    expect(
      nowPhrase(zh, { id: '1-5', kind: 'tool', actor: 'program', tool: 'check_return_eligibility' }),
    ).toBe('程式正在執行工具：查退換貨資格');
    expect(nowPhrase(zh, { id: '1-4', kind: 'think', actor: 'model' })).toBe('模型正在想下一步');
    expect(nowPhrase(en, { id: '1-2', kind: 'entry', actor: 'model' })).toBe(
      'The model is running the entry check and routing',
    );
    expect(nowPhrase(en, { id: '1-5', kind: 'tool', actor: 'program', tool: 'create_return' })).toBe(
      'The program is running a tool: open a return',
    );
  });
  it('沒有 step-start 時用不指明哪一步的說法', () => {
    expect(nowPhrase(zh, undefined)).toBe('小晴正在處理這一輪');
  });
  it('step-start 沒帶工具名稱時不留下懸空的冒號', () => {
    expect(nowPhrase(zh, { id: 'a', kind: 'tool', actor: 'program' })).toBe('程式正在執行工具');
    expect(nowPhrase(en, { id: 'a', kind: 'tool', actor: 'program' })).toBe('The program is running a tool');
  });
  it('不認得的工具顯示原名', () => {
    expect(toolLabel(zh, 'mystery_tool')).toEqual({ text: 'mystery_tool', known: false });
    expect(toolLabel(zh, 'get_order')).toEqual({ text: '查訂單', known: true });
  });
});

describe('第 2 層的事實', () => {
  it('模型的步驟：模型版本、延遲、推理 token、一行算式、書裡的程式', () => {
    expect(stepFacts(zh, step('shipping', '1-4'))).toEqual([
      { label: '誰做的', value: '模型' },
      { label: '狀態', value: '完成' },
      { label: '模型版本', value: 'gpt-5.5-2026-04-23', as: 'code' },
      { label: '延遲', value: '2.7 秒（2,740 毫秒）' },
      { label: '其中的推理 token', value: '32' },
      {
        label: '花費',
        value: '輸入 1,220 + 輸出 96 token，花費 US$0.0019',
        wide: true,
        note: zh.fact.formulaNote,
      },
      {
        label: '書裡的程式',
        value: 'ch_06/code/xiaoqing.py',
        tail: 'agent',
        as: 'code',
        href: 'https://github.com/jieyao-MilestoneHub/agent-book/blob/main/ch_06/code/xiaoqing.py',
        wide: true,
      },
    ]);
  });
  it('花費的算式是一行，不編單價；沒有呼叫模型的步驟直接說沒有', () => {
    expect(zh.fact.formulaNote).toContain('沒有帶單價');
    expect(zh.fact.formulaNote).not.toMatch(/\d/);
    expect(costFormula(zh, step('shipping', '1-3'))).toEqual({ text: '沒有呼叫模型，花費 US$0' });
    expect(costFormula(zh, step('over-budget', '1-2'))).toEqual({
      text: '由固定規則決定，沒有呼叫模型，花費 US$0',
    });
    expect(costFormula(en, step('shipping', '1-4')).text).toBe('1,220 tokens in + 96 out, cost US$0.0019');
  });
  it('精確的毫秒只在延遲那一格出現', () => {
    for (const fact of stepFacts(zh, step('shipping', '1-4')))
      if (fact.label !== '延遲') expect(fact.value).not.toContain('毫秒');
  });
  it('節點的形狀：程式、模型、請你確認、擋下、停下來、轉真人各不相同', () => {
    expect(nodeOf(step('shipping', '1-1'))).toBe('program');
    expect(nodeOf(step('shipping', '1-4'))).toBe('model');
    expect(nodeOf(step('blocked', '1-2'))).toBe('cross');
    expect(nodeOf(EXTRA[0]!)).toBe('cross');
    expect(nodeOf(EXTRA[1]!)).toBe('square');
    const confirm = FIXTURES['return-shoes']
      .flat()
      .flatMap((e) => (e.type === 'step' && e.step.kind === 'confirm' ? [e.step] : []));
    expect(confirm.map(nodeOf)).toEqual(confirm.map(() => 'pause'));
  });
  it('每一步的 data 欄位都列出來', () => {
    expect(dataFacts(zh, step('return-shoes', '1-8'))).toEqual([
      { label: '工具', value: 'create_return', as: 'code' },
      { label: '參數', value: '{"order_number":"QY2611110146","item":"鞋子"}', as: 'code' },
      { label: '會不會改資料', value: '會' },
    ]);
    expect(dataFacts(zh, step('shipping', '1-1')).map((f) => f.value)).toEqual([
      'US$0.37',
      'US$1.00',
      'US$0.02',
      '2026-12-26',
    ]);
    expect(dataFacts(zh, EXTRA[1]!)).toContainEqual({ label: '顧客要什麼', value: '退外套', as: 'verbatim' });
  });
});

describe('「書裡的程式」的連結：檔名是事件帶來的，只有 repo 裡的相對路徑才產生連結（R12）', () => {
  const PREFIX = 'https://github.com/jieyao-MilestoneHub/agent-book/blob/main/';
  it('範例裡每一步的檔名都合格，連結是固定的前綴加檔名', () => {
    const files = new Set(
      (Object.keys(FIXTURES) as FixtureName[]).flatMap((name) =>
        steps(name).flatMap((s) => s.source?.file ?? []),
      ),
    );
    expect(files.size).toBeGreaterThan(1);
    for (const file of files) expect(sourceHref(file)).toBe(`${PREFIX}${file}`);
  });
  it('邊界：只有一段的檔名、帶點和連字號的檔名可以', () => {
    expect(sourceHref('README.md')).toBe(`${PREFIX}README.md`);
    expect(sourceHref('ch_06/code/shop-v2.test.py')).toBe(`${PREFIX}ch_06/code/shop-v2.test.py`);
  });
  it.each([
    ['往上一層', '../secrets.py'],
    ['中間往上跳', 'ch_06/../../other-repo/x.py'],
    ['只有點', '.'],
    ['兩個斜線開頭（換到別的主機）', '//evil.example/x.py'],
    ['中間有兩個斜線', 'ch_06//shop.py'],
    ['斜線開頭', '/etc/passwd'],
    ['斜線結尾', 'ch_06/'],
    ['帶協定', 'https://evil.example/x.py'],
    ['javascript 協定', 'javascript:alert(1)'],
    ['data 協定', 'data:text/html,<script>alert(1)</script>'],
    ['反斜線', 'ch_06\\shop.py'],
    ['帶換行', 'ch_06/shop.py\nhttps://evil.example'],
    ['帶空白', 'ch_06/shop .py'],
    ['帶問號', 'ch_06/shop.py?raw=1'],
    ['帶井號', 'ch_06/shop.py#L1'],
    ['帶百分比編碼', 'ch_06/%2e%2e/x.py'],
    ['帶 HTML', '<img src=x onerror=alert(1)>'],
    ['空字串', ''],
    ['不是字串', 42],
    ['沒有給', undefined],
  ])('%s：不產生連結', (_, file) => {
    expect(sourceHref(file)).toBeUndefined();
  });
  it('檔名不合格的步驟照樣列出檔名的文字，只是沒有連結', () => {
    const bad = { ...step('shipping', '1-4'), source: { file: 'javascript:alert(1)', symbol: 'agent' } };
    const fact = stepFacts(zh, bad).find((f) => f.label === zh.fact.source);
    expect(fact).toMatchObject({ value: 'javascript:alert(1)', tail: 'agent' });
    expect(fact?.href).toBeUndefined();
    const good = stepFacts(zh, step('shipping', '1-4')).find((f) => f.label === zh.fact.source);
    expect(good?.href).toBe(`${PREFIX}${step('shipping', '1-4').source?.file}`);
  });
});

describe('合計對不上時照實寫差多少', () => {
  it('時間：各步驟加起來比較多，寫出多幾秒', () => {
    expect(mismatchText(zh, { field: 'ms', sum: 13006, total: 12998 }, 0)).toBe(
      '時間：各步驟加起來比這一輪回傳的合計多 0.008 秒。',
    );
  });
  it('花費和 token 用各自的單位；加起來比較少就寫少', () => {
    expect(mismatchText(zh, { field: 'costUsd', sum: 0.001, total: 0.0015 }, 0)).toContain('少 US$0.0005');
    expect(mismatchText(zh, { field: 'inputTokens', sum: 1200, total: 1000 }, 0)).toContain('多 200');
  });
  it('邊界：時間的差距剛好等於等確認的時間，直接說合計不含等待', () => {
    expect(mismatchText(zh, { field: 'ms', sum: 6210, total: 10 }, 6200)).toBe(
      '時間：合計不含等你按確認的 6.2 秒。',
    );
  });
  it('差距跟等確認的時間差 1 毫秒、或差的不是時間，就不能說是等待造成的', () => {
    expect(mismatchText(zh, { field: 'ms', sum: 6211, total: 10 }, 6200)).toContain('多 6.201 秒');
    expect(mismatchText(zh, { field: 'ms', sum: 10, total: 6210 }, 6200)).toContain('少 6.200 秒');
    expect(mismatchText(zh, { field: 'costUsd', sum: 6210, total: 10 }, 6200)).toContain('US$');
  });
});
