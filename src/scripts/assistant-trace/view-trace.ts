/** 每則回答下方的透視窗：收據列（第 0 層）、走過的路（第 1 層）、每一步的細節（第 2 層）。 */
import type { MountTrace } from '../../lib/assistant/contract';
import type { AssistantEvent, DetailSection, RetrieveStep, TraceStep } from '../../lib/assistant/types';
import { h } from '../dom';
import { collectRefs, docOf, fitCount, splitName, type Ref } from './chips';
import {
  costText,
  dataFacts,
  describeStep,
  nodeOf,
  nowPhrase,
  statusMark,
  stepFacts,
  toolLabel,
  type Fact,
} from './describe';
import { count, percent, score, secs, secsDiff, usd } from './format';
import {
  costSegments,
  emptyTurn,
  FLAT_MS,
  isFlat,
  isRetry,
  reconcile,
  reduceTurn,
  shownTotals,
  stopTurn,
  sumSteps,
  waitMs,
  waterfall,
  type Mismatch,
  type TurnModel,
} from './model';
import { fill, fillParts, langFor, type Part, type Strings } from './strings';

let serial = 0;
/** 這一頁的語言：決定沒標語言的原文要不要標成中文。 */
let pageLocale = 'zh-hant';
const langOf = (text: string, lang?: string): string | undefined => langFor(pageLocale, text, lang);

/** 手機的抽屜：這個寬度以下，第 2 層整片滑出。跟 assistant.css 的斷點一致。 */
const SHEET_QUERY = '(max-width: 40rem)';
/** 瀑布圖上最短的橫條：極短的步驟也看得到一個刻度。 */
const MIN_BAR = 0.008;
/** 這幾段是送進模型的整包內容，長，預設收起；其餘是這一步的結果，預設打開。 */
const FOLDED = new Set<DetailSection['key']>(['system', 'passages', 'history', 'tools']);

/** 事件帶來的原文：標上 data-at-raw，有 lang 就寫上去。 */
const raw = (text: string, lang?: string, cls?: string): HTMLElement =>
  h('span', { 'data-at-raw': '', lang: langOf(text, lang), class: cls }, text);

const renderParts = (parts: readonly Part[]): (Node | string)[] =>
  parts.map((p) => (typeof p === 'string' ? p : raw(p.raw, p.lang)));

const chev = (): HTMLElement => h('span', { class: 'at-chev', 'aria-hidden': 'true' });

/** 原文：一字不差，放在透視窗那張紙上；長的在紙裡面捲動。 */
const paper = (text: string, label: string, lang?: string, code = false): HTMLElement =>
  h(
    'div',
    {
      class: code ? 'at-paper mono' : 'at-paper',
      tabindex: '0',
      role: 'group',
      'aria-label': label,
      'data-at-raw': '',
      lang: langOf(text, lang),
    },
    text,
  );

const isWide = (fact: Fact): boolean =>
  fact.wide === true || fact.as === 'verbatim' || fact.value.length > 20 || fact.value.includes('\n');

/** 重點數字：緊湊的兩欄，長的值佔整列。 */
function factGrid(facts: readonly Fact[]): HTMLElement {
  const dl = h('dl', { class: 'at-kv' });
  for (const fact of facts) {
    const cls = fact.as === 'code' ? 'mono' : 'at-n';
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
      h(
        'div',
        { 'data-wide': isWide(fact) ? '' : null },
        // 轉真人摘要的欄位名稱是事件帶來的字，不是這一頁的語言時要標出來
        h('dt', { lang: langOf(fact.label) }, fact.label),
        h(
          'dd',
          {},
          value,
          fact.tail ? ' ' : null,
          fact.tail ? raw(fact.tail, undefined, 'mono') : null,
          fact.note ? h('span', { class: 'at-kv__note' }, fact.note) : null,
        ),
      ),
    );
  }
  return dl;
}

/** 一段原文：標題列帶 token 數，點標題收合。 */
function fold(
  key: string,
  title: (Node | string)[],
  side: string | null,
  body: HTMLElement,
  open: boolean,
): HTMLElement {
  return h(
    'details',
    { class: 'at-sec', 'data-at-section': key, open },
    h(
      'summary',
      { class: 'at-sec__h' },
      h('span', { class: 'at-sec__t' }, title),
      side ? h('span', { class: 'at-sec__tok at-n' }, side) : null,
      chev(),
    ),
    body,
  );
}

