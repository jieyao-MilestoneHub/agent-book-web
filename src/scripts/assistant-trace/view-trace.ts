/** 每則回答下方的透視窗：收據列（第 0 層）、走過的路（第 1 層）、每一步的細節（第 2 層）。 */
import type { MountTrace } from '../../lib/assistant/contract';
import type { AssistantEvent, DetailSection, RetrieveStep, TraceStep } from '../../lib/assistant/types';
import { h } from '../dom';
import { collectRefs, docOf, fitCount, type Ref } from './chips';
import {
  costText,
  dataFacts,
  describeStep,
  nowPhrase,
  statusMark,
  stepFacts,
  toolLabel,
  type Fact,
} from './describe';
import { count, millis, score, secs, share, usd } from './format';
import {
  emptyTurn,
  reconcile,
  reduceTurn,
  shownTotals,
  stopTurn,
  type Mismatch,
  type TurnModel,
} from './model';
import { fill, fillParts, type Part, type Strings } from './strings';

let serial = 0;

/** 事件帶來的原文：標上 data-at-raw，有 lang 就寫上去。 */
const raw = (text: string, lang?: string, cls?: string): HTMLElement =>
  h('span', { 'data-at-raw': '', lang, class: cls }, text);

const renderParts = (parts: readonly Part[]): (Node | string)[] =>
  parts.map((p) => (typeof p === 'string' ? p : raw(p.raw, p.lang)));

/** 一張紙：原文一字不差，長的在紙裡面捲動。 */
const paper = (text: string, label: string, lang?: string): HTMLElement =>
  h(
    'div',
    { class: 'at-paper', tabindex: '0', role: 'group', 'aria-label': label, 'data-at-raw': '', lang },
    text,
  );

function factList(facts: readonly Fact[]): HTMLElement {
  const dl = h('dl', { class: 'at-facts' });
  for (const fact of facts) {
    const cls = fact.as === 'code' ? 'at-facts__v mono' : 'at-facts__v';
    const value = fact.href
      ? h(
          'a',
          { href: fact.href, target: '_blank', rel: 'noopener', class: cls, 'data-at-raw': '' },
          fact.value,
        )
      : fact.as
        ? raw(fact.value, undefined, cls)
        : h('span', { class: cls }, fact.value);
    dl.append(
      h('dt', {}, fact.label),
      h('dd', {}, value, fact.note ? h('span', { class: 'at-facts__note' }, fact.note) : null),
    );
  }
  return dl;
}

function section(S: Strings, sec: DetailSection): HTMLElement {
  const label = S.section[sec.key];
  return h(
    'section',
    { class: 'at-sec', 'data-at-section': sec.key },
    h(
      'p',
      { class: 'at-sec__h' },
      h('span', {}, label),
      sec.tokens === undefined
        ? null
        : h('span', { class: 'at-sec__tok' }, fill(S.unit.about, { n: count(sec.tokens) })),
    ),
    paper(sec.text, label, sec.lang),
  );
}

function rankingTable(S: Strings, step: RetrieveStep): HTMLElement {
  const top = new Set(step.data.top.map((p) => p.name));
  const R = S.retrieve;
  return h(
    'section',
    { class: 'at-sec', 'data-at-section': 'ranking' },
    h(
      'table',
      { class: 'at-rank' },
      h('caption', { class: 'at-sec__h' }, fill(R.ranking, { n: step.data.ranking.length })),
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          h('th', { scope: 'col' }, R.rank),
          h('th', { scope: 'col' }, R.name),
          h('th', { scope: 'col' }, R.score),
        ),
      ),
      h(
        'tbody',
        {},
        step.data.ranking.map((row, i) =>
          h(
            'tr',
            { 'data-top': top.has(row.name) ? 'true' : null },
            h('td', { class: 'mono' }, String(i + 1)),
            h(
              'td',
              {},
              raw(row.name),
              top.has(row.name) ? h('span', { class: 'at-rank__in' }, R.inContext) : null,
            ),
            h('td', { class: 'mono' }, score(row.score)),
          ),
        ),
      ),
    ),
  );
}

