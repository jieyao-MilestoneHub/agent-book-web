/**
 * 一天從哪裡換到哪裡。每日花費上限（ledger.ts）和每個 IP 每天的輪數（rate.ts）都照台北時間換日，
 * 兩邊用同一個函式，才不會一個過了午夜、另一個還沒。
 */

const TAIPEI_OFFSET_MS = 8 * 3600_000;
const DAY_MS = 24 * 3600_000;

/** 台北的日期（UTC+8，沒有日光節約時間），寫成 2026-12-26。 */
export const taipeiDay = (ms: number): string => new Date(ms + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);

/** 下一次台北午夜是哪一刻（毫秒）。剛好在午夜上，回的是明天的午夜。 */
export const nextTaipeiMidnightMs = (ms: number): number =>
  (Math.floor((ms + TAIPEI_OFFSET_MS) / DAY_MS) + 1) * DAY_MS - TAIPEI_OFFSET_MS;
