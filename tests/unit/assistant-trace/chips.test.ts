import { describe, expect, it } from 'vitest';
import { FIXTURES, type FixtureName } from '../../../src/lib/assistant/fixtures';
import {
  collectRefs,
  docOf,
  fitCount,
  pillWidthPx,
  splitName,
} from '../../../src/scripts/assistant-trace/chips';
import { turnOf } from '../../../src/scripts/assistant-trace/model';

const refs = (name: FixtureName) => collectRefs(turnOf(FIXTURES[name].flat()).steps);
const label = (name: FixtureName) =>
  refs(name).map((r) => (r.type === 'doc' ? r.passage.name : `${r.name}×${r.steps.length}`));

describe('這一輪參考了什麼', () => {
  it('問運費：放進 context 的兩段文件', () => {
    expect(label('shipping')).toEqual(['運費說明・運費', '退貨 FAQ・退貨']);
  });
  it('建立退貨單：兩段文件，加上用到的兩個工具', () => {
    expect(label('return-shoes')).toEqual([
      '退貨 FAQ・退貨',
      '退貨 FAQ・滿額贈品',
      'check_return_eligibility×1',
      'create_return×1',
    ]);
  });
  it('被擋下：什麼都沒查', () => {
    expect(refs('blocked')).toEqual([]);
  });
  it('本書導覽的知識也是一顆標籤，後面跟著附上按鈕的那個工具', () => {
    expect(refs('guide')).toMatchObject([
      { type: 'doc', passage: { kb: 'site', rank: 1 } },
      { type: 'tool' },
    ]);
  });
  it('同一段文件、同一個工具只出現一顆；工具記下用了幾次', () => {
    const steps = turnOf(FIXTURES['return-shoes'].flat()).steps;
    expect(
      collectRefs([...steps, ...steps]).map((r) => (r.type === 'tool' ? r.steps.length : r.key)),
    ).toEqual(['doc:shop:退貨 FAQ・退貨', 'doc:shop:退貨 FAQ・滿額贈品', 2, 2]);
  });
  it('名稱切成文件名和小標：切在第一個分隔符號，三段接起來就是原來的名稱', () => {
    expect(splitName('九站在學什麼・02 找資料：RAG')).toEqual({
      doc: '九站在學什麼',
      sep: '・',
      title: '02 找資料：RAG',
    });
    // 英文的分隔是冒號加空白；小標裡再出現的冒號不切
    expect(splitName('What the nine stations teach: 02 Looking things up: RAG')).toEqual({
      doc: 'What the nine stations teach',
      sep: ': ',
      title: '02 Looking things up: RAG',
    });
    for (const name of ['運費說明・運費', 'Shipping info: shipping', '沒有分隔', '・開頭', '結尾・']) {
      const { doc, sep, title } = splitName(name);
      expect(doc + sep + title).toBe(name);
    }
  });
  it('沒有分隔符號、或分隔符號在頭尾：整個名稱都是小標，放不下時從尾巴截', () => {
    for (const name of ['沒有分隔', '・開頭', '結尾・'])
      expect(splitName(name)).toEqual({ doc: '', sep: '', title: name });
  });
  it('故意亂來的名稱（只有分隔符號、帶 HTML、很長）照樣切得出來，三段接起來不變', () => {
    expect(splitName('・')).toEqual({ doc: '', sep: '', title: '・' });
    expect(splitName('')).toEqual({ doc: '', sep: '', title: '' });
    const html = '<img src=x onerror=alert(1)>・<script>alert(1)</script>';
    expect(splitName(html)).toEqual({
      doc: '<img src=x onerror=alert(1)>',
      sep: '・',
      title: '<script>alert(1)</script>',
    });
    const long = `${'文'.repeat(5000)}・${'標'.repeat(5000)}`;
    const parts = splitName(long);
    expect(parts.doc.length + parts.sep.length + parts.title.length).toBe(long.length);
  });
  it('分成兩段的標籤沒被截短時的寬度：兩段加內距加邊框，多留 1px', () => {
    expect(pillWidthPx({ partsPx: [78, 69], padPx: 16, borderPx: 2 })).toBe(78 + 69 + 16 + 2 + 1);
    expect(pillWidthPx({ partsPx: [], padPx: 0, borderPx: 0 })).toBe(1);
  });
  it('文件名稱是「・」前面那一段', () => {
    expect(docOf('運費說明・運費')).toBe('運費說明');
    expect(docOf('沒有分隔')).toBe('沒有分隔');
  });
});

describe('一行放不下時收成「+N」', () => {
  it('全部放得下就全放', () => {
    expect(fitCount([80, 80, 80], { available: 260, moreWidth: 40, gap: 4 })).toBe(3);
    expect(fitCount([], { available: 100, moreWidth: 40, gap: 4 })).toBe(0);
  });
  it('放不下時留位置給「+N」', () => {
    expect(fitCount([80, 80, 80], { available: 220, moreWidth: 40, gap: 4 })).toBe(2);
    expect(fitCount([80, 80, 80], { available: 200, moreWidth: 40, gap: 4 })).toBe(1);
  });
  it('再窄也留第一顆（由樣式截短），不會整排消失', () => {
    expect(fitCount([120, 120], { available: 60, moreWidth: 40, gap: 4 })).toBe(1);
    expect(fitCount([120], { available: 60, moreWidth: 40, gap: 4 })).toBe(1);
  });
  it('剛好放得下不收合', () => {
    expect(fitCount([80, 80], { available: 164, moreWidth: 40, gap: 4 })).toBe(2);
    expect(fitCount([80, 80], { available: 163, moreWidth: 40, gap: 4 })).toBe(1);
  });
});