function retrieveExtras(S: Strings, step: RetrieveStep): HTMLElement[] {
  const R = S.retrieve;
  return [
    h(
      'section',
      { class: 'at-sec', 'data-at-section': 'tokens' },
      h('p', { class: 'at-sec__h' }, R.tokens),
      h(
        'ul',
        { class: 'at-toks' },
        step.data.tokens.map((t) => h('li', { class: 'mono', 'data-at-raw': '' }, t)),
      ),
    ),
    ...step.data.top.map((p) =>
      h(
        'section',
        { class: 'at-sec', 'data-at-section': 'passage' },
        h(
          'p',
          { class: 'at-sec__h' },
          h('span', {}, renderParts(fillParts(R.passage, { rank: p.rank, name: [{ raw: p.name }] }))),
          h('span', { class: 'at-sec__tok' }, R.inContext),
        ),
        paper(p.text, p.name, p.lang),
      ),
    ),
  ];
}

function stepBody(S: Strings, step: TraceStep): HTMLElement {
  const body = h(
    'div',
    { class: 'at-step__body' },
    factList(stepFacts(S, step)),
    factList(dataFacts(S, step)),
  );
  if (step.kind !== 'retrieve') {
    body.append(...step.sections.map((sec) => section(S, sec)));
    return body;
  }
  // 找資料：切出的詞和排名用資料畫成標籤和表格，取代同一份內容的純文字段落
  body.append(...retrieveExtras(S, step));
  let ranked = false;
  for (const sec of step.sections) {
    if (sec.key === 'tokens') continue;
    if (sec.key === 'ranking') {
      if (!ranked) body.append(rankingTable(S, step));
      ranked = true;
    } else body.append(section(S, sec));
  }
  if (!ranked) body.append(rankingTable(S, step));
  return body;
}

const numCell = (text: string, kind: 't' | 'c'): HTMLElement =>
  h(
    'span',
    { class: 'at-num', 'data-at-num': kind },
    h('span', { class: 'at-num__v mono' }, text),
    text ? h('span', { class: 'at-bar', 'aria-hidden': 'true' }, h('span', { class: 'at-bar__fill' })) : null,
  );

function stepRow(S: Strings, step: TraceStep, open: boolean): HTMLLIElement {
  const text = describeStep(S, step);
  const mark = statusMark(S, step);
  const summary = h(
    'summary',
    { class: 'at-step__sum' },
    h(
      'span',
      { class: 'at-who' },
      h('span', { class: 'at-who__shape', 'aria-hidden': 'true' }),
      h('span', { class: 'at-who__text' }, S.actor[step.actor]),
    ),
    h(
      'span',
      { class: 'at-step__title' },
      text.title,
      mark ? h('span', { class: 'at-step__mark' }, mark) : null,
    ),
    numCell(secs(S, step.ms), 't'),
    numCell(costText(step), 'c'),
    h('span', { class: 'at-chev', 'aria-hidden': 'true' }),
    h(
      'span',
      { class: 'at-step__out' },
      renderParts(text.outcome),
      text.rules ? h('span', { class: 'at-step__rules' }, S.outcome.rules) : null,
    ),
  );
  return h(
    'li',
    { 'data-at-step': step.id, 'data-actor': step.actor, 'data-kind': step.kind, 'data-status': step.status },
    h('details', { class: 'at-step', open }, summary, stepBody(S, step)),
  );
}

const mismatchText = (S: Strings, m: Mismatch): string => {
  const show = (n: number) => (m.field === 'ms' ? millis(S, n) : m.field === 'costUsd' ? usd(n) : count(n));
  return fill(S.totals.mismatch, { field: S.totals.field[m.field], sum: show(m.sum), total: show(m.total) });
};

