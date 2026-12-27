/**
 * 三層限流（docs/assistant-security.md 的 R8）：每個 IP 每分鐘幾次、全站每分鐘幾次、每個 IP 每天幾輪。
 *
 * 前兩層只放記憶體，Durable Object 被回收就歸零，最多多放行一分鐘的量。
 * 第三層要跨過回收，所以落地；但不能把 IP 存下來（R15）。存的是 HMAC-SHA256(IP, 當天的鹽)：
 * 鹽每天隨機產生、只存在帳本裡，台北時間換日時連同前一天的計數一起刪。
 * 鹽刪掉之後，前一天的鍵就算有人留著，也算不回是哪個 IP；同一個 IP 在不同天的鍵也對不起來。
 *
 * RateLimiter 的方法都是同步的，跟 LedgerCore 一樣不會被插隊。HMAC 是非同步的，放在外面那一層
 * （admitRequest、admitTurn）：先拿今天的鹽，算出鍵，再回來計數。
 */
import { taipeiDay } from './day';
import { hmacKey, toHex } from './sign';

/** 全站一分鐘最多幾次請求。 */
export const SITE_REQUESTS_PER_MINUTE = 60;
/** 同一個 IP 一天（台北時間）最多幾輪。 */
export const TURNS_PER_IP_PER_DAY = 40;
const WINDOW_MS = 60_000;
/** 鹽的長度（位元組）。 */
const SALT_BYTES = 32;

/** 今天的鹽和它是哪一天的。 */
export interface DailySalt {
  day: string;
  salt: string;
}

/** 限流要落地的東西：一份鹽，和每個鍵今天跑了幾輪。 */
export interface RateStore {
  /** 存著的鹽；還沒有就是 undefined。 */
  dailySalt(): DailySalt | undefined;
  /** 換日：刪掉舊的鹽和全部的計數，存新的鹽。 */
  startDay(next: DailySalt): void;
  /** 這個鍵今天跑了幾輪。 */
  turns(key: string): number;
  addTurn(key: string): void;
}

export interface RateOptions {
  perIpPerMinute: number;
  sitePerMinute?: number;
  now?: () => number;
  /** 產生新的鹽。要猜不到：猜得到鹽的人可以從鍵試出 IP。 */
  newSalt?: () => string;
}

const randomSalt = (): string => toHex(crypto.getRandomValues(new Uint8Array(SALT_BYTES)).buffer);

/** 一分鐘的視窗裡來了幾次。 */
interface Hits {
  from: number;
  count: number;
}

export class RateLimiter {
  /** 每個鍵這一分鐘來了幾次。只放記憶體。 */
  private readonly perIp = new Map<string, Hits>();
  /** 全站這一分鐘來了幾次。只放記憶體。 */
  private site: Hits = { from: 0, count: 0 };

  constructor(
    private readonly store: RateStore,
    private readonly options: RateOptions,
  ) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** 今天的鹽。存著的是前一天的（或還沒有），就換一份新的，舊的鹽和計數一起刪掉。 */
  saltOfToday(): DailySalt {
    const day = taipeiDay(this.now());
    const saved = this.store.dailySalt();
    if (saved?.day === day) return saved;
    const next = { day, salt: (this.options.newSalt ?? randomSalt)() };
    this.store.startDay(next);
    return next;
  }

  /**
   * 這一分鐘還能不能再來一次。先看這個鍵自己的上限，過了才算進全站的次數：
   * 被自己的上限擋掉的請求不佔全站的名額，不然一個 IP 一直送就能讓所有人都進不來。
   */
  allowRequest(key: string): boolean {
    const now = this.now();
    for (const [k, hits] of this.perIp) if (now - hits.from >= WINDOW_MS) this.perIp.delete(k);
    if (now - this.site.from >= WINDOW_MS) this.site = { from: now, count: 0 };
    const mine = this.perIp.get(key) ?? { from: now, count: 0 };
    mine.count += 1;
    this.perIp.set(key, mine);
    if (mine.count > this.options.perIpPerMinute) return false;
    this.site.count += 1;
    return this.site.count <= (this.options.sitePerMinute ?? SITE_REQUESTS_PER_MINUTE);
  }

  /**
   * 這個鍵今天還能不能再跑一輪；可以就記一輪。
   * saltDay 是算這個鍵時用的鹽是哪一天的：算的時候剛好換日，鍵就是用舊鹽算的，這一次不放行。
   */
  startTurn(key: string, saltDay: string): boolean {
    if (saltDay !== this.saltOfToday().day) return false;
    if (this.store.turns(key) >= TURNS_PER_IP_PER_DAY) return false;
    this.store.addTurn(key);
    return true;
  }
}

/**
 * 限流認的是哪一條線路。IPv4 就是整個位址；IPv6 的一條線路通常拿到一整個 /64，
 * 在裡面換位址不用成本，所以只看前 64 位元，寫成「2001:db8:1:2::/64」。
 */
export const lineOf = (ip: string): string => {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return mapped;
  if (!ip.includes(':')) return ip;
  // 「::」代表中間省略的 0，先補回來才數得到第四組
  const [head = '', tail = ''] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const omitted = ip.includes('::') ? Math.max(0, 8 - left.length - right.length) : 0;
  const groups = [...left, ...Array.from({ length: omitted }, () => '0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
};

/** 一條線路今天的鍵：HMAC-SHA256(線路, 當天的鹽)，十六進位。 */
export const ipKey = async (ip: string, salt: string): Promise<string> =>
  toHex(await crypto.subtle.sign('HMAC', await hmacKey(salt, 'sign'), new TextEncoder().encode(lineOf(ip))));

/** 這個 IP 這一分鐘還能不能再來一次。 */
export const admitRequest = async (limiter: RateLimiter, ip: string): Promise<boolean> =>
  limiter.allowRequest(await ipKey(ip, limiter.saltOfToday().salt));

/** 這個 IP 今天還能不能再跑一輪；可以就記一輪。 */
export const admitTurn = async (limiter: RateLimiter, ip: string): Promise<boolean> => {
  const { day, salt } = limiter.saltOfToday();
  return limiter.startTurn(await ipKey(ip, salt), day);
};

/** 記憶體版的儲存：測試用。 */
export const createMemoryRateStore = (): RateStore => {
  let saved: DailySalt | undefined;
  const turns = new Map<string, number>();
  return {
    dailySalt: () => saved,
    startDay: (next) => {
      turns.clear();
      saved = next;
    },
    turns: (key) => turns.get(key) ?? 0,
    addTurn: (key) => void turns.set(key, (turns.get(key) ?? 0) + 1),
  };
};
