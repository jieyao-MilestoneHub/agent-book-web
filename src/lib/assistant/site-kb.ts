/**
 * 本書導覽的兩個工具：search_site 查網站自己的內容，open_station 在回答下方附一顆前往某一站的按鈕。
 * 知識的來源是 assistant-kb.json 的 site 段（整理自 stations.json、ui.json、README）加上審過的 faq.json。
 */
import type { Knowledge } from './kb';
import type { AnswerAction, ToolDef } from './types';

export const GUIDE_TOOLS = new Set(['search_site', 'open_station']);

/** 模型看得到的工具定義。 */
export const guideToolDefs = (): ToolDef[] => [
  {
    type: 'function',
    function: {
      name: 'search_site',
      description:
        '查網站內容：用一句話在《Agent 理解地圖》互動網站的內容裡找最相關的兩段（九站在學什麼、怎麼玩、進度、出版與購買、這個客服怎麼運作）。不確定時先查。',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: '要找的內容，例如「哪一站在講找資料」' } },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'open_station',
      description:
        '附上前往某一站的按鈕：讀者問到某一站的內容時呼叫。回答下方會出現一顆前往那一站的按鈕，讀者自己按了才會前往，不會自動跳頁。',
      parameters: {
        type: 'object',
        properties: { station: { type: 'integer', description: '第幾站，1 到 9' } },
        required: ['station'],
        additionalProperties: false,
      },
    },
  },
];

const fill = (template: string, n: number): string => template.replace('{n}', String(n));

/** 執行導覽的工具。回傳的文字是頁面的語言（來自該語系的 assistant-kb.json）。 */
export function runSiteTool(
  name: string,
  args: Record<string, unknown>,
  knowledge: Knowledge,
): { result: string; action?: AnswerAction } {
  const { kb, site, siteFragments } = knowledge;
  if (name === 'search_site') {
    const found = site.top(typeof args.query === 'string' ? args.query : '');
    return { result: found.length ? found.map((f) => `【${f.name}】${f.text}`).join('\n') : kb.tool.nothing };
  }
  const num = Number(args.station);
  const target = siteFragments.find((f) => f.station === num);
  if (!target) return { result: kb.tool.unknown };
  if (target.soon) return { result: fill(kb.tool.soon, num) };
  return { result: fill(kb.tool.opened, num), action: { type: 'open-station', num } };
}
