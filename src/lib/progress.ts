/**
 * 讀者進度，存在瀏覽器的 localStorage。
 * 不存任何個人資料：只有過了哪幾關、哪一站走完、解鎖了哪些新詞。
 * 資料有版本號；讀到壞掉或看不懂的資料就當作從頭開始，不讓頁面出錯。
 */
import type { StationMeta } from './schema';

export const STORAGE_KEY = 'agentmap:progress';
export const VERSION = 1;

export interface Progress {
  v: typeof VERSION;
  /** 站號（兩位數字串）→ 已過關的關卡（從 1 開始）。 */
  levels: Record<string, number[]>;
  /** 站號 → 走完的時間（ISO 8601）。 */
  done: Record<string, string>;
  /** 解鎖的新詞，記成「站號-關號」，顯示時再依語系查文字。 */
  terms: string[];
}

/** done 走過、now 建議的下一站、open 已開放但還沒走、soon 製作中。 */
export type StationStatus = 'done' | 'now' | 'open' | 'soon';

export const empty = (): Progress => ({ v: VERSION, levels: {}, done: {}, terms: [] });

const isStringArray = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every((i) => typeof i === 'string');
const isRecord = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);

export function parse(raw: string | null): Progress {
  if (!raw) return empty();
  try {
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data) || data.v !== VERSION) return empty();
    const p = empty();
    if (isRecord(data.levels))
      for (const [k, v] of Object.entries(data.levels))
        if (Array.isArray(v))
          p.levels[k] = v.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= 3);
    if (isRecord(data.done))
      for (const [k, v] of Object.entries(data.done)) if (typeof v === 'string') p.done[k] = v;
    if (isStringArray(data.terms)) p.terms = [...new Set(data.terms)];
    return p;
  } catch {
    return empty();
  }
}

const key = (station: number) => String(station).padStart(2, '0');

export function markLevel(p: Progress, station: number, level: number): Progress {
  const have = p.levels[key(station)] ?? [];
  if (have.includes(level)) return p;
  return { ...p, levels: { ...p.levels, [key(station)]: [...have, level].sort() } };
}

export function markDone(p: Progress, station: number, at: Date = new Date()): Progress {
  if (p.done[key(station)]) return p;
  return { ...p, done: { ...p.done, [key(station)]: at.toISOString() } };
}

/** 新詞的編號：一關的第一個詞是「站號-關號」，第二個以後加上「-序號」。 */
export const termId = (station: number, level: number, index = 0): string =>
  index === 0 ? `${key(station)}-${level}` : `${key(station)}-${level}-${index + 1}`;

export function addTerm(p: Progress, station: number, level: number, index = 0): Progress {
  const id = termId(station, level, index);
  return p.terms.includes(id) ? p : { ...p, terms: [...p.terms, id] };
}

export const levelsDone = (p: Progress, station: number): number[] => p.levels[key(station)] ?? [];
export const isDone = (p: Progress, station: number): boolean => Boolean(p.done[key(station)]);

/**
 * 每一站的狀態：走完的是 done；第一個開放、還沒走完的是 now；
 * 其他開放的站是 open；還沒開放的是 soon（製作中）。
 */
export function statuses(
  p: Progress,
  stations: Pick<StationMeta, 'num' | 'playable'>[],
): Record<number, StationStatus> {
  const out: Record<number, StationStatus> = {};
  let nowTaken = false;
  for (const s of stations) {
    if (isDone(p, s.num)) out[s.num] = 'done';
    else if (s.playable && !nowTaken) {
      out[s.num] = 'now';
      nowTaken = true;
    } else out[s.num] = s.playable ? 'open' : 'soon';
  }
  return out;
}

/** 讀寫 localStorage；瀏覽器擋掉儲存（無痕模式、權限）時安靜退回空進度。 */
export function load(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): Progress {
  try {
    return parse(storage?.getItem(STORAGE_KEY) ?? null);
  } catch {
    return empty();
  }
}

export function save(
  p: Progress,
  storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage,
): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    /* 存不了就算了，這一頁照樣能玩 */
  }
}
