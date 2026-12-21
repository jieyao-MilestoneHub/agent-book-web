import { $, $$, h, prefersReducedMotion, readJson } from './dom';
import { fill } from '../lib/i18n';
import { addTerm, levelsDone, load, markDone, markLevel, save } from '../lib/progress';
import type { OutcomeKind, StationContent, Ui } from '../lib/schema';
import {
  STEPS,
  groupTries,
  canEnter,
  chosen,
  focusOf,
  init,
  paperDiff,
  peek,
  pieces,
  reduce,
  walkStart,
  type Action,
  type Guess,
  type Region,
  type StationState,
} from '../lib/station-machine';

interface StationData {
  num: number;
  station: StationContent;
  ui: Pick<Ui, 'station' | 'predict' | 'peek' | 'guide'>;
  cardHref: string;
}

const SYMBOL: Record<OutcomeKind, string> = { no: '✗', unsure: '△', yes: '✓' };
const kindOfView = (v: { tries: OutcomeKind[] }): OutcomeKind => v.tries[0] ?? 'no';

export function initStation(): void {
  document.documentElement.classList.add('js');
  const data = readJson<StationData>('station-data');
  const app = $('[data-app]');
  const guide = $('[data-guide]');
  if (!data || !app || !guide) return;
  const { station, ui, num } = data;
  const colon = document.documentElement.lang === 'en' ? ': ' : '：';

  // 引導列黏在畫面底部：把它的高度交給 CSS，捲動和 Tab 移焦點時才不會把要點的東西停在它底下
  const syncGuideHeight = () =>
    document.documentElement.style.setProperty('--guide-h', `${guide.offsetHeight}px`);
  new ResizeObserver(syncGuideHeight).observe(guide);
  syncGuideHeight();

  let state: StationState = init(station, levelsDone(load(), num));
  /** 換拍之後把焦點帶到引導列的主按鈕；第一次載入不搶焦點。 */
  let moveFocus = false;

  const level = () => station.levels[state.level]!;
  const lp = () => state.levels[state.level]!;
  const outcome = (k: OutcomeKind) => `${SYMBOL[k]} ${station.outcomes[k]}`;
  /** 這一關的透視窗步驟：關卡有自己的說法就用關卡的，沒有就用整站的。 */
  const stepOf = (i: number) => {
    const base = station.pipeline[i]!;
    const own = level().steps?.[i];
    return { label: own?.label ?? base.label, explain: own?.explain ?? base.explain };
  };
  const docNames = (keys: string[]) =>
    keys
      .map((k) => `「${station.docs[k]?.name ?? k}」`)
      .join(document.documentElement.lang === 'en' ? ', ' : '、');
  /** 換了一張紙之後，引導列說清楚紙上到底變了什麼；沒有變就直說。 */
  const paperChange = () => {
    const { added, removed } = paperDiff(level(), lp());
    if (!added.length && !removed.length) return ui.guide.paperSame;
    const parts: string[] = [];
    if (added.length) parts.push(fill(ui.guide.paperAdded, { names: docNames(added) }));
    if (removed.length) parts.push(fill(ui.guide.paperRemoved, { names: docNames(removed) }));
    return parts.join(' ');
  };

  // ---- 進度存檔 ----
  const persist = (before: StationState) => {
    let p = load();
    state.levels.forEach((l, i) => {
      if (!l.done || before.levels[i]?.done) return;
      p = markLevel(p, num, i + 1);
      (station.levels[i]?.unlock ?? []).forEach((_, k) => (p = addTerm(p, num, i + 1, k)));
    });
    if (state.levels.every((l) => l.done)) p = markDone(p, num);
    save(p);
  };

  // ---- 引導列：現在要做什麼，一次只有一個主按鈕 ----
  const btn = (label: string, attrs: Record<string, string>, primary = false) =>
    h('button', { type: 'button', class: primary ? 'btn' : 'btn btn--quiet', ...attrs }, label);
  const link = (label: string, attrs: Record<string, string>) =>
    h('button', { type: 'button', class: 'linkbtn', ...attrs }, label);

  const renderGuide = () => {
    const L = level();
    const cur = lp();
    const g = ui.guide;
    const view = L.states[cur.state]!;
    let label = '';
    const text: (Node | string)[] = [];
    const actions: Node[] = [];

    switch (state.beat) {
      case 'scene':
        label = g.labels.scene;
        text.push(station.voice?.scene ?? g.scene);
        actions.push(btn(g.open, { 'data-do': 'next', 'data-primary': '' }, true));
        break;

      case 'walk': {
        const p = stepOf(state.step - 1);
        label = fill(g.labels.walk, { n: state.step });
        if (cur.awaiting && state.step === 3) text.push(paperChange());
        else {
          // 從第 3 步看起的那幾次，先說為什麼跳過前兩步
          if (state.step === 3 && walkStart(state) === 3 && !cur.awaiting)
            text.push(h('span', { class: 'guide__hint guide__hint--plain' }, g.skipNote));
          text.push(p.explain);
        }
        if (!cur.awaiting && state.step > 1) actions.push(btn(g.back, { 'data-do': 'back' }));
        const nextLabel = cur.awaiting
          ? g.toPredict
          : state.step < STEPS
            ? g.next
            : cur.done
              ? g.continue
              : g.toAct;
        actions.push(btn(nextLabel, { 'data-do': 'next', 'data-primary': '' }, true));
        break;
      }

      case 'act': {
        const task = L.task;
        label = L.prompt;
        if (task.type === 'find-line') {
          text.push(task.instruction);
          if (cur.wrong > 0) text.push(h('span', { class: 'guide__hint' }, task.hint));
        } else if (task.type === 'choose') {
          text.push(station.voice?.actChoose ?? g.actChoose);
          const pick = cur.state !== L.start ? chosen(L, cur) : null;
          task.options.forEach((o, i) =>
            actions.push(
              h(
                'button',
                {
                  type: 'button',
                  // 選對的那個按下去是晴衣藍，選錯的是墨色（照設計稿）
                  // 選項是書裡的整句話：排成選項列（choice），太長就換行
                  class: o.state === L.win ? 'btn btn--quiet choice' : 'btn btn--quiet is-ink choice',
                  'aria-pressed': String(pick === o.id),
                  'data-option': o.id,
                  ...(i === 0 ? { 'data-primary': '' } : {}),
                },
                o.label,
              ),
            ),
          );
        } else {
          text.push(station.voice?.actFix ?? g.actFix);
          actions.push(btn(task.label, { 'data-fix': '', 'data-primary': '', class: 'btn choice' }, true));
        }
        actions.push(link(g.rewatch, { 'data-do': 'rewatch' }));
        break;
      }

      case 'predict':
        label = g.labels.predict;
        text.push(station.voice?.predictQuestion ?? ui.predict.question);
        (['no', 'unsure', 'yes'] as const).forEach((k, i) =>
          actions.push(btn(outcome(k), { 'data-guess': k, ...(i === 0 ? { 'data-primary': '' } : {}) })),
        );
        actions.push(link(ui.predict.skip, { 'data-guess': 'skip' }));
        break;

      case 'reveal': {
        label = g.labels.reveal;
        const pr = cur.prediction;
        const why = view.why ?? view.note ?? '';
        if (pr && pr.guess !== 'skip') {
          const right = pr.guess === pr.actual;
          text.push(
            h(
              'span',
              { class: 'guide__verdict', 'data-right': String(right) },
              right ? ui.predict.match : ui.predict.miss,
            ),
            h(
              'span',
              { class: 'compare' },
              h(
                'span',
                { class: 'compare__item' },
                ui.predict.you,
                h('span', { class: 'try', 'data-kind': pr.guess }, outcome(pr.guess)),
              ),
              h(
                'span',
                { class: 'compare__item' },
                station.voice?.result ?? ui.predict.her,
                h('span', { class: 'try', 'data-kind': pr.actual }, outcome(pr.actual)),
              ),
            ),
          );
          if (why) text.push(h('span', { class: 'guide__why' }, why));
        } else {
          text.push(
            h(
              'span',
              { class: 'compare' },
              h(
                'span',
                { class: 'compare__item' },
                station.voice?.result ?? ui.predict.her,
                h('span', { class: 'try', 'data-kind': kindOfView(view) }, outcome(kindOfView(view))),
              ),
            ),
          );
          if (why) text.push(h('span', { class: 'guide__why' }, why));
        }
        actions.push(btn(cur.done ? g.continue : g.retry, { 'data-do': 'next', 'data-primary': '' }, true));
        break;
      }

      case 'done': {
        const last = state.level === station.levels.length - 1;
        label = g.labels.done;
        text.push(last ? g.doneLast : fill(g.done, { n: pieces(state) }));
        actions.push(
          last
            ? h('a', { class: 'btn', href: data.cardHref, 'data-primary': '' }, ui.station.toCard)
            : btn(ui.station.next, { 'data-do': 'next', 'data-primary': '' }, true),
        );
        actions.push(link(g.rewatch, { 'data-do': 'rewatch' }));
        break;
      }
    }

    $('[data-guide-label]', guide)!.textContent = label;
    $('[data-guide-text]', guide)!.replaceChildren(...text);
    $('[data-guide-actions]', guide)!.replaceChildren(...actions);
  };

  // ---- 畫面 ----

  /** 摺起來的細節：沒有內容就藏起來；內容換了（換關、換狀態）就收回去，讀者自己打開的不會被重畫關掉。 */
  const fold = (el: HTMLElement, text: string | undefined, key: string) => {
    const details = el as HTMLDetailsElement;
    details.hidden = !text;
    if (details.dataset.key !== key) {
      details.open = false;
      details.dataset.key = key;
    }
    $('p', details)!.textContent = text ?? '';
  };
  const renderHeader = () => {
    $$<HTMLButtonElement>('.level-btn').forEach((b, i) => {
      const l = state.levels[i]!;
      const open = canEnter(state, i);
      // 這一關還沒按到「過關」那一拍，就先不打勾，過關感留到讀者看完結果
      const shown = l.done && !(i === state.level && state.beat !== 'done');
      b.textContent = shown ? '✓' : String(i + 1);
      b.dataset.done = String(shown);
      b.setAttribute(
        'aria-label',
        open ? fill(ui.station.level, { n: i + 1 }) : fill(ui.station.levelLocked, { n: i + 1 }),
      );
      if (i === state.level) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
      if (open) b.removeAttribute('aria-disabled');
      else b.setAttribute('aria-disabled', 'true');
    });
  };

  const renderLevel = () => {
    const L = level();
    const cur = lp();
    const view = L.states[cur.state]!;

    $('[data-title]')!.textContent = L.title;
    $('[data-brief]')!.textContent = L.brief;
    fold($('[data-brief-more]')!, L.briefMore, `${state.level}`);

    // 泡泡裡只放小晴和顧客說的原話；實測結果的說明放在泡泡外面
    const reply = cur.awaiting
      ? h('p', { class: 'bubble bubble--out bubble--wait' }, ui.peek.waiting)
      : 'quote' in view.answer
        ? h('p', { class: 'bubble bubble--out' }, view.answer.quote)
        : h(
            'div',
            { class: 'chat__result' },
            h('p', { class: 'chat__result-label' }, ui.peek.resultLabel),
            h('p', {}, view.answer.summary),
          );
    const aside =
      !cur.awaiting && view.aside
        ? h(
            'div',
            { class: 'chat__aside' },
            h('p', { class: 'chat__result-label' }, view.aside.title),
            h('p', {}, view.aside.text),
          )
        : null;
    $('[data-chat]')!.replaceChildren(h('p', { class: 'bubble bubble--in' }, L.ask), reply, aside ?? '');

    const result = $('[data-result]')!;
    if (state.beat === 'done') {
      result.hidden = false;
      result.replaceChildren(
        h(
          'div',
          { class: 'result' },
          h(
            'p',
            { class: 'result__meta' },
            h('strong', {}, ui.station.gotPiece),
            h('span', {}, ui.station.learned),
          ),
          h('p', { class: 'result__lesson' }, L.lesson),
          L.lessonMore
            ? h(
                'details',
                { class: 'more' },
                h('summary', {}, ui.station.moreLesson),
                h('p', {}, L.lessonMore),
              )
            : '',
          ...L.unlock.map((u) =>
            h('p', { class: 'unlock' }, h('strong', {}, ui.station.unlock), ` ${u.term}${colon}${u.text}`),
          ),
        ),
      );
    } else {
      result.hidden = true;
      result.replaceChildren();
    }
  };

  const renderPeek = () => {
    const L = level();
    const cur = lp();
    const v = peek(station, state);

    const canJump = state.beat === 'walk' && !cur.awaiting;
    $$('[data-pipeline] li').forEach((li, i) => {
      const status = v.pipeline[i] ?? 'future';
      li.dataset.step = status;
      const label = [
        h('span', { class: 'mono' }, String(i + 1).padStart(2, '0')),
        h('span', { class: 'pipeline__label' }, stepOf(i).label),
      ];
      // 走透視窗的時候，看過的步驟可以直接點回去
      const jumpable = canJump && (status === 'past' || (state.walked && status !== 'current'));
      li.replaceChildren(
        jumpable
          ? h('button', { type: 'button', class: 'pipeline__go', 'data-go-step': String(i + 1) }, ...label)
          : h(
              'span',
              { class: 'pipeline__item', 'aria-current': status === 'current' ? 'step' : undefined },
              ...label,
            ),
      );
    });

    const shelf = $('[data-shelf]');
    if (shelf && station.shelf)
      shelf.replaceChildren(
        ...v.shelf.map((d) =>
          h(
            'li',
            { 'data-lit': String(d.lit), 'data-cut': String(d.cut) },
            d.cut ? `${d.name}\u3000${station.peek.cut ?? ui.peek.cut}` : d.name,
          ),
        ),
        station.shelf.more > 0
          ? station.shelf.moreNames?.length
            ? h(
                'li',
                { class: 'shelf__more' },
                h(
                  'details',
                  {},
                  h('summary', {}, fill(ui.peek.more, { more: station.shelf.more })),
                  h('span', { class: 'shelf__rest' }, station.shelf.moreNames.join('、')),
                ),
              )
            : h('li', { class: 'shelf__more' }, fill(ui.peek.more, { more: station.shelf.more }))
          : '',
      );

    const clickable = state.beat === 'act' && L.task.type === 'find-line' && !cur.done;
    $('[data-paper]')!.replaceChildren(
      ...v.paper.map((line) => {
        const tag =
          line.kind === 'system'
            ? station.system.tag
            : line.kind === 'ask'
              ? ui.peek.askTag
              : (line.tag ?? fill(station.peek.itemTag, { n: line.index }));
        const doc = line.kind === 'doc' ? station.docs[line.key] : undefined;
        // 還沒寫上紙：真正的文字先隱形佔位，上面蓋「……」，寫上去時高度不變
        const body =
          line.text === null && doc
            ? h(
                'span',
                { class: 'line__body' },
                h(
                  'span',
                  { class: 'line__ghost', 'aria-hidden': 'true' },
                  h('span', { class: 'line__name' }, doc.name),
                  doc.text,
                ),
                h('span', { class: 'line__dots' }, ui.peek.waiting),
              )
            : h(
                'span',
                { class: 'line__body' },
                line.name ? h('span', { class: 'line__name' }, line.name) : null,
                line.text ?? ui.peek.waiting,
              );
        // 標籤、「這次多的」、「點這一行」疊在左欄。找兇手的關卡裡，「點這一行」一直佔著位置，
        // 只在可以點的時候看得見，換拍時紙的高度不變
        const inner = [
          h(
            'span',
            { class: 'line__side' },
            h('span', { class: 'line__tag' }, tag),
            line.fresh ? h('span', { class: 'line__flag' }, ui.peek.fresh) : null,
            L.task.type === 'find-line' && line.kind === 'doc'
              ? h(
                  'span',
                  { class: 'line__pick', 'aria-hidden': 'true', 'data-on': String(clickable) },
                  ui.peek.pick,
                )
              : null,
          ),
          body,
        ];
        const attrs = {
          class: 'line',
          'data-hi': String(line.hi),
          'data-nudge': String(line.nudge),
          'data-fresh': String(line.fresh),
        };
        return h(
          'li',
          {},
          clickable
            ? h('button', { ...attrs, type: 'button', 'data-line': line.key }, inner)
            : h('div', attrs, inner),
        );
      }),
    );

    // 批註的位置一直留著，只換文字，下面的東西不會被推動
    $('[data-note]')!.textContent = v.note ?? '';

    // 揭曉之後，次數下面摺著這一次的實測細節；換了關卡或狀態就收起來
    const shown = (state.beat === 'reveal' || state.beat === 'done') && !cur.awaiting;
    fold(
      $('[data-why-more]')!,
      shown ? L.states[cur.state]!.whyMore : undefined,
      `${state.level}:${cur.state}`,
    );

    $('[data-tries]')!.replaceChildren(
      h('span', { class: 'tries__label' }, station.peek.triesTitle),
      h(
        'span',
        { class: 'tries__legend' },
        (['no', 'unsure', 'yes'] as const).map((k) => outcome(k)).join('　'),
      ),
      ...(v.tries
        ? groupTries(v.tries).map(({ kind, count }) =>
            h(
              'span',
              { class: 'try', 'data-kind': kind },
              count > 1 ? `${outcome(kind)} ${fill(ui.peek.count, { n: count })}` : outcome(kind),
            ),
          )
        : groupTries(L.states[cur.state]!.tries).map(() =>
            h('span', { class: 'try', 'data-kind': 'pending' }, ui.peek.waiting),
          )),
    );
  };

  /** 這一拍要看的區域亮著，其他淡下去。 */
  const renderFocus = () => {
    const focus = focusOf(station, state);
    app.dataset.beat = state.beat;
    for (const region of $$('[data-region]', app))
      region.dataset.focus = String(focus.includes(region.dataset.region as Region));
  };

  const render = () => {
    renderHeader();
    renderLevel();
    renderPeek();
    renderFocus();
    renderGuide();
    if (moveFocus) {
      moveFocus = false;
      $<HTMLElement>('[data-primary]', guide)?.focus({ preventScroll: true });
    }
  };

  /** 換拍後，第一個焦點區域不在畫面裡就捲過去。 */
  const bringIntoView = () => {
    // 揭曉時先看「問了幾次」那一列，過關時先看「這關學到的」，結果不會被引導列蓋住
    const target =
      state.beat === 'done'
        ? $<HTMLElement>('[data-region="result"]', app)
        : state.beat === 'reveal'
          ? $<HTMLElement>('[data-region="tries"]', app)
          : null;
    const first = target ?? $<HTMLElement>('[data-focus="true"]', app);
    if (!first) return;
    const r = first.getBoundingClientRect();
    const bottomEdge = window.innerHeight - guide.offsetHeight;
    if (r.top >= 0 && r.bottom <= bottomEdge) return;
    // 引導列底下的高度已經算進 scroll-padding-bottom；比剩下的空間還高的區域，從頂端對齊，免得上下都被切掉
    first.scrollIntoView({
      block: r.height > bottomEdge ? 'start' : 'center',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  const dispatch = (action: Action) => {
    const before = state;
    state = reduce(station, state, action);
    if (state === before) return;
    persist(before);
    // 點錯紙上的行：焦點留在紙上，讓讀者繼續找；其他情況帶到引導列的主按鈕
    const stayOnPaper = action.type === 'line' && state.beat === 'act';
    moveFocus = !stayOnPaper;
    render();
    if (stayOnPaper) $<HTMLElement>(`[data-line="${action.doc}"]`, app)?.focus();
    else bringIntoView();
  };

  // ---- 事件 ----
  const onClick = (e: Event) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!t || t.hasAttribute('disabled')) return;
    const d = t.dataset;
    if (d.do === 'next') dispatch({ type: 'next' });
    else if (d.do === 'back') dispatch({ type: 'back' });
    else if (d.do === 'rewatch') dispatch({ type: 'rewatch' });
    else if (d.line) dispatch({ type: 'line', doc: d.line });
    else if (d.option) dispatch({ type: 'choose', option: d.option });
    else if (d.fix !== undefined) dispatch({ type: 'fix' });
    else if (d.guess) dispatch({ type: 'predict', guess: d.guess as Guess });
    else if (d.goStep) dispatch({ type: 'step', step: Number(d.goStep) });
  };
  app.addEventListener('click', onClick);
  guide.addEventListener('click', onClick);

  for (const b of $$<HTMLButtonElement>('.level-btn')) {
    b.addEventListener('click', () => {
      const i = Number(b.dataset.level);
      if (canEnter(state, i)) dispatch({ type: 'go', level: i });
    });
  }

  render();
}