class Controller {
  model: TurnModel = emptyTurn();
  private readonly id = `at-${(serial += 1)}`;
  private readonly lead = h('span', { class: 'at__lead' });
  private readonly chips = h('ul', { class: 'at__chips' });
  private readonly status = h('span', { class: 'at__status', role: 'status' });
  private readonly cost = h('span', { class: 'at__cost mono', 'data-at-total': 'cost' });
  private readonly time = h('span', { class: 'at__time mono', 'data-at-total': 'time' });
  private readonly ref = h('div', { class: 'at__ref', id: `${this.id}-ref`, hidden: true });
  private readonly toggle = h('summary', { class: 'at__toggle' });
  private readonly list = h('ol', { class: 'at__steps' });
  private readonly totals = h('div', { class: 'at__totals' });
  private readonly root: HTMLElement;
  private readonly rows = new Map<string, HTMLLIElement>();
  private refs: Ref[] = [];
  private refKeys = '';
  private selected: string | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private resumedAt = 0;
  private elapsed = 0;

  private readonly S: Strings;

  constructor(S: Strings, container: HTMLElement) {
    this.S = S;
    this.toggle.append(
      h('span', {}, S.receipt.toggle),
      h('span', { class: 'at-chev', 'aria-hidden': 'true' }),
    );
    this.list.setAttribute('aria-label', S.path.label);
    this.root = h(
      'div',
      { class: 'at', 'data-at-state': 'idle' },
      h(
        'div',
        { class: 'at__row' },
        this.lead,
        this.chips,
        h('span', { class: 'at__nums' }, this.status, this.cost, this.time),
      ),
      this.ref,
      h('details', { class: 'at__path' }, this.toggle, this.list, this.totals),
    );
    container.replaceChildren(this.root);
    if (typeof ResizeObserver !== 'undefined') {
      // 「看過程」疊在第一行右端：把它的寬度告訴那一行，留出位置
      new ResizeObserver(() =>
        this.root.style.setProperty('--at-toggle-w', `${this.toggle.offsetWidth}px`),
      ).observe(this.toggle);
      new ResizeObserver(() => this.fit()).observe(this.chips);
    }
  }

  /** 按下確認後視窗另開了一個容器：整張透視窗搬過去，接著同一輪往下畫。 */
  moveTo(container: HTMLElement): void {
    container.replaceChildren(this.root);
  }

  push(event: AssistantEvent): void {
    this.model = reduceTurn(this.model, event);
    if (event.type === 'step') this.upsert(event.step);
    this.render();
  }

  finish(): void {
    this.model = stopTurn(this.model);
    this.render();
  }

  private upsert(step: TraceStep): void {
    const old = this.rows.get(step.id);
    const row = stepRow(this.S, step, old?.querySelector('details')?.open ?? false);
    if (old) old.replaceWith(row);
    else this.list.append(row);
    this.rows.set(step.id, row);
  }

