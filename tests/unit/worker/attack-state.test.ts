/**
 * 攻擊測試：瀏覽器送來的對話狀態是偽造的（docs/assistant-security.md 的 R5、R6、R16）。
 *
 * 對話狀態放在讀者的瀏覽器裡，每一輪帶上來，所以攻擊者可以隨便改。
 * 這裡確認：偽造的「等確認」狀態不能把任意文字寫進常見問答的候選清單。
 */
import { describe, expect, it } from 'vitest';
import { say, scripted, turnInput } from '../assistant/helpers';
import {
  forgeScratch,
  pendingFromOwnMachine,
  RETURN_ASK,
  returnModel,
  setup,
  signedByWorker,
} from './helpers';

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
    ['換問法，再把模型呼叫次數設成 0 想多跑幾次', { question: SPAM, modelCalls: 0 }],
  ])('偽造的 scratch（%s）：常見問答一筆都沒有多', async (_name, fields) => {
    const unsigned = forgeScratch(await pendingFromOwnMachine(), fields);
    // 沒簽章的在簽章那一層就被擋下；再試一份簽章有效的，確認「回覆確認不記」這一層自己也擋得住
    for (const forged of [unsigned, await signedByWorker(unsigned)])
      for (const approved of [true, false]) {
        const model = scripted({ agent: [say('好的。')] });
        const { post, core } = setup({ model });
        const run = await post(turnInput('', forged, { confirm: { id: forged.pending.id, approved } }));
        expect(run.response.status).toBe(200);
        expect(run.kinds).not.toContain('log');
        expect(core.faq()).toEqual([]);
      }
  });

  it.each([
    ['設成 99 想不花錢', 99],
    ['設成負數想多跑幾次', -100],
  ])(
    '偽造的 scratch（換問法，再把模型呼叫次數%s）：不是 0 到上限之間的整數，簽不簽章都回 400，常見問答一筆都沒有多',
    async (_name, modelCalls) => {
      const unsigned = forgeScratch(await pendingFromOwnMachine(), { question: SPAM, modelCalls });
      for (const forged of [unsigned, await signedByWorker(unsigned)]) {
        const model = scripted({ agent: [say('好的。')] });
        const { post, core } = setup({ model });
        const run = await post(turnInput('', forged, { confirm: { id: forged.pending.id, approved: true } }));
        expect(run.response.status).toBe(400);
        expect(model.requests).toEqual([]);
        expect(core.faq()).toEqual([]);
      }
    },
  );

  it('簽章有效的等確認狀態（就算金鑰外流）：按確認真的接續下去了，常見問答還是一筆都沒有多', async () => {
    const forged = await signedByWorker(forgeScratch(await pendingFromOwnMachine(), { question: SPAM }));
    const { post, core } = setup({ model: scripted({ agent: [say('好的。')] }) });
    const run = await post(turnInput('', forged, { confirm: { id: forged.pending.id, approved: true } }));
    expect(run.answer).toMatchObject({ source: 'live' });
    expect(core.faq()).toEqual([]);
  });

  it('同一份偽造的狀態重送 20 次：還是一筆都沒有', async () => {
    const forged = await signedByWorker(forgeScratch(await pendingFromOwnMachine(), { question: SPAM }));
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

describe('不變條件：沒有跑入口檢查的那一次請求，不會寫常見問答', () => {
  /** 數帳本的 record 被呼叫了幾次。 */
  const counting = (options: Parameters<typeof setup>[0] = {}) => {
    const count = { records: 0 };
    const env = setup({
      ...options,
      wrapLedger: (ledger) => ({
        ...ledger,
        record: async (entry) => {
          count.records += 1;
          return ledger.record(entry);
        },
      }),
    });
    return { ...env, count };
  };

  it('一般的問題：有入口檢查，記一次', async () => {
    const { post, count } = counting({ model: returnModel() });
    const run = await post(turnInput('鞋子可以退嗎'));
    expect(run.kinds).toContain('entry');
    expect(count.records).toBe(1);
  });

  it.each([
    [
      '按確認',
      async () =>
        turnInput('', await signedByWorker(await pendingFromOwnMachine()), {
          confirm: { id: 'x', approved: true },
        }),
    ],
    [
      '按先不要',
      async () =>
        turnInput('', await signedByWorker(await pendingFromOwnMachine()), {
          confirm: { id: 'x', approved: false },
        }),
    ],
    [
      '空的訊息加上對不上的確認編號',
      async () => turnInput('', undefined, { confirm: { id: 'nope', approved: true } }),
    ],
  ])('回覆確認的各種情況（%s）：沒有 entry 步驟，record 一次都沒被呼叫', async (_name, build) => {
    const input = await build();
    const pendingId = input.state.pending?.id;
    const { post, count } = counting({ model: scripted({ agent: [say('好的。')] }) });
    const run = await post(pendingId ? { ...input, confirm: { ...input.confirm, id: pendingId } } : input);
    expect(run.kinds).not.toContain('entry');
    expect(count.records).toBe(0);
  });

  it('額度一開始就不夠、沒有設定金鑰：模型沒有跑，record 一次都沒被呼叫', async () => {
    const broke = counting({ model: returnModel(), capUsd: 0 });
    expect((await broke.post(turnInput('鞋子可以退嗎'))).kinds).not.toContain('entry');
    expect(broke.count.records).toBe(0);

    const unconfigured = counting({ model: null });
    await unconfigured.post(turnInput('鞋子可以退嗎'));
    expect(unconfigured.count.records).toBe(0);
  });

  it('把各種請求都送一遍：只要 record 被呼叫，那一次的步驟裡一定有 entry', async () => {
    const pending = await pendingFromOwnMachine();
    const signed = await signedByWorker(pending);
    const inputs = [
      turnInput('新的一句', signed),
      turnInput('', signed, { confirm: { id: signed.pending.id, approved: true } }),
      turnInput('', await signedByWorker(forgeScratch(pending, { question: SPAM })), {
        confirm: { id: pending.pending.id, approved: false },
      }),
      turnInput('運費多少？'),
      turnInput(RETURN_ASK),
      turnInput('新的一句', pending),
      turnInput('', pending, { confirm: { id: pending.pending.id, approved: true } }),
      turnInput('', forgeScratch(pending, { question: SPAM }), {
        confirm: { id: pending.pending.id, approved: false },
      }),
    ];
    for (const input of inputs) {
      const { post, count } = counting({ model: returnModel() });
      const run = await post(input);
      if (count.records > 0) expect(run.kinds).toContain('entry');
      else expect(run.kinds.includes('entry') && run.kinds.includes('log')).toBe(false);
    }
  });
});
