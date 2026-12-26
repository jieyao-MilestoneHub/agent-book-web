/**
 * 視窗的字串：第一次打開時才依語系載入，每個語系各自一包。
 * 型別照繁中原稿；簡中或英文少一個鍵，astro check 會擋下來。
 */
import type hant from '../../content/zh-hant/assistant.json';
import type { AssistantLocale } from '../../lib/assistant/types';

export type Strings = (typeof hant)['panel'];

interface StationInfo {
  num: number;
  name: string;
  playable: boolean;
}

const PANEL: Record<AssistantLocale, () => Promise<{ default: { panel: Strings } }>> = {
  'zh-hant': () => import('../../content/zh-hant/assistant.json'),
  'zh-hans': () => import('../../content/zh-hans/assistant.json'),
  en: () => import('../../content/en/assistant.json'),
};
const STATIONS: Record<AssistantLocale, () => Promise<{ default: { stations: StationInfo[] } }>> = {
  'zh-hant': () => import('../../content/zh-hant/stations.json'),
  'zh-hans': () => import('../../content/zh-hans/stations.json'),
  en: () => import('../../content/en/stations.json'),
};
/** 跟 src/lib/i18n.ts 的 LOCALE_INFO 同一組前綴；那個檔案會帶進全部內容，瀏覽器這邊不載入它。 */
const PREFIX: Record<AssistantLocale, string> = { 'zh-hant': '', 'zh-hans': 'zh-hans/', en: 'en/' };

export const loadStrings = async (locale: AssistantLocale): Promise<Strings> =>
  (await PANEL[locale]()).default.panel;

/** 站名與是否開放：回答裡有「前往第 N 站」時才需要。 */
export const loadStations = async (locale: AssistantLocale): Promise<Map<number, StationInfo>> =>
  new Map((await STATIONS[locale]()).default.stations.map((s) => [s.num, s]));

const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');

export const stationHref = (locale: AssistantLocale, num: number): string =>
  `${base}${PREFIX[locale]}stations/${String(num).padStart(2, '0')}/`;

/** 「{n}」這類佔位換成值。 */
export const fill = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? `{${key}}`));
