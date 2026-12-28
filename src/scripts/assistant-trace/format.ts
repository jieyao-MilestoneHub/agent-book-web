/** 金額、秒數、token、比例的格式。純函式。 */
import { fill, type Strings } from './strings';

const trimZeros = (text: string, keep: number): string => {
  const [whole = '0', frac = ''] = text.split('.');
  let out = frac;
  while (out.length > keep && out.endsWith('0')) out = out.slice(0, -1);
  return `${whole}.${out}`;
};

/** 不帶 US$ 的金額：0.0031、0.0010、0.012、0.37、1.00。小數位數夠看得出差別。 */
export function usdNumber(usd: number): string {
  if (!(usd > 0)) return '0';
  if (usd >= 1) return usd.toFixed(2);
  if (usd < 0.00005) return trimZeros(usd.toFixed(6), 2);
  // 不到一分錢的金額固定寫四位小數，時間線上每一列才對得齊
  return usd < 0.01 ? usd.toFixed(4) : trimZeros(usd.toFixed(4), 2);
}

/** US$0.0031；不用錢寫 US$0。 */
export const usd = (value: number): string => `US$${usdNumber(value)}`;

/** 上限這類整數金額也寫兩位小數（1.00），跟旁邊的已用金額對齊。 */
export const usdCap = (value: number): string =>
  value > 0 && value < 1 ? usdNumber(value) : value.toFixed(2);

/** 秒數的數字：不到 1 秒寫兩位小數，1 秒以上寫一位。 */
export function secsNumber(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  return s < 1 ? s.toFixed(2) : s.toFixed(1);
}

export const secs = (S: Strings, ms: number): string => fill(S.unit.secs, { n: secsNumber(ms) });

/** 千分位。 */
export const count = (n: number): string => Math.round(n).toLocaleString('en-US');

export const millis = (S: Strings, ms: number): string => fill(S.unit.ms, { n: count(ms) });

/** 分數最多兩位小數。 */
export const score = (n: number): string => n.toFixed(2);

/** 一步佔這一輪的比例，0 到 1。 */
export function share(part: number, whole: number): number {
  if (!(whole > 0) || !(part > 0)) return 0;
  return Math.min(1, part / whole);
}

/** 花費列上的額度：只寫到分（US$0.37），細到小數四位的數字在額度檢查那一步。 */
export const usdCents = (value: number): string => `US$${value.toFixed(2)}`;

/** 兩個毫秒數的差，用秒寫到小數三位（0.008）。 */
export const secsDiff = (S: Strings, ms: number): string =>
  fill(S.unit.secs, { n: (Math.abs(ms) / 1000).toFixed(3) });

/** 百分比，四捨五入到整數。 */
export const percent = (part: number): string => String(Math.round(part * 100));
