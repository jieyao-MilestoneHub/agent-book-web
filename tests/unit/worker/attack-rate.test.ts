/**
 * 攻擊測試：一直打 /chat 想把額度用光（docs/assistant-security.md 的 R8）。
 *
 * 三層限流：每個 IP 每分鐘、全站每分鐘（記憶體），每個 IP 每天幾輪（落地）。
 * 落地的鍵是 HMAC-SHA256(IP, 當天的鹽)，儲存裡找不到 IP；換日時鹽和計數一起刪。
 */
import { describe, expect, it } from 'vitest';
import {
  admitRequest,
  admitTurn,
  createMemoryRateStore,
  ipKey,
  RateLimiter,
  SITE_REQUESTS_PER_MINUTE,
  TURNS_PER_IP_PER_DAY,
  type DailySalt,
  type RateStore,
} from '../../../worker/src/rate';
import { nextTaipeiMidnightMs } from '../../../worker/src/day';
import { lineOf } from '../../../worker/src/rate';
import { turnInput } from '../assistant/helpers';
import {
  NOON,
  pendingFromOwnMachine,
  RETURN_ASK,
  returnModel,
  setup,
  shippingModel,
  CLIENT_IP,
} from './helpers';

const IP = CLIENT_IP;
const OTHER_IP = '198.51.100.9';
const DAY_MS = 24 * 3600_000;
const ipOf = (i: number): string => `192.0.2.${i}`;

/** 記下儲存收到的每一個值，用來確認 IP 有沒有被寫進去。 */
const spied = (store: RateStore) => {
  const written: string[] = [];
  const spy: RateStore = {
    dailySalt: () => store.dailySalt(),
    startDay: (next) => {
      written.push(next.day, next.salt);
      store.startDay(next);
    },
    turns: (key) => store.turns(key),
    addTurn: (key) => {
      written.push(key);
      store.addTurn(key);
    },
  };
  return { spy, written };
};

const limiterWith = (options: { perIpPerMinute?: number } = {}) => {
  const clock = { t: NOON };
  const salts: string[] = [];
  const { spy, written } = spied(createMemoryRateStore());
  const limiter = new RateLimiter(spy, {
    perIpPerMinute: options.perIpPerMinute ?? 1000,
    // 全站那一層在自己的測試裡另外測
    sitePerMinute: 100_000,
    now: () => clock.t,
    newSalt: () => {
      const salt = `salt-${salts.length + 1}`;
      salts.push(salt);
      return salt;
    },
  });
  return { clock, limiter, store: spy, written, salts };
};

