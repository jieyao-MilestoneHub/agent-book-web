/**
 * 日期和 Python 的字串格式。工具回傳的文字要跟書的 Python（ch_06/code/shop.py）逐字相同，
 * 所以 f-string、json.dumps 的寫法照著做一份；日期一律用 ISO 字串算，不碰時區。
 * 訂單（orders.ts）、後台（backoffice.ts）和工具的執行（shop.ts）都從這裡拿。
 */

// ---------- 日期（一律用 ISO 字串，避免時區） ----------
const DAY = 86_400_000;
const utc = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
export const addDays = (iso: string, days: number): string =>
  new Date(utc(iso) + days * DAY).toISOString().slice(0, 10);
/** 週一是 0，週日是 6（同 Python 的 date.weekday()）。 */
export const weekday = (iso: string): number => (new Date(utc(iso)).getUTCDay() + 6) % 7;
export const zhDate = (iso: string): string => `${Number(iso.slice(5, 7))} 月 ${Number(iso.slice(8, 10))} 日`;
/** 到貨隔天算第 1 天，第 7 天是最後一天。 */
export const returnDeadline = (delivered: string): string => addDays(delivered, 7);

// ---------- Python 的字串格式（工具回傳要逐字相同） ----------
/** f"{n:,}" */
export const comma = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** f"{value}"：None、True、False 照 Python 的寫法。 */
export const pyStr = (value: unknown): string =>
  value === undefined || value === null
    ? 'None'
    : value === true
      ? 'True'
      : value === false
        ? 'False'
        : typeof value === 'string'
          ? value
          : typeof value === 'number'
            ? String(value)
            : pyJson(value);
/** json.dumps(value, ensure_ascii=False)：分隔是「, 」和「: 」。 */
export const pyJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(pyJson).join(', ')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${JSON.stringify(k)}: ${pyJson(v)}`)
      .join(', ')}}`;
  return value === undefined ? 'null' : JSON.stringify(value);
};
/** 模型填的參數不是字串就當成空的。 */
export const text = (value: unknown): string => (typeof value === 'string' ? value : '');