  private render(): void {
    const { S, model } = this;
    const { phase } = model;
    this.root.dataset['atState'] = phase;
    const { totals, partial } = shownTotals(model);

    // 標籤
    this.refs = collectRefs(model.steps);
    const keys = this.refs.map((r) => (r.type === 'tool' ? `${r.key}×${r.steps.length}` : r.key)).join('|');
    if (keys !== this.refKeys) {
      this.refKeys = keys;
      this.buildChips();
    }
    const settled = phase !== 'running' && phase !== 'idle';
    this.lead.textContent = this.refs.length ? S.receipt.lead : settled ? S.receipt.none : '';
    this.lead.dataset['none'] = String(this.refs.length === 0);
    this.chips.hidden = this.refs.length === 0;

    // 現在走到哪、花費、秒數
    const running = phase === 'running';
    this.status.textContent = running
      ? nowPhrase(S, model.current)
      : phase === 'waiting'
        ? S.receipt.waiting
        : phase === 'stopped'
          ? S.receipt.stopped
          : '';
    this.status.hidden = this.status.textContent === '';
    const final = phase === 'done' || phase === 'stopped';
    this.cost.hidden = !final;
    this.cost.textContent = usd(totals.costUsd);
    this.time.hidden = phase === 'waiting' || phase === 'idle';
    if (final) this.time.textContent = secs(S, totals.ms);
    this.clock(running);

    // 每一列的橫條：這一步佔這一輪的比例
    for (const step of model.steps) {
      const row = this.rows.get(step.id);
      row?.style.setProperty('--at-t', String(share(step.ms, totals.ms)));
      row?.style.setProperty('--at-c', String(share(step.costUsd ?? 0, totals.costUsd)));
    }

    // 合計與核對
    const sep = S.unit.sep;
    const line = h(
      'p',
      { class: 'at-total' },
      h('strong', {}, partial ? S.totals.partial : S.totals.label),
      h('span', { 'data-at-total': 'calls' }, fill(S.totals.calls, { n: count(totals.modelCalls) })),
      sep,
      h('span', { 'data-at-total': 'input' }, fill(S.totals.input, { n: count(totals.inputTokens) })),
      sep,
      h('span', { 'data-at-total': 'output' }, fill(S.totals.output, { n: count(totals.outputTokens) })),
      sep,
      h('span', { class: 'mono', 'data-at-total': 'cost' }, usd(totals.costUsd)),
      sep,
      h('span', { class: 'mono', 'data-at-total': 'time' }, secs(S, totals.ms)),
    );
    const diffs = reconcile(model);
    const check = partial
      ? null
      : h(
          'p',
          { class: 'at-total__check', 'data-at-check': diffs.length ? 'mismatch' : 'match' },
          diffs.length ? diffs.map((m) => mismatchText(S, m)).join(' ') : S.totals.match,
        );
    this.totals.replaceChildren(line, ...(check ? [check] : []));
  }

  private clock(running: boolean): void {
    const now = () => (typeof performance === 'undefined' ? Date.now() : performance.now());
    if (running && this.timer === undefined) {
      this.resumedAt = now();
      const tick = () => {
        this.time.textContent = fill(this.S.unit.secs, {
          n: ((this.elapsed + now() - this.resumedAt) / 1000).toFixed(1),
        });
      };
      tick();
      this.timer = setInterval(tick, 100);
    } else if (!running && this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
      this.elapsed += now() - this.resumedAt;
    }
  }