const section = (S: Strings, sec: DetailSection): HTMLElement =>
  fold(
    sec.key,
    [S.section[sec.key]],
    sec.tokens === undefined ? null : fill(S.unit.about, { n: count(sec.tokens) }),
    paper(sec.text, S.section[sec.key], sec.lang),
    !FOLDED.has(sec.key),
  );

function rankingTable(S: Strings, step: RetrieveStep): HTMLElement {
  const top = new Set(step.data.top.map((p) => p.name));
  const R = S.retrieve;
  return h(
    'section',
    { class: 'at-sec', 'data-at-section': 'ranking' },
    h(
      'table',
      { class: 'at-rank' },
      h('caption', {}, fill(R.ranking, { n: step.data.ranking.length })),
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
            h('td', { class: 'at-n' }, String(i + 1)),
            h(
              'td',
              {},
              raw(row.name),
              top.has(row.name) ? h('span', { class: 'at-tag' }, R.inContext) : null,
            ),
            h('td', { class: 'at-n' }, score(row.score)),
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
      h('p', { class: 'at-sec__label' }, R.tokens),
      h(
        'ul',
        { class: 'at-toks' },
        step.data.tokens.map((t) => h('li', { 'data-at-raw': '', lang: langOf(t) }, t)),
      ),
    ),
    ...step.data.top.map((p) =>
      fold(
        'passage',
        renderParts(fillParts(R.passage, { rank: p.rank, name: [{ raw: p.name }] })),
        R.inContext,
        paper(p.text, p.name, p.lang),
        false,
      ),
    ),
  ];
}

