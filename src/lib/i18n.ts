import { practiceSchema, stationSchema, stationsSchema, uiSchema } from './schema';
import type { PracticeContent, StationContent, StationsContent, Ui } from './schema';

import hantUi from '../content/zh-hant/ui.json';
import hantStations from '../content/zh-hant/stations.json';
import hansUi from '../content/zh-hans/ui.json';
import hansStations from '../content/zh-hans/stations.json';
import enUi from '../content/en/ui.json';
import enStations from '../content/en/stations.json';
import hantPractice from '../content/zh-hant/practice.json';
import hansPractice from '../content/zh-hans/practice.json';
import enPractice from '../content/en/practice.json';

/** 每一站的關卡資料：src/content/<語系>/station-0N.json，有檔案就載入。 */
const STATION_FILES = import.meta.glob<{ default: unknown }>('../content/*/station-*.json', { eager: true });

export const LOCALES = ['zh-hant', 'zh-hans', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'zh-hant';

/** 每個語系的 BCP 47 標籤、網址前綴與切換器上的名稱（名稱用該語系自己的寫法）。 */
export const LOCALE_INFO: Record<Locale, { lang: string; prefix: string; label: string }> = {
  'zh-hant': { lang: 'zh-Hant', prefix: '', label: '繁體中文' },
  'zh-hans': { lang: 'zh-Hans', prefix: '/zh-hans', label: '简体中文' },
  en: { lang: 'en', prefix: '/en', label: 'English' },
};

type Bundle = {
  ui: Ui;
  stations: StationsContent;
  station: Record<number, StationContent>;
  practice: PracticeContent;
};

const stationsOf = (locale: string): Record<number, StationContent> => {
  const out: Record<number, StationContent> = {};
  for (const [path, mod] of Object.entries(STATION_FILES)) {
    const m = path.match(/content\/([^/]+)\/station-(\d+)\.json$/);
    if (!m || m[1] !== locale) continue;
    try {
      out[Number(m[2])] = stationSchema.parse(mod.default);
    } catch (e) {
      throw new Error(`${path} 的資料不符合格式：${String(e)}`, { cause: e });
    }
  }
  return out;
};

// 建置時就驗證，資料有錯會直接讓 build 失敗，不會上線壞掉的頁面。
const bundle = (locale: Locale, ui: unknown, stations: unknown, practice: unknown): Bundle => ({
  ui: uiSchema.parse(ui),
  stations: stationsSchema.parse(stations),
  station: stationsOf(locale),
  practice: practiceSchema.parse(practice),
});

const CONTENT: Record<Locale, Bundle> = {
  'zh-hant': bundle('zh-hant', hantUi, hantStations, hantPractice),
  'zh-hans': bundle('zh-hans', hansUi, hansStations, hansPractice),
  en: bundle('en', enUi, enStations, enPractice),
};

export const content = (locale: Locale): Bundle => CONTENT[locale];

/** 只有內容齊全的站才會產生站內頁和站卡頁。 */
export const playableStations = (locale: Locale = DEFAULT_LOCALE): number[] =>
  CONTENT[locale].stations.stations
    .filter((s) => s.playable && CONTENT[locale].station[s.num])
    .map((s) => s.num);

/** 「{n}」這類佔位換成值。 */
export const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? `{${key}}`));

export const pad = (n: number): string => String(n).padStart(2, '0');

const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/$/, '');

/** 站內連結。path 以 / 開頭，例如 '/stations/02/'。 */
export const href = (locale: Locale, path = '/'): string => `${base}${LOCALE_INFO[locale].prefix}${path}`;

export const stationPath = (num: number): string => `/stations/${pad(num)}/`;
export const cardPath = (num: number): string => `/stations/${pad(num)}/card/`;

/** 中文標題只在「、」「，」之後換行，不把詞切開。 */
export const phrases = (line: string): string[] => line.split(/(?<=[、，])/);

/** 放進 <script type="application/json"> 的 JSON：把角括號轉義，避免提早結束標籤。 */
export const safeJson = (value: unknown): string => JSON.stringify(value).replace(/</g, '\\u003c');
