/**
 * 收據列（第 0 層）上的標籤：這一輪參考了哪些文件、用了哪些工具。一行放不下就把後面的收成「+N」；
 * 點一顆標籤，就地展開它的內容：文件的原文、名次、出處，或工具的參數與回傳。
 * 有哪些標籤、一行放得下幾顆的算法在 chips.ts（純函式）；這裡量元素的寬度、畫出來、記住哪一顆開著。
 */
import type { TraceStep } from '../../lib/assistant/types';
import { h } from '../dom';
import { collectRefs, docOf, fitCount, pillWidthPx, splitName, type Ref } from './chips';
import { toolLabel } from './describe';
import { score } from './format';
import { fill, fillParts, type Strings } from './strings';
import type { Page, RawKit } from './view-raw';

/** 點了「+N」：展開的那一段列出全部標籤。跟任何一顆標籤的 key 都不會相同。 */
const ALL = 'all';

/** 全站那張紙上的一行：左邊的小標（tag）、右邊的原文（body）。 */
function line(
  kit: RawKit,
  row: { tag: string; body: (Node | string)[]; lang?: string | undefined },
): HTMLElement {
  const { tag, body, lang } = row;
  const text = body.map((b) => (typeof b === 'string' ? b : b.textContent)).join('');
  return h(
    'li',
    {},
    h(
      'div',
      { class: 'line' },
      h('span', { class: 'line__side' }, h('span', { class: 'line__tag' }, tag)),
      h('span', { class: 'line__body', 'data-at-raw': '', lang: kit.langOf(text, lang) }, body),
    ),
  );
}

/** 文件標籤點開：一字不差的原文、名次和分數、出自哪一份文件。 */
function docDetail({ S, kit }: Page, ref: Extract<Ref, { type: 'doc' }>): HTMLElement[] {
  const p = ref.passage;
  return [
    h(
      'ol',
      { class: 'paper', 'data-at-paper': 'doc' },
      line(kit, {
        tag: S.ref.kbTag[p.kb],
        body: [h('span', { class: 'line__name' }, p.name), p.text],
        lang: p.lang,
      }),
    ),
    h(
      'p',
      { class: 'at-ref__meta', 'data-at-meta': '' },
      h('span', { class: 'at-n' }, fill(S.ref.rank, { rank: p.rank, score: score(p.score) })),
      S.unit.comma,
      ...kit.renderParts(
        fillParts(S.ref.from, { doc: [{ raw: docOf(p.name), ...(p.lang ? { lang: p.lang } : {}) }] }),
      ),
    ),
    h('p', { class: 'at-ref__note' }, S.ref.inContext),
  ];
}

/** 工具標籤點開：每一次呼叫的參數和回傳原文。 */
function toolDetail({ S, kit }: Page, ref: Extract<Ref, { type: 'tool' }>): HTMLElement[] {
  const tool = toolLabel(S, ref.name);
  return [
    h(
      'p',
      { class: 'at-ref__name' },
      tool.known ? tool.text : null,
      tool.known ? ' ' : null,
      kit.raw(ref.name, undefined, 'mono at-ref__code'),
    ),
    h(
      'ol',
      { class: 'paper', 'data-at-paper': 'tool' },
      ref.steps.flatMap((step) => [
        line(kit, {
          tag: S.ref.args,
          body: [h('span', { class: 'mono' }, JSON.stringify(step.data.call.args))],
        }),
        line(kit, { tag: S.ref.result, body: [step.data.result] }),
      ]),
    ),
    h('p', { class: 'at-ref__note' }, S.ref.toolBy),
  ];
}

/** 標籤上的字。文件名和小標分兩段：放不下時先截文件名，小標那一半留著。 */
function chipLabel({ S, kit }: Page, ref: Ref): HTMLElement {
  if (ref.type === 'doc') {
    const { name, lang } = ref.passage;
    const { doc, sep, title } = splitName(name);
    return h(
      'span',
      { class: 'at-chip__pill', 'data-at-raw': '', lang: kit.langOf(name, lang), title: name },
      doc ? h('span', { class: 'at-chip__doc' }, doc) : null,
      h('span', { class: 'at-chip__sec' }, `${sep}${title}`),
    );
  }
  const tool = toolLabel(S, ref.name);
  const text =
    ref.steps.length > 1 ? fill(S.receipt.repeat, { label: tool.text, n: ref.steps.length }) : tool.text;
  return h(
    'span',
    { class: tool.known ? 'at-chip__pill' : 'at-chip__pill mono', 'data-at-raw': tool.known ? null : '' },
    text,
  );
}

/** 收據列上的那一排標籤（list）和點開後就地展開的那一段（detail）。 */
export class Chips {
  readonly list = h('ul', { class: 'at__chips' });
  readonly detail: HTMLElement;
  private refs: Ref[] = [];
  /** 目前畫出來的是哪些標籤；沒變就不重畫，開著的那一段才不會閃。 */
  private refKeys = '';
  /** 開著的那一顆的 key；ALL 是「+N」；null 是都沒開。 */
  private selected: string | null = null;

  private readonly page: Page;
  private readonly S: Strings;
  private readonly showLead: (shown: boolean) => void;

