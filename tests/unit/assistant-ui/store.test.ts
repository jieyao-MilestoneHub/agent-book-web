/**
 * 存在 sessionStorage 的對話怎麼變回來（src/scripts/assistant-ui/store.ts 的 parseSaved）。
 * 存檔在讀者的瀏覽器裡，可能是舊版留下的，也可能被改過：有一個地方對不上就當作沒有存檔，不照著畫。
 */
import { describe, expect, it } from 'vitest';
import { initialState } from '../../../src/lib/assistant/state';
import type { FallbackReason } from '../../../src/lib/assistant/types';
import { parseSaved } from '../../../src/scripts/assistant-ui/store';

const fresh = initialState();
const ASK = '運費多少？';
/** 一輪正常的對話收到的事件，只列視窗自己會讀的那幾種。 */
const liveTurn = () => ({
  ask: ASK,
  events: [
    { type: 'turn-start', turn: 1, mode: 'live', model: 'gpt-5.5-2026-04-23' },
    { type: 'role', role: 'shop' },
    { type: 'answer', answer: { role: 'shop', text: '滿 NT$990 免運。', papers: [], actions: [] } },
    { type: 'state', state: { ...fresh, turn: 1 } },
  ],
  decisions: {},
});
const saved = (turns: unknown[] = [liveTurn()], state: unknown = { ...fresh, turn: turns.length }) => ({
  v: 1,
  state,
  turns,
});
const parse = (data: unknown) => parseSaved(JSON.stringify(data), fresh);
/** 一輪停在等確認：事件裡有一個還沒回答的確認。 */
const waitingTurn = (id: string, decisions: Record<string, unknown> = {}) => ({
  ask: '我要退鞋子。',
  events: [{ type: 'confirm', id, calls: [{ id: 'c1', name: 'create_return', args: {} }] }],
  decisions,
});
const pendingState = (id: string) => ({ ...fresh, turn: 1, pending: { id, calls: [], scratch: {} } });

describe('還原存下來的對話', () => {
  it('沒有存檔、空字串、不是 JSON：當作沒有存檔', () => {
    expect(parseSaved(null, fresh)).toBeNull();
    expect(parseSaved('', fresh)).toBeNull();
    expect(parseSaved('{不是 JSON', fresh)).toBeNull();
  });

  it('正常的存檔：狀態和每一輪都原樣回來', () => {
    const data = saved();
    expect(parse(data)).toEqual(data);
  });

  it('還沒問過任何一句的存檔（邊界）：一輪都沒有也算', () => {
    expect(parse(saved([], fresh))).toEqual({ v: 1, state: fresh, turns: [] });
  });

  it.each(
    Object.keys({
      budget: true,
      unconfigured: true,
      unreachable: true,
      'rate-limited': true,
      unsigned: true,
      error: true,
    } satisfies Record<FallbackReason, true>),
  )('帶退回原因 %s 的那一輪：換頁後還在', (reason) => {
    const turn = { ...liveTurn(), events: [{ type: 'fallback', reason }, ...liveTurn().events] };
    expect(parse(saved([turn]))?.turns).toHaveLength(1);
  });
});

describe('被改過或舊版留下的存檔：整份不用', () => {
  it.each([
    ['版本不是 1', { ...saved(), v: 2 }],
    ['外層不是物件', [saved()]],
    ['每一輪不是陣列', { ...saved(), turns: {} }],
    ['狀態少了後台資料', saved([liveTurn()], { ...fresh, backoffice: undefined })],
    ['狀態的角色不是認得的', saved([liveTurn()], { ...fresh, role: 'admin' })],
    ['狀態的對話紀錄不是陣列', saved([liveTurn()], { ...fresh, messages: 'x' })],
    [
      '後台的單據不是陣列',
      saved([liveTurn()], { ...fresh, backoffice: { ...fresh.backoffice, tickets: {} } }),
    ],
    ['讀者的那句話不是字串', saved([{ ...liveTurn(), ask: 1 }])],
    ['事件不是物件', saved([{ ...liveTurn(), events: ['turn-start'] }])],
    ['事件沒有種類', saved([{ ...liveTurn(), events: [{ mode: 'live' }] }])],
    ['模式不是認得的', saved([{ ...liveTurn(), events: [{ type: 'turn-start', mode: 'debug' }] }])],
    ['退回的原因不是認得的', saved([{ ...liveTurn(), events: [{ type: 'fallback', reason: 'made-up' }] }])],
    ['換角色的事件角色不是認得的', saved([{ ...liveTurn(), events: [{ type: 'role', role: 'admin' }] }])],
    ['回答的角色不是認得的', saved([{ ...liveTurn(), events: [{ type: 'answer', answer: { role: 'x' } }] }])],
    ['事件裡的狀態長得不對', saved([{ ...liveTurn(), events: [{ type: 'state', state: { v: 1 } }] }])],
    ['確認沒有要執行的東西', saved([{ ...liveTurn(), events: [{ type: 'confirm', id: 'a', calls: [] }] }])],
    ['讀者對確認的回答不是是或否', saved([{ ...liveTurn(), decisions: { a: 'yes' } }])],
  ])('%s', (_name, data) => {
    expect(parse(data)).toBeNull();
  });
});

describe('還沒回答的確認', () => {
  it('存檔裡有一個、而且就是狀態裡正在等的那一個：照用', () => {
    expect(parse(saved([waitingTurn('confirm_1-8')], pendingState('confirm_1-8')))).not.toBeNull();
  });

  it('已經回答過的確認不算在等：狀態裡沒有等確認也照用', () => {
    const turn = waitingTurn('confirm_1-8', { 'confirm_1-8': true });
    expect(parse(saved([turn], { ...fresh, turn: 1 }))).not.toBeNull();
  });

  it.each([
    ['狀態裡沒有在等', { ...fresh, turn: 1 }],
    ['狀態裡等的是另一個', pendingState('confirm_9-9')],
  ])('存檔裡有一個沒回答的確認，但%s：整份不用（不然輸入框會被鎖住）', (_name, state) => {
    expect(parse(saved([waitingTurn('confirm_1-8')], state))).toBeNull();
  });

  it('有兩個沒回答的確認：整份不用', () => {
    const turns = [waitingTurn('confirm_1-8'), waitingTurn('confirm_1-8')];
    expect(parse(saved(turns, pendingState('confirm_1-8')))).toBeNull();
  });
});
