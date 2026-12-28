/**
 * 跟書逐字對照：tests/fixtures/assistant/ 的三個檔案由 scripts/gen-assistant-fixtures.py 直接 import 書的程式產生，
 * 這裡拿 TypeScript 的輸出一筆一筆比對。書改版後重跑那支腳本，哪裡不一樣，這裡會變紅。
 */
import { describe, expect, it } from 'vitest';
import bm25Fixture from '../../fixtures/assistant/bm25.json';
import guardsFixture from '../../fixtures/assistant/guards.json';
import toolsFixture from '../../fixtures/assistant/tools.json';
import kb from '../../../src/content/zh-hant/assistant-kb.json';
import { createRetriever, K, tok } from '../../../src/lib/assistant/bm25';
import {
  BLOCK_TEXT,
  CONFIRM,
  GREETING,
  handoffNote,
  handoffReason,
  handoffSummary,
  handoffText,
  HUMAN_HOURS,
  NOW_HOUR,
  replyBy,
  SITE,
  STOP_TEXT,
  stripLinks,
  type CallRecord,
} from '../../../src/lib/assistant/guards';
import {
  ENTRY_PROMPT_BOOK,
  EXIT_PROMPT,
  SYSTEM_PROMPT,
  WANTS_PROMPT,
} from '../../../src/lib/assistant/prompts';
import { Backoffice, type BackofficeOptions } from '../../../src/lib/assistant/backoffice';
import { GIFT_THRESHOLD, REFUND_DAYS } from '../../../src/lib/assistant/orders';
import { zhDate } from '../../../src/lib/assistant/py-format';
import {
  buildSystem,
  BUSY,
  NOT_FOUND,
  progressOf,
  runTool,
  type Progress,
} from '../../../src/lib/assistant/shop';
import { HOST_ONLY, TOOL_LABEL, toolDefs, WRITE_TOOLS } from '../../../src/lib/assistant/tool-defs';
import { fragmentsOf } from '../../../src/lib/assistant/kb';
import { initialState } from '../../../src/lib/assistant/state';
import type { BackofficeState } from '../../../src/lib/assistant/types';

const fragments = fragmentsOf(kb);
const retriever = createRetriever(fragments);
const textOf = Object.fromEntries(fragments.map((f) => [f.name, f.text]));

describe('店內文件：繁體中文的原稿就是書的 16 段', () => {
  it('名稱、順序、內文逐字相同', () => {
    expect(fragments.map((f) => [f.name, f.text])).toEqual(guardsFixture.fragments);
    expect(fragments).toHaveLength(16);
  });
});

describe('BM25：跟 rank_bm25 算出來的一樣', () => {
  it('每一段文件切出來的詞相同', () => {
    expect(fragments.map((f) => tok(f.text))).toEqual(bm25Fixture.docTokens);
    expect(K).toBe(bm25Fixture.k);
  });

  for (const q of bm25Fixture.queries) {
    it(`${q.label}：「${q.question}」的詞、16 段的分數、前 ${bm25Fixture.k} 段`, () => {
      expect(tok(q.question)).toEqual(q.tokens);
      const scores = retriever.scores(q.question);
      expect(scores).toHaveLength(q.scores.length);
      // 分數比到小數第 9 位：Python 和 JavaScript 的 log 在最後一位可能不同
      scores.forEach((s, i) => expect(s).toBeCloseTo(q.scores[i] ?? NaN, 9));
      expect(retriever.top(q.question).map((r) => r.name)).toEqual(q.top);
    });
  }

  it('書第 2 章登記的 8 個問題都在裡面', () => {
    expect(bm25Fixture.queries.filter((q) => q.registered)).toHaveLength(8);
  });
});

const search = (query: string) => retriever.top(query);