  /** showLead：這一行放不放得下「參考了」那幾個字，由透視窗寫到自己的屬性上。 */
  constructor(page: Page, detailId: string, showLead: (shown: boolean) => void) {
    this.page = page;
    this.S = page.S;
    this.showLead = showLead;
    this.detail = h('div', { class: 'at__ref', id: detailId, hidden: true });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this.fit()).observe(this.list);
  }

  /** 照目前的步驟更新標籤，回傳有幾顆。 */
  update(steps: readonly TraceStep[]): number {
    this.refs = collectRefs(steps);
    const keys = this.refs.map((r) => (r.type === 'tool' ? `${r.key}×${r.steps.length}` : r.key)).join('|');
    if (keys !== this.refKeys) {
      this.refKeys = keys;
      this.build();
    }
    this.list.hidden = this.refs.length === 0;
    return this.refs.length;
  }

  /**
   * 空間先給文件標籤：全部放得下，才把「參考了」三個字也擺出來；放不下就把後面的收成「+N」。
   * 第一顆一定留著，而且要讀得到完整名稱。
   */
  fit(): void {
    const items = [...this.list.children] as HTMLElement[];
    const more = items.pop();
    if (!more || items.length === 0) return;
    this.showLead(true);
    let shown = this.measure(items, more);
    if (shown < items.length) {
      this.showLead(false);
      shown = this.measure(items, more);
    }
    items.forEach((li, i) => (li.hidden = i >= shown));
    more.hidden = shown >= items.length;
    const pill = more.querySelector('.at-chip__pill');
    if (pill) pill.textContent = fill(this.S.receipt.more, { n: items.length - shown });
  }

  private chipButton(ref: Ref): HTMLButtonElement {
    const button = h(
      'button',
      {
        type: 'button',
        class: 'at-chip',
        'data-at-chip': ref.type,
        'data-key': ref.key,
        'aria-expanded': String(this.selected === ref.key),
        'aria-controls': this.detail.id,
      },
      chipLabel(this.page, ref),
    );
    button.addEventListener('click', () => this.select(this.selected === ref.key ? null : ref.key));
    return button;
  }

  private build(): void {
    const more = h(
      'button',
      {
        type: 'button',
        class: 'at-chip at-chip--more',
        'data-at-chip': 'more',
        'aria-expanded': String(this.selected === ALL),
        'aria-controls': this.detail.id,
        'aria-label': fill(this.S.receipt.moreLabel, { n: this.refs.length }),
      },
      // 先放一個佔位的數字，量得到「+N」的寬度；fit() 會換成真的個數
      h('span', { class: 'at-chip__pill at-n' }, fill(this.S.receipt.more, { n: 9 })),
    );
    more.addEventListener('click', () => this.select(this.selected === ALL ? null : ALL));
    this.list.replaceChildren(
      ...this.refs.map((ref) => h('li', {}, this.chipButton(ref))),
      h('li', { class: 'at__more', hidden: true }, more),
    );
    if (this.selected !== null && this.selected !== ALL && !this.refs.some((r) => r.key === this.selected))
      this.selected = null;
    this.renderDetail();
    this.fit();
  }

  /** 這一行現在放得下幾顆標籤。 */
  private measure(items: HTMLElement[], more: HTMLElement): number {
    for (const li of [...items, more]) li.hidden = false;
    const available = this.list.clientWidth;
    if (available === 0) return items.length;
    const widths = items.map((li) => {
      const pill = li.querySelector<HTMLElement>('.at-chip__pill');
      if (!pill) return li.offsetWidth;
      const borderPx = pill.offsetWidth - pill.clientWidth;
      const parts = [...pill.children] as HTMLElement[];
      if (parts.length === 0) return pill.scrollWidth + borderPx;
      const style = getComputedStyle(pill);
      const padPx = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      return pillWidthPx({ partsPx: parts.map((part) => part.scrollWidth), padPx, borderPx });
    });
    const gap = parseFloat(getComputedStyle(this.list).columnGap) || 0;
    return fitCount(widths, { available, moreWidth: more.offsetWidth, gap });
  }

  private select(key: string | null): void {
    this.selected = key;
    for (const button of this.list.querySelectorAll('button')) {
      const mine = button.dataset['atChip'] === 'more' ? ALL : button.dataset['key'];
      button.setAttribute('aria-expanded', String(mine === key));
    }
    this.renderDetail();
    // 展開的那一段可能在捲動範圍外：捲到看得到
    if (key !== null) this.detail.scrollIntoView({ block: 'nearest' });
  }

  private renderDetail(): void {
    const ref = this.refs.find((r) => r.key === this.selected);
    this.detail.hidden = this.selected === null;
    if (this.selected === ALL) {
      this.detail.replaceChildren(
        h('p', { class: 'at-ref__note' }, this.S.receipt.allTitle),
        h(
          'ul',
          { class: 'at__all' },
          this.refs.map((r) => h('li', {}, this.chipButton(r))),
        ),
      );
    } else if (ref?.type === 'doc') this.detail.replaceChildren(...docDetail(this.page, ref));
    else if (ref?.type === 'tool') this.detail.replaceChildren(...toolDetail(this.page, ref));
    else this.detail.replaceChildren();
  }
}
