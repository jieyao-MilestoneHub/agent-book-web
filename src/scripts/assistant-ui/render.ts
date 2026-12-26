/**
 * 視窗裡每一塊的 DOM：角色標籤、來源標籤、回答、紙、前往某一站的按鈕、確認框。
 * 一律用 h()（textContent），不拼 HTML。泡泡、紙、按鈕沿用 site.css 現有的 class。
 */
import type { AssistantLocale, Answer, Paper, Role, ToolCall } from '../../lib/assistant/types';
import { h } from '../dom';
import { fill, stationHref, type Strings } from './strings';

const SVG = 'http://www.w3.org/2000/svg';
const ICONS = {
  /** 對話泡泡：晴衣選物客服小晴。 */
  shop: 'M4 5h16v11H10l-6 4z',
  /** 攤開的書：本書導覽。 */
  guide:
    'M12 7c-2.5-1.5-5.5-1.5-8 0v12c2.5-1.5 5.5-1.5 8 0 2.5-1.5 5.5-1.5 8 0V7c-2.5-1.5-5.5-1.5-8 0zm0 0v12',
  close: 'M6 6l12 12M18 6L6 18',
} as const;

export function icon(name: keyof typeof ICONS): SVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linejoin': 'round',
    'stroke-linecap': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  }))
    svg.setAttribute(k, v);
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

export interface RenderContext {
  locale: AssistantLocale;
  s: Strings;
  stations: Map<number, { name: string; playable: boolean }>;
}

/**
 * 原文的語言跟頁面不同時，寫到元素上。事件有給 lang 就照它；
 * 英文頁上出現中文而事件沒標，就標成繁體中文（書的原文）。
 */
const langOf = (ctx: RenderContext, text: string, lang?: string): string | undefined =>
  lang ?? (ctx.locale === 'en' && /[\u3400-\u9fff]/.test(text) ? 'zh-Hant' : undefined);

/** 角色標籤：圖示加文字。 */
export const roleTag = (ctx: RenderContext, role: Role): HTMLElement =>
  h('span', { class: 'aq-role', 'data-role': role }, icon(role), ctx.s.roles[role]);

const sourceTag = (ctx: RenderContext, answer: Answer): HTMLElement =>
  h(
    'span',
    { class: 'aq-source', 'data-source': answer.source },
    answer.source === 'live' && answer.model
      ? fill(ctx.s.source.liveModel, { model: answer.model })
      : ctx.s.source[answer.source],
  );

/** 回答上方那一行：誰回答的、這段文字從哪裡來。 */
export const metaLine = (ctx: RenderContext, role: Role, source: HTMLElement): HTMLElement =>
  h('p', { class: 'aq-meta' }, roleTag(ctx, role), source);

/** 一張紙：跟站內透視窗那張紙同一個樣式，一段文件或一次工具回傳各一行。 */
const paper = (ctx: RenderContext, papers: Paper[]): HTMLElement =>
  h(
    'ol',
    { class: 'paper' },
    papers.map((p) =>
      h(
        'li',
        {},
        h(
          'div',
          { class: 'line' },
          h('span', { class: 'line__side' }, h('span', { class: 'line__tag' }, ctx.s.paper[p.kind])),
          h(
            'span',
            { class: 'line__body', lang: langOf(ctx, p.title + p.text, p.lang) },
            h('span', { class: 'line__name' }, p.title),
            p.text,
          ),
        ),
      ),
    ),
  );

/** 回答的內容：標籤、泡泡（有話才畫）、紙、前往某一站的按鈕。 */
export function answerNodes(ctx: RenderContext, answer: Answer): HTMLElement[] {
  const out = [metaLine(ctx, answer.role, sourceTag(ctx, answer))];
  if (answer.text)
    out.push(
      h('p', { class: 'bubble bubble--out', lang: langOf(ctx, answer.text, answer.lang) }, answer.text),
    );
  if (answer.papers.length) out.push(paper(ctx, answer.papers));
  const actions = answer.actions.map((a) => {
    const station = ctx.stations.get(a.num);
    const values = { n: a.num, name: station?.name ?? '' };
    return station?.playable
      ? h(
          'a',
          { class: 'btn btn--small aq-go', href: stationHref(ctx.locale, a.num) },
          fill(ctx.s.station.open, values),
        )
      : h('p', { class: 'aq-note' }, fill(ctx.s.station.closed, values));
  });
  if (actions.length) out.push(h('div', { class: 'aq-actions' }, actions));
  return out;
}

/** 一個會改資料的呼叫，寫成讀者看得懂的一行，例如「建立退貨單：訂單 QY2611110146、品項 鞋子」。 */
function callLine(ctx: RenderContext, call: ToolCall): HTMLElement {
  const c = ctx.s.confirm;
  const tools: Record<string, string> = c.tools;
  const args: Record<string, string> = c.args;
  const parts: (Node | string)[] = [];
  Object.entries(call.args).forEach(([key, value], i) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    if (i > 0) parts.push(c.sep);
    parts.push(
      args[key] ? `${args[key]} ` : h('code', { class: 'mono' }, `${key} `),
      h('span', { class: 'aq-value', lang: langOf(ctx, text) }, text),
    );
  });
  return h(
    'li',
    {},
    h('strong', {}, tools[call.name] ?? h('code', { class: 'mono' }, call.name)),
    parts.length ? c.colon : '',
    ...parts,
  );
}

export interface ConfirmBox {
  el: HTMLElement;
  yes: HTMLButtonElement | null;
  no: HTMLButtonElement | null;
  /** 讀者按了之後：按鈕換成一行「你按了…」。 */
  decide(approved: boolean): void;
}

/** 確認框：列出會改什麼，兩顆按鈕；decision 已經有值（還原時）就只寫讀者當時按了哪一顆。 */
export function confirmBox(ctx: RenderContext, calls: ToolCall[], decision?: boolean): ConfirmBox {
  const c = ctx.s.confirm;
  const said = (approved: boolean) => h('p', { class: 'aq-decided' }, approved ? c.saidYes : c.saidNo);
  const list = h(
    'ul',
    { class: 'aq-confirm__list' },
    calls.map((call) => callLine(ctx, call)),
  );
  const el = h('div', { class: 'aq-confirm' }, h('p', { class: 'aq-confirm__title' }, c.title), list);
  if (decision !== undefined) {
    el.append(said(decision));
    return { el, yes: null, no: null, decide: () => {} };
  }
  const yes = h(
    'button',
    { type: 'button', class: 'btn btn--small', 'data-assistant-confirm': 'yes' },
    c.yes,
  );
  const no = h(
    'button',
    { type: 'button', class: 'btn btn--quiet btn--small', 'data-assistant-confirm': 'no' },
    c.no,
  );
  const actions = h('div', { class: 'aq-actions' }, yes, no);
  el.append(actions);
  return { el, yes, no, decide: (approved) => actions.replaceWith(said(approved)) };
}