function stepBody(S: Strings, step: TraceStep, title: string): HTMLElement {
  const body = h(
    'div',
    { class: 'at-step__body' },
    // 只有手機整片滑出時才看得到的那一列
    h(
      'div',
      { class: 'at-sheet__head' },
      h(
        'button',
        { type: 'button', class: 'at-back', 'data-at-back': '' },
        h('span', { class: 'at-chev', 'aria-hidden': 'true' }),
        S.sheet.back,
      ),
      h(
        'p',
        { class: 'at-sheet__title' },
        h('span', { class: 'at-who' }, S.actor[step.actor]),
        h('strong', {}, title),
      ),
    ),
    factGrid([...stepFacts(S, step), ...dataFacts(S, step)]),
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

function stepRow(S: Strings, step: TraceStep, open: boolean, retry: boolean): HTMLLIElement {
  const text = describeStep(S, step);
  const mark = statusMark(S, step);
  const stopped = step.status === 'blocked' || step.status === 'failed';
  const summary = h(
    'summary',
    { class: 'at-step__sum' },
    h('span', { class: 'at-node', 'aria-hidden': 'true' }),
    h(
      'span',
      { class: 'at-step__head' },
      h('span', { class: 'at-who' }, S.actor[step.actor]),
      h('span', { class: 'at-step__title' }, text.title),
      mark ? h('span', { class: 'at-tag at-step__mark', 'data-tone': stopped ? 'stop' : null }, mark) : null,
      retry ? h('span', { class: 'at-tag', 'data-at-tag': 'retry' }, S.status.retry) : null,
      text.rules ? h('span', { class: 'at-tag', 'data-at-tag': 'rules' }, S.tag.rules) : null,
    ),
    h('span', { class: 'at-n at-step__t', 'data-at-num': 't' }, secs(S, step.ms)),
    h('span', { class: 'at-n at-step__c', 'data-at-num': 'c' }, costText(step)),
    chev(),
    h('span', { class: 'at-step__out' }, renderParts(text.outcome)),
    h('span', { class: 'at-wf', 'aria-hidden': 'true' }, h('span', { class: 'at-wf__bar' })),
  );
  return h(
    'li',
    {
      'data-at-step': step.id,
      'data-actor': step.actor,
      'data-kind': step.kind,
      'data-status': step.status,
      'data-node': nodeOf(step),
    },
    h('details', { class: 'at-step', open }, summary, stepBody(S, step, text.title)),
  );
}

/** 合計對不上時只說差多少：時間用秒，其餘用各自的單位。 */
const mismatchText = (S: Strings, m: Mismatch, wait: number): string => {
  const gap = Math.abs(m.sum - m.total);
  if (m.field === 'ms' && wait > 0 && m.sum - m.total === wait)
    return fill(S.totals.noWait, { secs: secs(S, wait) });
  const diff = m.field === 'ms' ? secsDiff(S, gap) : m.field === 'costUsd' ? usd(gap) : count(gap);
  return fill(S.totals.mismatch, {
    field: S.totals.field[m.field],
    dir: m.sum > m.total ? S.totals.more : S.totals.less,
    diff,
  });
};

class Controller {
  model: TurnModel = emptyTurn();
  private readonly id = `at-${(serial += 1)}`;
  private readonly lead = h('span', { class: 'at__lead' });
  private readonly chips = h('ul', { class: 'at__chips' });
  private readonly status = h('span', { class: 'at__status', role: 'status' });
  private readonly cost = h('span', { class: 'at__cost at-n', 'data-at-total': 'cost' });
  private readonly time = h('span', { class: 'at__time at-n', 'data-at-total': 'time' });
  private readonly ref = h('div', { class: 'at__ref', id: `${this.id}-ref`, hidden: true });
  private readonly toggle = h('summary', { class: 'at__toggle' });
  private readonly axisEnd = h('span', { class: 'at-n' });
  private readonly flat = h('p', { class: 'at-flat', 'data-at-flat-note': '' });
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
    // 收起時只露一個箭頭；文字留給螢幕閱讀器和滑鼠停留時的提示
    this.toggle.title = S.receipt.toggle;
    this.toggle.append(h('span', { class: 'at-sr' }, S.receipt.toggle), chev());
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
      h(
        'details',
        { class: 'at__path' },
        this.toggle,
        h(
          'div',
          { class: 'at__road' },
          h(
            'p',
            { class: 'at-axis', 'aria-hidden': 'true' },
            h('span', { class: 'at-n' }, S.axis.zero),
            this.axisEnd,
          ),
          this.flat,
          this.list,
          this.totals,
        ),
      ),
    );
    container.replaceChildren(this.root);
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this.fit()).observe(this.chips);

    // 手機：展開一步就整片滑出，同時只開一步
    this.list.addEventListener(
      'toggle',
      (event) => {
        const details = event.target;
        if (!(details instanceof HTMLDetailsElement) || !details.classList.contains('at-step')) return;
        if (!details.open || !this.sheet()) return;
        for (const other of this.list.querySelectorAll<HTMLDetailsElement>('details.at-step[open]'))
          if (other !== details) other.open = false;
        this.placeSheet();
        details.querySelector<HTMLElement>('[data-at-back]')?.focus();
      },
      true,
    );
    this.list.addEventListener('click', (event) => {
      const back = (event.target as Element).closest('[data-at-back]');
      if (back) this.closeStep(back.closest<HTMLDetailsElement>('details.at-step'));
    });
    // Esc 只收這一層，不關整個視窗（視窗的程式看到 defaultPrevented 就不動）
    this.list.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.isComposing || !this.sheet()) return;
      const open = (event.target as Element).closest<HTMLDetailsElement>('details.at-step[open]');
      if (!open || !(event.target as Element).closest('.at-step__body')) return;
      event.preventDefault();
      event.stopPropagation();
      this.closeStep(open);
    });
    if (typeof window !== 'undefined') window.addEventListener('resize', () => this.placeSheet());
  }

  private sheet(): boolean {
    return typeof matchMedia !== 'undefined' && matchMedia(SHEET_QUERY).matches;
  }

  /** 整片滑出的那一層要蓋住視窗：量視窗的上緣寫進自訂屬性，不寫死高度。 */
  private placeSheet(): void {
    const dialog = this.root.closest('dialog');
    const top = dialog ? dialog.getBoundingClientRect().top + dialog.clientTop : 0;
    this.root.style.setProperty('--at-sheet-top', `${Math.max(0, top)}px`);
  }

  private closeStep(details: HTMLDetailsElement | null): void {
    if (!details) return;
    details.open = false;
    details.querySelector<HTMLElement>('summary')?.focus();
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
    const index = this.model.steps.findIndex((s) => s.id === step.id);
    const row = stepRow(
      this.S,
      step,
      old?.querySelector('details')?.open ?? false,
      isRetry(this.model.steps, index),
    );
    if (old) old.replaceWith(row);
    else this.list.append(row);
    this.rows.set(step.id, row);
  }

  private render(): void {
    const { S, model } = this;
    const { phase } = model;
    this.root.dataset['atState'] = phase;
    const { totals } = shownTotals(model);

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
    this.fit();

    // 整輪太短就不畫比例橫條：1 毫秒的那一步不該佔滿整條。還在跑的時候先不畫，也先不下結論
    const flat = isFlat(model.steps, totals.ms);
    this.root.dataset['atFlat'] = !flat ? 'false' : settled ? 'true' : 'pending';
    this.flat.textContent = flat && settled ? fill(S.axis.flat, { limit: secs(S, FLAT_MS) }) : '';
    // 瀑布圖：每一步的橫條在同一條時間軸上，起點是它開始的時間
    for (const span of waterfall(model.steps, totals.ms, MIN_BAR)) {
      const row = this.rows.get(span.id);
      if (flat) {
        row?.style.removeProperty('--at-start');
        row?.style.removeProperty('--at-len');
        continue;
      }
      row?.style.setProperty('--at-start', span.start.toFixed(4));
      row?.style.setProperty('--at-len', span.len.toFixed(4));
    }
    this.axisEnd.textContent = secs(S, Math.max(totals.ms, sumSteps(model.steps).ms));
    this.renderTotals();
  }

  /** 合計：秒數和花費對齊上面每一列的欄位，下面是模型呼叫與 token，再來是花費的佔比和核對。 */
  private renderTotals(): void {
    const { S, model } = this;
    const { totals, partial, tailOnly } = shownTotals(model);
    const line = h(
      'p',
      { class: 'at-total' },
      h('strong', { class: 'at-total__label' }, partial ? S.totals.partial : S.totals.label),
      h('span', { class: 'at-n at-step__t', 'data-at-total': 'time' }, secs(S, totals.ms)),
      h('span', { class: 'at-n at-step__c', 'data-at-total': 'cost' }, usd(totals.costUsd)),
    );
    const usage = h(
      'p',
      { class: 'at-total__usage' },
      h('span', { 'data-at-total': 'calls' }, fill(S.totals.calls, { n: count(totals.modelCalls) })),
      S.unit.comma,
      h('span', { 'data-at-total': 'input' }, fill(S.totals.input, { n: count(totals.inputTokens) })),
      S.unit.comma,
      h('span', { 'data-at-total': 'output' }, fill(S.totals.output, { n: count(totals.outputTokens) })),
    );
    const out: HTMLElement[] = [line, usage];

    // 花費的佔比：一條依比例分段的橫條，每一段是一次有花費的步驟
    const segments = costSegments(model.steps);
    if (segments.length) {
      const bar = h('div', { class: 'at-split', role: 'img', 'aria-label': S.totals.splitLabel });
      let top = segments[0];
      for (const seg of segments) {
        const el = h('span', { class: 'at-split__seg', 'data-at-seg': seg.id });
        el.style.setProperty('--at-share', seg.share.toFixed(4));
        bar.append(el);
        if (top && seg.share > top.share) top = seg;
      }
      const step = model.steps.find((s) => s.id === top?.id);
      const title = step ? `${S.unit.quoteOpen}${describeStep(S, step).title}${S.unit.quoteClose}` : '';
      out.push(
        bar,
        h(
          'p',
          { class: 'at-total__note', 'data-at-split': String(segments.length) },
          segments.length === 1
            ? fill(S.totals.splitOne, { title })
            : fill(S.totals.split, { n: segments.length, title, pct: percent(top?.share ?? 0) }),
        ),
      );
    }

    if (tailOnly) {
      // 跑到一半退回：回傳的合計只算了退回之後的步驟，上面的數字是全部步驟加起來的
      out.push(h('p', { class: 'at-total__note', 'data-at-check': 'tail' }, S.totals.tail));
    } else if (!partial) {
      const diffs = reconcile(model);
      const wait = waitMs(model.steps);
      out.push(
        h(
          'p',
          { class: 'at-total__note', 'data-at-check': diffs.length ? 'mismatch' : 'match' },
          diffs.length ? diffs.map((m) => mismatchText(S, m, wait)).join(' ') : S.totals.match,
        ),
      );
    }
    this.totals.replaceChildren(...out);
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
    if (ref.type === 'doc') {
      // 文件名和小標分兩段：放不下時先截文件名，小標那一半留著
      const { name, lang } = ref.passage;
      const { doc, sep, title } = splitName(name);
      const pill = h(
        'span',
        { class: 'at-chip__pill', 'data-at-raw': '', lang: langOf(name, lang), title: name },
        doc ? h('span', { class: 'at-chip__doc' }, doc) : null,
        h('span', { class: 'at-chip__sec' }, `${sep}${title}`),
      );
      return pill;
    }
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
      h('span', { class: 'at-chip__pill at-n' }, fill(this.S.receipt.more, { n: 9 })),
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

  /** 這一行現在放得下幾顆標籤。 */
  private measure(items: HTMLElement[], more: HTMLElement): number {
    for (const li of [...items, more]) li.hidden = false;
    const available = this.chips.clientWidth;
    if (available === 0) return items.length;
    const widths = items.map((li) => {
      const pill = li.querySelector<HTMLElement>('.at-chip__pill');
      if (!pill) return li.offsetWidth;
      const border = pill.offsetWidth - pill.clientWidth;
      const parts = [...pill.children] as HTMLElement[];
      if (parts.length === 0) return pill.scrollWidth + border;
      // 分成兩段的標籤：每一段沒被截短時的寬度加起來，再加上內距
      const style = getComputedStyle(pill);
      const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      return parts.reduce((a, p) => a + p.scrollWidth, 0) + pad + border + 1;
    });
    const gap = parseFloat(getComputedStyle(this.chips).columnGap) || 0;
    return fitCount(widths, available, more.offsetWidth, gap);
  }

  /**
   * 空間先給文件標籤：全部放得下，才把「參考了」三個字也擺出來；放不下就把後面的收成「+N」。
   * 第一顆一定留著，而且要讀得到完整名稱。
   */
  private fit(): void {
    const items = [...this.chips.children] as HTMLElement[];
    const more = items.pop();
    if (!more || items.length === 0) return;
    this.root.dataset['atLead'] = 'show';
    let shown = this.measure(items, more);
    if (shown < items.length) {
      this.root.dataset['atLead'] = 'hide';
      shown = this.measure(items, more);
    }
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
    // 展開的那一段可能在捲動範圍外：捲到看得到
    if (key !== null) this.ref.scrollIntoView({ block: 'nearest' });
  }

  /** 全站那張紙上的一行：左邊的小標、右邊的原文。 */
  private line(tag: string, body: (Node | string)[], lang?: string): HTMLElement {
    return h(
      'li',
      {},
      h(
        'div',
        { class: 'line' },
        h('span', { class: 'line__side' }, h('span', { class: 'line__tag' }, tag)),
        h(
          'span',
          {
            class: 'line__body',
            'data-at-raw': '',
            lang: langOf(body.map((b) => (typeof b === 'string' ? b : b.textContent)).join(''), lang),
          },
          body,
        ),
      ),
    );
  }

  /** 點標籤後就地展開的那一段：文件的原文、名次、出處；或工具的參數與回傳。 */
  private renderRef(): void {
    const { S } = this;
    const ref = this.refs.find((r) => r.key === this.selected);
    this.ref.hidden = this.selected === null;
    if (this.selected === 'all') {
      this.ref.replaceChildren(
        h('p', { class: 'at-ref__note' }, S.receipt.allTitle),
        h(
          'ul',
          { class: 'at__all' },
          this.refs.map((r) => h('li', {}, this.chipButton(r))),
        ),
      );
    } else if (ref?.type === 'doc') {
      const p = ref.passage;
      this.ref.replaceChildren(
        h(
          'ol',
          { class: 'paper', 'data-at-paper': 'doc' },
          this.line(S.ref.kbTag[p.kb], [h('span', { class: 'line__name' }, p.name), p.text], p.lang),
        ),
        h(
          'p',
          { class: 'at-ref__meta', 'data-at-meta': '' },
          h('span', { class: 'at-n' }, fill(S.ref.rank, { rank: p.rank, score: score(p.score) })),
          S.unit.comma,
          ...renderParts(
            fillParts(S.ref.from, { doc: [{ raw: docOf(p.name), ...(p.lang ? { lang: p.lang } : {}) }] }),
          ),
        ),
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
        h(
          'ol',
          { class: 'paper', 'data-at-paper': 'tool' },
          ref.steps.flatMap((step) => [
            this.line(S.ref.args, [h('span', { class: 'mono' }, JSON.stringify(step.data.call.args))]),
            this.line(S.ref.result, [step.data.result]),
          ]),
        ),
        h('p', { class: 'at-ref__note' }, S.ref.toolBy),
      );
    } else this.ref.replaceChildren();
  }
}

export function createMountTrace(S: Strings, locale = 'zh-hant'): MountTrace {
  pageLocale = locale;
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
