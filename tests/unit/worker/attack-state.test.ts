/**
 * 攻擊測試：瀏覽器送來的對話狀態是偽造的（docs/assistant-security.md 的 R5、R6、R16）。
 *
 * 對話狀態放在讀者的瀏覽器裡，每一輪帶上來，所以攻擊者可以隨便改。
 * 這裡確認：偽造的「等確認」狀態不能把任意文字寫進常見問答的候選清單。
 */
import { describe, expect, it } from 'vitest';
import { say, scripted, turnInput } from '../assistant/helpers';
import { forgeScratch, pendingFromOwnMachine, RETURN_ASK, returnModel, setup } from './helpers';

const SPAM = '快來買便宜手錶 spam.example';

describe('偽造的等確認狀態想寫進常見問答', () => {
  it('正常走確認流程：問句在入口檢查跑過的那一次記一筆；按確認的那一次不再記', async () => {
    const { post, core } = setup({ model: returnModel() });
    const first = await post(turnInput(RETURN_ASK));
    expect(first.kinds).toContain('log');
    expect(first.kinds.indexOf('log')).toBeLessThan(first.kinds.indexOf('confirm'));
    expect(core.faq()).toMatchObject([{ question: '鞋子可以退嗎？', role: 'shop', count: 1 }]);

    const id = first.state?.pending?.id ?? '';
    const second = await post(turnInput('', first.state, { confirm: { id, approved: true } }));
    expect(second.answer).toMatchObject({ source: 'live' });
    expect(second.kinds).not.toContain('log');
    expect(core.faq()).toMatchObject([{ question: '鞋子可以退嗎？', count: 1 }]);
  });

  it('按「先不要」的那一次也不再記', async () => {
    const { post, core } = setup({ model: returnModel() });
    const first = await post(turnInput(RETURN_ASK));
    const id = first.state?.pending?.id ?? '';
    const second = await post(turnInput('', first.state, { confirm: { id, approved: false } }));
    expect(second.kinds).not.toContain('log');
    expect(core.faq()).toHaveLength(1);
  });

  it.each([
    ['把問法換成任意文字', { question: SPAM }],
    ['換問法，再把角色換成本書導覽', { question: SPAM, route: 'guide' }],
    ['換問法，再把模型呼叫次數設成 99 想不花錢', { question: SPAM, modelCalls: 99 }],
    ['換問法，再把模型呼叫次數設成負數想多跑幾次', { question: SPAM, modelCalls: -100 }],
  ])('偽造的 scratch（%s）：常見問答一筆都沒有多', async (_name, fields) => {
    const forged = forgeScratch(await pendingFromOwnMachine(), fields);
    for (const approved of [true, false]) {
      const model = scripted({ agent: [say('好的。')] });
      const { post, core } = setup({ model });
      const run = await post(turnInput('', forged, { confirm: { id: forged.pending.id, approved } }));
      expect(run.response.status).toBe(200);
      expect(run.kinds).not.toContain('log');
      expect(core.faq()).toEqual([]);
    }
  });

  it('同一份偽造的狀態重送 20 次：還是一筆都沒有', async () => {
    const forged = forgeScratch(await pendingFromOwnMachine(), { question: SPAM });
    const { post, core } = setup({ model: scripted({ agent: [say('好的。')] }) });
    for (let i = 0; i < 20; i += 1)
      await post(turnInput('', forged, { confirm: { id: forged.pending.id, approved: true } }));
    expect(core.faq()).toEqual([]);
  });

  it('偽造的狀態加上新的一句（不是回覆確認）：入口檢查照跑，記的是模型這一次改寫的問法', async () => {
    const forged = forgeScratch(await pendingFromOwnMachine(), { question: SPAM });
    const { post, core } = setup({ model: returnModel() });
    const run = await post(turnInput('鞋子可以退嗎', forged));
    expect(run.kinds).toContain('entry');
    expect(core.faq().map((row) => row.question)).toEqual(['鞋子可以退嗎？']);
  });
});