describe('每個 IP 每天的輪數', () => {
  it(`第 ${TURNS_PER_IP_PER_DAY} 輪可以，第 ${TURNS_PER_IP_PER_DAY + 1} 輪被擋；別的 IP 不受影響`, async () => {
    const { limiter } = limiterWith();
    const results = [];
    for (let i = 0; i < TURNS_PER_IP_PER_DAY + 1; i += 1) results.push(await admitTurn(limiter, IP));
    expect(results.slice(0, TURNS_PER_IP_PER_DAY).every(Boolean)).toBe(true);
    expect(results.at(-1)).toBe(false);
    expect(await admitTurn(limiter, OTHER_IP)).toBe(true);
  });

  it('被擋下之後等一分鐘、等一小時再來：同一天裡還是被擋', async () => {
    const { limiter, clock } = limiterWith();
    for (let i = 0; i < TURNS_PER_IP_PER_DAY; i += 1) await admitTurn(limiter, IP);
    clock.t += 60_000;
    expect(await admitTurn(limiter, IP)).toBe(false);
    clock.t += 3600_000;
    expect(await admitTurn(limiter, IP)).toBe(false);
  });

  it('台北時間換日：名額重新算，前一天的鹽和計數都不在儲存裡了', async () => {
    const { limiter, clock, store, salts } = limiterWith();
    for (let i = 0; i < TURNS_PER_IP_PER_DAY; i += 1) await admitTurn(limiter, IP);
    const yesterdayKey = await ipKey(IP, 'salt-1');
    expect(store.turns(yesterdayKey)).toBe(TURNS_PER_IP_PER_DAY);

    // 中午加 12 小時就是台北的隔天 00:00
    clock.t += DAY_MS / 2;
    expect(await admitTurn(limiter, IP)).toBe(true);
    expect(salts).toEqual(['salt-1', 'salt-2']);
    expect(store.dailySalt()).toEqual({ day: '2026-12-27', salt: 'salt-2' } satisfies DailySalt);
    expect(store.turns(yesterdayKey)).toBe(0);
    expect(store.turns(await ipKey(IP, 'salt-2'))).toBe(1);
  });

  it('換日前一毫秒還是同一天（邊界）', async () => {
    const { limiter, clock, salts } = limiterWith();
    await admitTurn(limiter, IP);
    clock.t += DAY_MS / 2 - 1;
    await admitTurn(limiter, IP);
    expect(salts).toEqual(['salt-1']);
  });

  it('鍵是用前一天的鹽算的（算到一半剛好換日）：這一次不放行，也不記', async () => {
    const { limiter, clock, store } = limiterWith();
    const { day, salt } = limiter.saltOfToday();
    const staleKey = await ipKey(IP, salt);
    clock.t += DAY_MS / 2;
    expect(limiter.startTurn(staleKey, day)).toBe(false);
    expect(store.turns(staleKey)).toBe(0);
  });

  it('儲存收到的值裡沒有 IP，也不是沒加鹽的雜湊；同一個 IP 兩天的鍵不一樣', async () => {
    const { limiter, clock, written } = limiterWith();
    await admitTurn(limiter, IP);
    clock.t += DAY_MS;
    await admitTurn(limiter, IP);
    const plainHash = Buffer.from(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(IP)),
    ).toString('hex');
    expect(written.join('\n')).not.toContain(IP);
    expect(written).not.toContain(plainHash);
    const keys = written.filter((value) => /^[0-9a-f]{64}$/.test(value));
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('沒有另外指定時，鹽是 32 個隨機位元組，每天不一樣', () => {
    const clock = { t: NOON };
    const store = createMemoryRateStore();
    const limiter = new RateLimiter(store, { perIpPerMinute: 10, now: () => clock.t });
    const first = limiter.saltOfToday().salt;
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(limiter.saltOfToday().salt).toBe(first);
    clock.t += DAY_MS;
    expect(limiter.saltOfToday().salt).not.toBe(first);
  });
});

describe('每分鐘的兩層', () => {
  it(`全站第 ${SITE_REQUESTS_PER_MINUTE} 次可以，第 ${SITE_REQUESTS_PER_MINUTE + 1} 次被擋，就算每一次都換 IP；過一分鐘恢復`, async () => {
    const clock = { t: NOON };
    const limiter = new RateLimiter(createMemoryRateStore(), { perIpPerMinute: 10, now: () => clock.t });
    const results = [];
    for (let i = 0; i < SITE_REQUESTS_PER_MINUTE + 1; i += 1)
      results.push(await admitRequest(limiter, ipOf(i)));
    expect(results.slice(0, SITE_REQUESTS_PER_MINUTE).every(Boolean)).toBe(true);
    expect(results.at(-1)).toBe(false);
    clock.t += 60_000;
    expect(await admitRequest(limiter, ipOf(0))).toBe(true);
  });

  it('同一個 IP 第 10 次可以，第 11 次被擋；別的 IP 不受影響', async () => {
    const { limiter } = limiterWith({ perIpPerMinute: 10 });
    const results = [];
    for (let i = 0; i < 11; i += 1) results.push(await admitRequest(limiter, IP));
    expect(results).toEqual([...Array.from({ length: 10 }, () => true), false]);
    expect(await admitRequest(limiter, OTHER_IP)).toBe(true);
  });
});

describe('一個 IP 不能替全站把名額用完', () => {
  it('同一個 IP 一分鐘送 200 次：被自己的上限擋掉的那些不佔全站的名額，別人照樣進得來', async () => {
    const limiter = new RateLimiter(createMemoryRateStore(), { perIpPerMinute: 10, now: () => NOON });
    for (let i = 0; i < 200; i += 1) await admitRequest(limiter, IP);
    const others = [];
    for (let i = 0; i < SITE_REQUESTS_PER_MINUTE - 10; i += 1)
      others.push(await admitRequest(limiter, ipOf(i)));
    expect(others.every(Boolean)).toBe(true);
    // 全站的 60 次這時才真的用完
    expect(await admitRequest(limiter, OTHER_IP)).toBe(false);
  });
});

describe('IPv6：同一條線路（/64）算同一個來源', () => {
  it('在自己的 /64 裡每次換一個位址：每天的輪數和每分鐘的次數都還是同一份', async () => {
    const { limiter } = limiterWith({ perIpPerMinute: 10 });
    const address = (i: number): string => `2001:db8:1:2::${(i + 1).toString(16)}`;
    const turns = [];
    for (let i = 0; i < TURNS_PER_IP_PER_DAY + 1; i += 1) turns.push(await admitTurn(limiter, address(i)));
    expect(turns.filter(Boolean)).toHaveLength(TURNS_PER_IP_PER_DAY);
    const requests = [];
    for (let i = 0; i < 11; i += 1) requests.push(await admitRequest(limiter, address(i)));
    expect(requests.filter(Boolean)).toHaveLength(10);
  });

  it.each([
    ['2001:db8:1:2::1', '2001:db8:1:2::/64'],
    ['2001:DB8:0001:0002:aaaa:bbbb:cccc:dddd', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['2001:db8:1:3::1', '2001:db8:1:3::/64'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['203.0.113.7', '203.0.113.7'],
    ['unknown', 'unknown'],
  ])('%s 算成 %s', (ip, line) => {
    expect(lineOf(ip)).toBe(line);
  });

  it('隔壁的 /64 是另一個來源', async () => {
    const { limiter } = limiterWith();
    for (let i = 0; i < TURNS_PER_IP_PER_DAY; i += 1) await admitTurn(limiter, '2001:db8:1:2::1');
    expect(await admitTurn(limiter, '2001:db8:1:3::1')).toBe(true);
  });
});

describe('換日時的清除不必等下一個讀者', () => {
  it('下一個台北午夜是哪一刻：中午的 12 小時後；剛好午夜時是 24 小時後（邊界）', () => {
    expect(nextTaipeiMidnightMs(NOON)).toBe(NOON + DAY_MS / 2);
    expect(nextTaipeiMidnightMs(NOON + DAY_MS / 2)).toBe(NOON + DAY_MS / 2 + DAY_MS);
    expect(nextTaipeiMidnightMs(NOON + DAY_MS / 2 - 1)).toBe(NOON + DAY_MS / 2);
  });

  it('鬧鐘在午夜叫醒帳本、沒有任何請求進來：前一天的鹽和計數就刪掉了', async () => {
    const { limiter, clock, store } = limiterWith();
    await admitTurn(limiter, IP);
    const yesterdayKey = await ipKey(IP, 'salt-1');
    clock.t = nextTaipeiMidnightMs(clock.t);
    limiter.saltOfToday();
    expect(store.turns(yesterdayKey)).toBe(0);
    expect(store.dailySalt()?.salt).not.toBe('salt-1');
  });
});

describe('Worker 的 /chat', () => {
  it(`同一個 IP 一天問到第 ${TURNS_PER_IP_PER_DAY + 1} 輪：回 429，這一次沒有呼叫模型；隔天又可以`, async () => {
    const model = shippingModel();
    const { post, clock } = setup({ model });
    for (let i = 0; i < TURNS_PER_IP_PER_DAY; i += 1) {
      expect((await post(turnInput('運費多少？'))).response.status).toBe(200);
      // 每分鐘那一層不是這裡要測的：每一輪隔兩分鐘
      clock.t += 120_000;
    }
    const before = model.requests.length;
    const over = await post(turnInput('運費多少？'));
    expect(over.response.status).toBe(429);
    expect(JSON.parse(over.text)).toEqual({ error: 'rate-limited' });
    expect(model.requests).toHaveLength(before);
    expect((await post(turnInput('運費多少？'), { 'cf-connecting-ip': OTHER_IP })).response.status).toBe(200);
    clock.t += DAY_MS;
    expect((await post(turnInput('運費多少？'))).response.status).toBe(200);
  });

  it('格式不對的請求（400）和沒接模型的 Worker 不佔每天的名額', async () => {
    const { post, clock, store } = setup({ model: shippingModel() });
    for (let i = 0; i < 3; i += 1) {
      expect((await post({ ...turnInput('運費多少？'), locale: 'ja' })).response.status).toBe(400);
      clock.t += 120_000;
    }
    const { salt } = store.dailySalt() ?? { salt: '' };
    expect(store.turns(await ipKey(IP, salt))).toBe(0);

    const unconfigured = setup({ model: null });
    await unconfigured.post(turnInput('運費多少？'));
    const saved = unconfigured.store.dailySalt() ?? { salt: '' };
    expect(unconfigured.store.turns(await ipKey(IP, saved.salt))).toBe(0);
  });

  it('簽章對不上的確認（Worker 不接）不佔每天的名額', async () => {
    const model = returnModel();
    const { post, store } = setup({ model });
    const forged = await pendingFromOwnMachine();
    const run = await post(turnInput('', forged, { confirm: { id: forged.pending.id, approved: true } }));
    expect(run.events).toEqual([{ type: 'fallback', reason: 'unsigned' }]);
    expect(model.requests).toEqual([]);
    const { salt } = store.dailySalt() ?? { salt: '' };
    expect(store.turns(await ipKey(IP, salt))).toBe(0);
  });

  it('回覆確認的那一次也算一輪：簽過的等確認重送不能不計數', async () => {
    const { post, store, clock } = setup({ model: returnModel() });
    const first = await post(turnInput(RETURN_ASK));
    const id = first.state?.pending?.id ?? '';
    clock.t += 120_000;
    const second = await post(turnInput('', first.state, { confirm: { id, approved: true } }));
    expect(second.answer).toBeDefined();
    const { salt } = store.dailySalt() ?? { salt: '' };
    expect(store.turns(await ipKey(IP, salt))).toBe(2);
  });
});
