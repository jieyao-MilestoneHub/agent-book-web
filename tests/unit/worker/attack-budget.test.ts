/**
 * 攻擊測試：想讓帳本少記錢，藉此超過每天的花費上限（docs/assistant-security.md 的 R7）。
 *
 * 規則是「出錯就算最貴」：預留的最壞金額當下就記成花費，模型正常回來才退回差額。
 * 呼叫失敗、被中止、讀者斷線、預留過期，請求都可能已經送到 OpenAI 並且計費，所以一律不退。
 */
import { describe, expect, it } from 'vitest';
import { worstCaseUsd } from '../../../src/lib/assistant/pricing';
import type { ModelClient, ModelRequest } from '../../../src/lib/assistant/types';
import { configOf, MAX_OUTPUT_TOKENS } from '../../../worker/src/config';
import { LedgerCore, RESERVATION_TTL_MS, type LedgerStore } from '../../../worker/src/ledger';
import { ModelError } from '../../../worker/src/openai';
import { BudgetExceeded, budgeted } from '../../../worker/src/pipeline';
import { entryJson, say, turnInput } from '../assistant/helpers';
import { CALL_USD, failingModel, ledgerWith, NOON, setup, shippingModel } from './helpers';

const REQUEST: ModelRequest = {
  kind: 'agent',
  system: '系統提示',
  messages: [{ role: 'user', content: '運費多少？' }],
};
const config = configOf({});
/** 這個請求最壞會花多少：帳本預留的就是這個數字。 */
const WORST_USD = worstCaseUsd(REQUEST, MAX_OUTPUT_TOKENS.agent, config.pricing);

describe('模型呼叫沒有正常回來', () => {
  it('模型正常回來：只記實際花的錢，多預留的退回', async () => {
    const { core, ledger } = ledgerWith();
    await budgeted({ invoke: async () => say('好') }, ledger, config).invoke(REQUEST);
    expect(core.status()).toMatchObject({ reservedUsd: 0 });
    expect(core.status().spentUsd).toBeCloseTo(CALL_USD, 6);
    expect(CALL_USD).toBeLessThan(WORST_USD);
  });

  it('模型丟出錯誤：照預留的最壞金額記帳，不是 0', async () => {
    const { core, ledger } = ledgerWith();
    const failing = failingModel(new ModelError(500, 'server_error', 'x'));
    await expect(budgeted(failing, ledger, config).invoke(REQUEST)).rejects.toBeInstanceOf(ModelError);
    expect(core.status().spentUsd).toBeCloseTo(WORST_USD, 6);
    expect(core.status().reservedUsd).toBe(0);
  });

  it('呼叫中途被中止：照預留的最壞金額記帳，不是 0', async () => {
    const { core, ledger } = ledgerWith();
    const abort = new AbortController();
    const hanging: ModelClient = {
      invoke: () =>
        new Promise((_resolve, reject) => {
          const stop = () => reject(new DOMException('aborted', 'AbortError'));
          if (abort.signal.aborted) stop();
          else abort.signal.addEventListener('abort', stop);
        }),
    };
    const pending = budgeted(hanging, ledger, config).invoke(REQUEST);
    abort.abort();
    await expect(pending).rejects.toThrow('aborted');
    expect(core.status().spentUsd).toBeCloseTo(WORST_USD, 6);
  });

  it('預留之後整個執行被取消、從此沒有結算：過期後照全額記，不會退回', () => {
    const { core, clock } = ledgerWith();
    expect(core.reserve(0.3).ok).toBe(true);
    clock.t += RESERVATION_TTL_MS + 1;
    expect(core.status()).toMatchObject({ spentUsd: 0.3, reservedUsd: 0 });
  });

  it('剛好在期限內結算：照實際的金額記；過了期限才結算：維持全額', () => {
    const { core, clock } = ledgerWith();
    const onTime = core.reserve(0.3);
    clock.t += RESERVATION_TTL_MS;
    expect(core.settle(onTime.id, 0.1)).toMatchObject({ spentUsd: 0.1, reservedUsd: 0 });

    const late = core.reserve(0.3);
    clock.t += RESERVATION_TTL_MS + 1;
    expect(core.settle(late.id, 0.1).spentUsd).toBeCloseTo(0.4, 6);
  });

  const reborn = (store: LedgerStore) =>
    new LedgerCore(store, { capUsd: 1, ratePerMinute: 100, now: () => NOON });

  it('帳本的物件在呼叫途中被回收：預留跟著儲存留下來，新的物件照樣算進去，也照樣退得到差額', () => {
    const { store, core } = ledgerWith();
    const hold = core.reserve(0.3);
    const next = reborn(store);
    expect(next.status()).toMatchObject({ spentUsd: 0, reservedUsd: 0.3 });
    expect(next.reserve(0.8).ok).toBe(false);
    expect(next.settle(hold.id, 0.1)).toMatchObject({ spentUsd: 0.1, reservedUsd: 0 });
  });

  it('帳本重啟之後的新預留，編號不會跟重啟前的重複：舊呼叫的結算動不到新呼叫的預留', () => {
    const { store, core } = ledgerWith();
    const cheap = core.reserve(0.01);
    core.settle(cheap.id, 0.01);
    const next = reborn(store);
    const costly = next.reserve(0.5);
    expect(costly.id).not.toBe(cheap.id);
    // 舊的那一次再結算一次（重送、或拿舊編號亂試）：什麼都不退
    next.settle(cheap.id, 0);
    expect(next.status()).toMatchObject({ spentUsd: 0.01, reservedUsd: 0.5 });
  });

  it('拿猜的編號去結算：一毛都退不到', () => {
    const { core } = ledgerWith();
    core.reserve(0.5);
    for (const guess of ['2026-12-26-1', '1', '', 'undefined']) core.settle(guess, 0);
    expect(core.status()).toMatchObject({ spentUsd: 0, reservedUsd: 0.5 });
  });

  it('結算的金額不是正常的數字（負數、NaN）：當成全額，不讓帳變少', () => {
    const { core } = ledgerWith();
    core.settle(core.reserve(0.3).id, -5);
    core.settle(core.reserve(0.3).id, Number.NaN);
    expect(core.status().spentUsd).toBeCloseTo(0.6, 6);
  });

  it('實際花的比預留的多：照實際的記', () => {
    const { core } = ledgerWith();
    expect(core.settle(core.reserve(0.3).id, 0.35).spentUsd).toBeCloseTo(0.35, 6);
  });
});