describe('十個工具：回傳字串跟書逐字相同', () => {
  it('一開始的後台跟契約的 initialState 是同一份', () => {
    const { write_calls: writeCalls, ...state } = toolsFixture.initial;
    expect(writeCalls).toBe(0);
    expect(new Backoffice().toState()).toEqual(state);
    expect(initialState().backoffice).toEqual(state);
  });

  it('test_ten_tools_cover_three_openai_types：十個工具的定義逐字相同', () => {
    expect(toolDefs()).toEqual(toolsFixture.toolDefs);
    expect(toolDefs()).toHaveLength(10);
    expect(TOOL_LABEL).toEqual(toolsFixture.toolLabel);
    expect([...WRITE_TOOLS].sort()).toEqual(toolsFixture.writeTools);
    expect([...HOST_ONLY].sort()).toEqual(toolsFixture.hostOnly);
  });

  for (const c of toolsFixture.cases) {
    it(`${c.bookTest ? `${c.bookTest}：` : ''}${c.name}`, () => {
      const bo = new Backoffice(c.options as BackofficeOptions);
      if (c.clearTickets) bo.tickets.length = 0;
      for (const step of c.steps) {
        const result = runTool(
          { name: step.tool, args: step.args as Record<string, unknown> },
          { member: step.member, bo, ...(c.search ? { search } : {}), uploads: step.uploads },
        );
        expect(result, `${step.tool}(${JSON.stringify(step.args)})`).toBe(step.result);
      }
      const { write_calls: writeCalls, ...after } = c.after;
      expect(bo.toState()).toEqual(after);
      expect(bo.write_calls).toBe(writeCalls);
      expect(bo.active('QY2611110146', '鞋子').map((t) => t.單號)).toEqual(c.activeShoes);
      expect(bo.active('QY2611110146', '外套').map((t) => t.單號)).toEqual(c.activeCoat);
      expect(progressOf(bo, 'M001')).toEqual(c.progress);
      // 後台轉成契約的狀態再轉回來，結果不變（Worker 不保存狀態）
      const again = Backoffice.fromState(bo.toState(), c.options as BackofficeOptions);
      expect(again.toState()).toEqual(after);
    });
  }

  it('test_shop.py 第 4 章的 18 條都有對應的案例', () => {
    expect(toolsFixture.bookTests).toHaveLength(18);
  });
});

describe('第 6 章：程式做的檢查', () => {
  it('常數與固定回覆', () => {
    const c = guardsFixture.constants;
    expect(SYSTEM_PROMPT).toBe(guardsFixture.systemPrompt);
    expect(GREETING).toBe(guardsFixture.greeting);
    expect(BLOCK_TEXT).toBe(c.BLOCK_TEXT);
    expect(STOP_TEXT).toBe(c.STOP_TEXT);
    expect(CONFIRM).toBe(c.CONFIRM);
    expect(ENTRY_PROMPT_BOOK).toBe(c.ENTRY_PROMPT);
    expect(EXIT_PROMPT).toBe(c.EXIT_PROMPT);
    expect(WANTS_PROMPT).toBe(c.WANTS_PROMPT);
    expect(NOT_FOUND).toBe(guardsFixture.notFound);
    expect(BUSY).toBe(guardsFixture.busy);
    expect(SITE).toBe(guardsFixture.site);
    expect([...HUMAN_HOURS]).toEqual(guardsFixture.humanHours);
    expect(NOW_HOUR).toBe(guardsFixture.nowHour);
    expect(REFUND_DAYS).toBe(guardsFixture.refundDays);
    expect(GIFT_THRESHOLD).toBe(guardsFixture.giftThreshold);
    for (const h of guardsFixture.handoffText) expect(handoffText(h.by)).toBe(h.text);
    for (const n of guardsFixture.handoffNote) expect(handoffNote(n.reason, n.by)).toBe(n.text);
    for (const d of guardsFixture.zhDate) expect(zhDate(d.date)).toBe(d.text);
  });

  it('strip_links：只留晴衣選物自己網站的連結與圖片', () => {
    for (const s of guardsFixture.stripLinks)
      expect(stripLinks(s.input), s.input).toEqual([s.text, s.removed]);
  });

  it('handoff_reason：過了最後一天才轉真人', () => {
    for (const r of guardsFixture.handoffReason)
      expect(handoffReason(r.tool, r.result), `${r.tool}：${r.result.slice(0, 40)}`).toBe(r.reason);
    expect(guardsFixture.handoffReason.filter((r) => r.reason).length).toBeGreaterThanOrEqual(3);
  });

  it('reply_by：營業時間內 15 分鐘，其他時間到下一個上班日中午', () => {
    for (const r of guardsFixture.replyBy)
      expect(replyBy(r.today, r.hour), `${r.today} ${r.hour}`).toBe(r.text);
    for (const r of guardsFixture.replyByDefault) expect(replyBy(r.today)).toBe(r.text);
  });

  it('handoff_summary：事實欄位從工具紀錄填', () => {
    for (const s of guardsFixture.handoffSummary) {
      const i = s.input;
      const summary = handoffSummary({ ...i, calls: i.calls as CallRecord[] });
      expect(summary).toEqual(s.summary);
      expect(Object.keys(summary)).toEqual(Object.keys(s.summary));
    }
  });

  it('progress_of：退換貨進度', () => {
    for (const p of guardsFixture.progress) {
      const { write_calls: _unused, ...state } = p.state;
      void _unused;
      expect(progressOf(Backoffice.fromState(state as BackofficeState), p.member)).toEqual(p.progress);
    }
  });

  it('build_system：系統提示、找回來的文件、退換貨進度', () => {
    for (const b of guardsFixture.buildSystem) {
      const passages = b.passages.map((name) => ({ name, text: textOf[name] ?? '' }));
      expect(
        buildSystem(SYSTEM_PROMPT, passages, { progress: b.progress as Progress | null, extra: b.extra }),
      ).toBe(b.text);
    }
  });
});