  private chipLabel(ref: Ref): HTMLElement {
    if (ref.type === 'doc') return raw(ref.passage.name, ref.passage.lang, 'at-chip__pill');
    const tool = toolLabel(this.S, ref.name);
    const text =
      ref.steps.length > 1
        ? fill(this.S.receipt.repeat, { label: tool.text, n: ref.steps.length })
        : tool.text;
    return h(
      'span',
      { class: tool.known ? 'at-chip__pill' : 'at-chip__pill mono', 'data-at-raw': tool.known ? null : '' },
      text,
    );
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
        'aria-controls': this.ref.id,
      },
      this.chipLabel(ref),
    );
    button.addEventListener('click', () => this.select(this.selected === ref.key ? null : ref.key));
    return button;
  }

  private buildChips(): void {
    const more = h(
      'button',
      {
        type: 'button',
        class: 'at-chip at-chip--more',
        'data-at-chip': 'more',
        'aria-expanded': String(this.selected === 'all'),
        'aria-controls': this.ref.id,
        'aria-label': fill(this.S.receipt.moreLabel, { n: this.refs.length }),
      },
      h('span', { class: 'at-chip__pill mono' }, fill(this.S.receipt.more, { n: 9 })),
    );
    more.addEventListener('click', () => this.select(this.selected === 'all' ? null : 'all'));
    this.chips.replaceChildren(
      ...this.refs.map((ref) => h('li', {}, this.chipButton(ref))),
      h('li', { class: 'at__more', hidden: true }, more),
    );
    if (this.selected !== null && this.selected !== 'all' && !this.refs.some((r) => r.key === this.selected))
      this.selected = null;
    this.renderRef();
    this.fit();
  }

  /** 一行放不下時，後面的標籤收成「+N」。 */
  private fit(): void {
    const items = [...this.chips.children] as HTMLElement[];
    const more = items.pop();
    if (!more || items.length === 0) return;
    for (const li of [...items, more]) li.hidden = false;
    const available = this.chips.clientWidth;
    if (available === 0) return;
    const widths = items.map((li) => {
      const pill = li.querySelector<HTMLElement>('.at-chip__pill');
      return pill ? pill.scrollWidth + (pill.offsetWidth - pill.clientWidth) : li.offsetWidth;
    });
    const gap = parseFloat(getComputedStyle(this.chips).columnGap) || 0;
    const shown = fitCount(widths, available, more.offsetWidth, gap);
    items.forEach((li, i) => (li.hidden = i >= shown));
    more.hidden = shown >= items.length;
    const pill = more.querySelector('.at-chip__pill');
    if (pill) pill.textContent = fill(this.S.receipt.more, { n: items.length - shown });
  }

  private select(key: string | null): void {
    this.selected = key;
    for (const button of this.chips.querySelectorAll('button')) {
      const mine = button.dataset['atChip'] === 'more' ? 'all' : button.dataset['key'];
      button.setAttribute('aria-expanded', String(mine === key));
    }
    this.renderRef();
  }

  /** 點標籤後就地展開的那一段：文件的原文、名次、出處；或工具的參數與回傳。 */
  private renderRef(): void {
    const { S } = this;
    const ref = this.refs.find((r) => r.key === this.selected);
    this.ref.hidden = this.selected === null;
    if (this.selected === 'all') {
      this.ref.replaceChildren(
        h('p', { class: 'at-sec__h' }, S.receipt.allTitle),
        h(
          'ul',
          { class: 'at__all' },
          this.refs.map((r) => h('li', {}, this.chipButton(r))),
        ),
      );
    } else if (ref?.type === 'doc') {
      const p = ref.passage;
      this.ref.replaceChildren(
        h('p', { class: 'at-ref__name' }, raw(p.name, p.lang)),
        h(
          'p',
          { class: 'at-ref__meta' },
          fill(S.ref.rank, { rank: p.rank, score: score(p.score) }),
          S.unit.sep,
          ...renderParts(
            fillParts(S.ref.from, { doc: [{ raw: docOf(p.name), ...(p.lang ? { lang: p.lang } : {}) }] }),
          ),
          S.unit.sep,
          S.ref.kb[p.kb],
        ),
        paper(p.text, p.name, p.lang),
        h('p', { class: 'at-ref__note' }, S.ref.inContext),
      );
    } else if (ref?.type === 'tool') {
      const tool = toolLabel(S, ref.name);
      this.ref.replaceChildren(
        h(
          'p',
          { class: 'at-ref__name' },
          tool.known ? tool.text : null,
          tool.known ? ' ' : null,
          raw(ref.name, undefined, 'mono at-ref__code'),
        ),
        h('p', { class: 'at-ref__note' }, S.ref.toolBy),
        ...ref.steps.flatMap((step) => [
          h('p', { class: 'at-sec__h' }, S.section.args),
          paper(JSON.stringify(step.data.call.args), S.section.args),
          h('p', { class: 'at-sec__h' }, S.section.result),
          paper(step.data.result, S.section.result),
        ]),
      );
    } else this.ref.replaceChildren();
  }
}

export function createMountTrace(S: Strings): MountTrace {
  /** 停在等確認、還沒結束的那一輪。 */
  let pending: Controller | null = null;
  return (container) => {
    let ctl: Controller | null = null;
    return {
      push(event) {
        if (event.type === 'turn-start') pending = null;
        if (!ctl) {
          if (pending) {
            // 新容器收到的不是新的一輪，而是等確認那一輪的後續
            ctl = pending;
            ctl.moveTo(container);
          } else ctl = new Controller(S, container);
        }
        ctl.push(event);
        if (ctl.model.phase === 'waiting') pending = ctl;
        else if (pending === ctl) pending = null;
      },
      finish() {
        ctl?.finish();
      },
    };
  };
}