describe('重複同一招，想把上限衝破', () => {
  it('每次都讓模型出錯，連續重複：花費不超過上限，之後預留被拒絕、不再呼叫模型', async () => {
    const CAP_USD = 0.1;
    const { core, ledger } = ledgerWith({ capUsd: CAP_USD });
    const failing = failingModel();
    const model = budgeted(failing, ledger, config);
    const outcomes: string[] = [];
    for (let i = 0; i < 50; i += 1)
      outcomes.push(
        await model.invoke(REQUEST).then(
          () => 'ok',
          (error: unknown) => (error instanceof BudgetExceeded ? 'refused' : 'failed'),
        ),
      );
    const affordable = Math.floor(CAP_USD / WORST_USD);
    expect(affordable).toBeGreaterThan(0);
    expect(outcomes.filter((o) => o === 'failed')).toHaveLength(affordable);
    expect(outcomes.filter((o) => o === 'refused')).toHaveLength(50 - affordable);
    expect(failing.calls).toBe(affordable);
    expect(core.status().spentUsd).toBeLessThanOrEqual(CAP_USD);
    expect(core.status().spentUsd).toBeGreaterThan(CAP_USD - WORST_USD);
  });

  it('對 /chat 連續送會讓模型出錯的請求：很快就退回沒接模型的版本，帳上的錢不是 0', async () => {
    const failing = failingModel(new ModelError(500, 'server_error', 'x'));
    const { post, core } = setup({ model: failing, capUsd: 0.05 });
    const starts: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      const run = await post(turnInput('運費多少？'));
      const start = run.events.find((e) => e.type === 'turn-start');
      starts.push(start?.type === 'turn-start' ? start.mode : 'none');
    }
    expect(starts.at(-1)).toBe('offline');
    expect(failing.calls).toBeLessThan(20);
    expect(failing.calls).toBe(starts.filter((mode) => mode === 'live').length);
    expect(core.status().spentUsd).toBeGreaterThan(0);
    expect(core.status().spentUsd).toBeLessThanOrEqual(0.05);
  });
});

describe('讀者送出請求之後馬上斷線', () => {
  it('Worker 把這一輪交給 ctx.waitUntil：斷線之後結算照樣跑完，帳上有這一次的錢', async () => {
    const abort = new AbortController();
    let release: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => {
      release = resolve;
    });
    let finish: () => void = () => undefined;
    const slow: ModelClient = {
      invoke: async () => {
        release();
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return say(entryJson('小晴', '運費怎麼算？'));
      },
    };
    let calls = 0;
    const counting: ModelClient = {
      invoke: (r) => {
        calls += 1;
        return slow.invoke(r);
      },
    };
    const { request, chatInit, core, background } = setup({ model: counting });
    const response = await request('/chat', { ...chatInit(turnInput('運費多少？')), signal: abort.signal });
    await entered;
    // 讀者斷線：不再讀回應，連線也中止
    await response.body?.cancel();
    abort.abort();
    expect(background).toHaveLength(1);
    finish();
    await Promise.all(background);
    expect(core.status().reservedUsd).toBe(0);
    expect(core.status().spentUsd).toBeCloseTo(CALL_USD, 6);
    // 沒有人在聽了：進行中的那一次照實際結算，後面的步驟不再呼叫模型
    expect(calls).toBe(1);
  });

  it('連線沒有中止、只是不再讀回應：一樣停下後面的步驟', async () => {
    const model = shippingModel();
    const { request, chatInit, background } = setup({ model });
    const response = await request('/chat', chatInit(turnInput('運費多少？')));
    await response.body?.cancel();
    await Promise.all(background);
    expect(model.requests.length).toBeLessThan(3);
  });

  it('正常讀完的請求也交給 ctx.waitUntil，結果相同', async () => {
    const { post, background, core } = setup({ model: shippingModel() });
    const run = await post(turnInput('運費多少？'));
    await Promise.all(background);
    expect(background).toHaveLength(1);
    expect(run.answer).toMatchObject({ source: 'live' });
    expect(core.status().spentUsd).toBeCloseTo(3 * CALL_USD, 6);
  });
});
