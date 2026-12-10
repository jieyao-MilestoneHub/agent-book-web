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
  peek,
  pieces,
  reduce,
  type Action,
  type Guess,
  type Region,
  type StationState,
  warmupPending,
} from '../lib/station-machine';

interface StationData {
  num: number;
  station: StationContent;
  ui: Pick<Ui, 'station' | 'predict' | 'peek' | 'guide'>;
  cardHref: string;
}

const SYMBOL: Record<OutcomeKind, string> = { no: '✗', unsure: '△', yes: '✓' };

export function initStation(): void {
  document.documentElement.classList.add('js');
  const data = readJson<StationData>('station-data');
  const app = $('[data-app]');
  const guide = $('[data-guide]');
  if (!data || !app || !guide) return;
  const { station, ui, num } = data;
  const colon = document.documentElement.lang === 'en' ? ': ' : '：';

  let state: StationState = init(station, levelsDone(load(), num));
  /** 換拍之後把焦點帶到引導列的主按鈕；第一次載入不搶焦點。 */
  let moveFocus = false;

  const level = () => station.levels[state.level]!;
  const lp = () => state.levels[state.level]!;
  const outcome = (k: OutcomeKind) => `${SYMBOL[k]} ${station.outcomes[k]}`;

  // ---- 進度存檔 ----
  const persist = (before: StationState) => {
    let p = load();
    state.levels.forEach((l, i) => {
      if (!l.done || before.levels[i]?.done) return;
      p = markLevel(p, num, i + 1);
      if (station.levels[i]?.unlock) p = addTerm(p, num, i + 1);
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
      case 'scene': {
        const w = station.warmup;
        if (w && warmupPending(station, state)) {
          // 開場先猜一題：讀完她的回答，先下判斷，再打開透視窗
          label = g.labels.predict;
          text.push(w.ask);
          w.options.forEach((o, i) =>
            actions.push(btn(o, { 'data-warmup': o, ...(i === 0 ? { 'data-primary': '' } : {}) })),
          );
          actions.push(link(ui.predict.skip, { 'data-warmup': 'skip' }));
          break;
        }
        if (w && state.level === 0 && state.warmup !== null) {
          label = g.labels.reveal;
          if (state.warmup !== 'skip')
            text.push(
              h(
                'span',
                { class: 'compare' },
                h(
                  'span',
                  { class: 'compare__item' },
                  ui.predict.you,
                  h('span', { class: 'try' }, state.warmup),
                ),
              ),
            );
          text.push(w.reveal);
        } else {
          label = g.labels.scene;
          text.push(g.scene);
        }
        actions.push(btn(g.open, { 'data-do': 'next', 'data-primary': '' }, true));
        break;
      }

      case 'walk': {
        const p = station.pipeline[state.step - 1]!;
        label = fill(g.labels.walk, { n: state.step });
        text.push(cur.awaiting && state.step === 3 ? g.newPaper : p.explain);
        if (!cur.awaiting) actions.push(btn(g.back, { 'data-do': 'back' }));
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
          text.push(g.actChoose);
          const pick = cur.state !== L.start ? chosen(L, cur) : null;
          task.options.forEach((o, i) =>
            actions.push(
              h(
                'button',
                {
                  type: 'button',
                  // 選對的那個按下去是晴衣藍，選錯的是墨色（照設計稿）
                  class: o.state === L.win ? 'btn btn--quiet' : 'btn btn--quiet is-ink',
                  'aria-pressed': String(pick === o.id),
                  'data-option': o.id,
                  ...(i === 0 ? { 'data-primary': '' } : {}),
                },
                o.label,
              ),
            ),
          );
        } else {
          text.push(g.actFix);
          actions.push(btn(task.label, { 'data-fix': '', 'data-primary': '' }, true));
        }
        actions.push(link(g.rewatch, { 'data-do': 'rewatch' }));
        break;
      }

      case 'predict':
        label = g.labels.predict;
        text.push(ui.predict.question);
        (['no', 'unsure', 'yes'] as const).forEach((k, i) =>
          actions.push(btn(outcome(k), { 'data-guess': k, ...(i === 0 ? { 'data-primary': '' } : {}) })),
        );
        actions.push(link(ui.predict.skip, { 'data-guess': 'skip' }));
        break;

      case 'reveal': {
        label = g.labels.reveal;
        const pr = cur.prediction;
        if (pr && pr.guess !== 'skip') {
          text.push(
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
                ui.predict.her,
                h('span', { class: 'try', 'data-kind': pr.actual }, outcome(pr.actual)),
              ),
            ),
            h(
              'span',
              { class: 'guide__verdict' },
              pr.guess === pr.actual ? ui.predict.match : ui.predict.miss,
            ),
          );
        } else if (view.note) text.push(view.note);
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
  const renderHeader = () => {
    $$<HTMLButtonElement>('.level-btn').forEach((b, i) => {
      const l = state.levels[i]!;
      const open = canEnter(state, i);
      b.textContent = l.done ? '✓' : String(i + 1);
      b.dataset.done = String(l.done);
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

    const reply = cur.awaiting
      ? h('p', { class: 'bubble bubble--out bubble--wait' }, ui.peek.waiting)
      : 'quote' in view.answer
        ? h('p', { class: 'bubble bubble--out' }, view.answer.quote)
        : h('p', { class: 'bubble bubble--out bubble--summary' }, view.answer.summary);
    $('[data-chat]')!.replaceChildren(h('p', { class: 'bubble bubble--in' }, L.ask), reply);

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
          L.unlock
            ? h(
                'p',
                { class: 'unlock' },
                h('strong', {}, ui.station.unlock),
                ` ${L.unlock.term}${colon}${L.unlock.text}`,
              )
            : null,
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

    $$('[data-pipeline] li').forEach((li, i) => (li.dataset.step = v.pipeline[i] ?? 'future'));

    const shelf = $('[data-shelf]');
    if (shelf && station.shelf)
      shelf.replaceChildren(
        ...v.shelf.map((d) =>
          h(
            'li',
            { 'data-lit': String(d.lit), 'data-cut': String(d.cut) },
            d.cut ? `${d.name}\u3000${ui.peek.cut}` : d.name,
          ),
        ),
        station.shelf.more > 0
          ? h('li', { class: 'shelf__more' }, fill(ui.peek.more, { more: station.shelf.more }))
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
              : fill(station.peek.itemTag, { n: line.index });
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
        const inner = [h('span', { class: 'line__tag' }, tag), body];
        const attrs = {
          class: 'line',
          'data-hi': String(line.hi),
          'data-nudge': String(line.nudge),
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

    $('[data-tries]')!.replaceChildren(
      h('span', { class: 'tries__label' }, station.peek.triesTitle),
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

  // 和 site.css 的窄螢幕斷點一致：這個寬度以下，關卡和透視窗疊成一欄
  const singleColumn = window.matchMedia('(max-width: 60rem)');

  /** 換拍後，第一個焦點區域不在畫面裡就捲過去。 */
  const bringIntoView = () => {
    // 揭曉時，一欄的版面裡「同一題問 10 次」在對話泡泡下面很遠；證據在那裡，直接捲過去
    const target =
      state.beat === 'reveal' && singleColumn.matches
        ? $<HTMLElement>('[data-region="tries"]', app)
        : $<HTMLElement>('[data-focus="true"]', app);
    if (!target) return;
    const r = target.getBoundingClientRect();
    const bottomEdge = window.innerHeight - guide.offsetHeight;
    if (r.top >= 0 && r.bottom <= bottomEdge) return;
    target.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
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
    else if (d.warmup) dispatch({ type: 'warmup', pick: d.warmup });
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
