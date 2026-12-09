import { $, $$, h, prefersReducedMotion, readJson } from './dom';
import { fill } from '../lib/i18n';
import { addTerm, levelsDone, load, markDone, markLevel, save } from '../lib/progress';
import type { OutcomeKind, StationContent, Ui } from '../lib/schema';
import {
  AWAIT_STEP,
  STEPS,
  canEnter,
  chosen,
  init,
  peek,
  pieces,
  reduce,
  type Action,
  type Guess,
  type StationState,
} from '../lib/station-machine';

interface StationData {
  num: number;
  station: StationContent;
  ui: Pick<Ui, 'station' | 'predict' | 'peek'>;
  cardHref: string;
}

const SYMBOL: Record<OutcomeKind, string> = { no: '✗', unsure: '△', yes: '✓' };
const STEP_MS = 650;
const narrow = () => globalThis.matchMedia?.('(max-width: 60rem)').matches ?? false;

export function initStation(): void {
  document.documentElement.classList.add('js');
  const data = readJson<StationData>('station-data');
  const app = $('[data-app]');
  if (!data || !app) return;
  const { station, ui, num } = data;

  let state: StationState = init(station, levelsDone(load(), num));
  let step = 0;
  let timer: number | undefined;
  let focusAfter: string | null = null;
  let predictShown = false;
  const colon = document.documentElement.lang === 'en' ? ': ' : '：';

  const level = () => station.levels[state.level]!;
  const lp = () => state.levels[state.level]!;
  const target = () => (lp().awaiting ? AWAIT_STEP : STEPS);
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

  // ---- 手機：關卡／透視窗分頁 ----
  const showPane = (pane: 'level' | 'peek') => {
    app.dataset.pane = pane;
    for (const tab of $$<HTMLButtonElement>('[data-tab]')) {
      const on = tab.dataset.tab === pane;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    }
  };
  const tabs = $$<HTMLButtonElement>('[data-tab]');
  for (const tab of tabs) {
    tab.addEventListener('click', () => showPane(tab.dataset.tab === 'peek' ? 'peek' : 'level'));
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const other = tabs.find((t) => t !== tab);
      other?.click();
      other?.focus();
    });
  }

  // ---- 播放透視窗 ----
  const stop = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const play = () => {
    stop();
    if (prefersReducedMotion()) {
      step = target();
      render();
      return;
    }
    step = 1;
    render();
    timer = window.setInterval(() => {
      if (step >= target()) {
        stop();
        return;
      }
      step += 1;
      render();
      if (step >= target()) stop();
    }, STEP_MS);
  };

  const dispatch = (action: Action, after?: () => void) => {
    const before = state;
    state = reduce(station, state, action);
    if (state === before) return;
    persist(before);
    after?.();
  };

  // ---- 畫面 ----
  const renderHeader = () => {
    $$<HTMLButtonElement>('.level-btn').forEach((btn, i) => {
      const l = state.levels[i]!;
      const open = canEnter(state, i);
      btn.textContent = l.done ? '✓' : String(i + 1);
      btn.dataset.done = String(l.done);
      btn.setAttribute(
        'aria-label',
        open ? fill(ui.station.level, { n: i + 1 }) : fill(ui.station.levelLocked, { n: i + 1 }),
      );
      if (i === state.level) btn.setAttribute('aria-current', 'step');
      else btn.removeAttribute('aria-current');
      if (open) btn.removeAttribute('aria-disabled');
      else btn.setAttribute('aria-disabled', 'true');
    });
    const p = $('[data-pieces]');
    if (p) p.textContent = fill(ui.station.pieces, { n: pieces(state) });
  };

  const renderLevel = () => {
    const L = level();
    const cur = lp();
    const view = L.states[cur.state]!;
    const answered = !cur.awaiting && step >= STEPS;

    $('[data-title]')!.textContent = L.title;
    $('[data-brief]')!.textContent = L.brief;

    const reply = !answered
      ? h('p', { class: 'bubble bubble--out bubble--wait' }, ui.peek.waiting)
      : 'quote' in view.answer
        ? h('p', { class: 'bubble bubble--out' }, view.answer.quote)
        : h('p', { class: 'bubble bubble--out bubble--summary' }, view.answer.summary);
    $('[data-chat]')!.replaceChildren(h('p', { class: 'bubble bubble--in' }, L.ask), reply);

    // 任務
    const task = L.task;
    let body: Node;
    if (task.type === 'find-line') {
      body = h(
        'div',
        {},
        h('p', { class: 'task__body' }, task.instruction),
        cur.wrong > 0 && !cur.done ? h('p', { class: 'hint', role: 'status' }, task.hint) : null,
      );
    } else if (task.type === 'choose') {
      const pick = cur.seen.length > 1 || cur.state !== L.start ? chosen(L, cur) : null;
      body = h(
        'div',
        { class: 'task__options task__body' },
        task.options.map((o) =>
          h(
            'button',
            {
              type: 'button',
              // 選對的那個按下去是晴衣藍，選錯的是墨色（照設計稿）
              class: o.state === L.win ? 'btn btn--quiet' : 'btn btn--quiet is-ink',
              'aria-pressed': String(pick === o.id),
              'data-key': `opt-${o.id}`,
              'data-option': o.id,
              disabled: cur.awaiting,
            },
            o.label,
          ),
        ),
      );
    } else {
      const fixed = cur.state === task.state;
      body = h(
        'div',
        { class: 'task__body' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn--quiet',
            'aria-pressed': String(fixed),
            'data-key': 'fix',
            'data-fix': '',
            disabled: cur.awaiting || fixed,
          },
          task.label,
        ),
      );
    }
    $('[data-task]')!.replaceChildren(h('p', { class: 'task__prompt' }, L.prompt), body);

    // 過關
    const result = $('[data-result]')!;
    if (cur.done && answered) {
      const last = state.level === station.levels.length - 1;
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
          h('p', { class: 'result__lesson', tabindex: '-1', 'data-key': 'lesson' }, L.lesson),
          L.unlock
            ? h(
                'p',
                { class: 'unlock' },
                h('strong', {}, ui.station.unlock),
                ` ${L.unlock.term}${colon}${L.unlock.text}`,
              )
            : null,
          h(
            'p',
            { class: 'result__next' },
            last
              ? h('a', { class: 'btn', href: data.cardHref }, ui.station.toCard)
              : h(
                  'button',
                  { type: 'button', class: 'btn', 'data-next-level': '', 'data-key': 'next-level' },
                  ui.station.next,
                ),
          ),
        ),
      );
    } else result.replaceChildren();
  };

  const renderPeek = () => {
    const L = level();
    const cur = lp();
    const v = peek(station, state, step);

    $$('[data-pipeline] li').forEach((li, i) => (li.dataset.step = v.pipeline[i] ?? 'future'));
    const explain = $('[data-explain]')!;
    const p = station.pipeline[step - 1];
    explain.replaceChildren(...(p ? [h('strong', {}, fill(ui.peek.stepOf, { n: step })), p.explain] : []));
    ($('[data-prev]') as HTMLButtonElement).disabled = step <= 1;
    ($('[data-next]') as HTMLButtonElement).disabled = step >= target();
    ($('[data-replay]') as HTMLButtonElement).disabled = false;

    $('[data-shelf]')!.replaceChildren(
      ...v.shelf.map((d) =>
        h(
          'li',
          { 'data-lit': String(d.lit), 'data-cut': String(d.cut) },
          d.cut ? `${d.name}\u3000${ui.peek.cut}` : d.name,
        ),
      ),
      h('li', { class: 'shelf__more' }, fill(ui.peek.more, { more: station.shelf.more })),
    );

    const clickable = L.task.type === 'find-line' && !cur.done && step >= 3;
    $('[data-paper]')!.replaceChildren(
      ...v.paper.map((line) => {
        const tag =
          line.kind === 'system'
            ? station.system.tag
            : line.kind === 'ask'
              ? ui.peek.askTag
              : fill(ui.peek.docTag, { n: line.index });
        const inner = [
          h('span', { class: 'line__tag' }, tag),
          h(
            'span',
            {},
            line.name ? h('span', { class: 'line__name' }, line.name) : null,
            line.text ?? ui.peek.waiting,
          ),
        ];
        const attrs = {
          class: 'line',
          'data-hi': String(line.hi),
          'data-nudge': String(line.nudge),
          'data-dim': String(line.text === null),
        };
        return h(
          'li',
          {},
          clickable
            ? h(
                'button',
                { ...attrs, type: 'button', 'data-line': line.key, 'data-key': `line-${line.key}` },
                inner,
              )
            : h('div', attrs, inner),
        );
      }),
    );

    const note = $('[data-note]')!;
    note.hidden = !v.note;
    note.textContent = v.note ?? '';

    // 先猜再看
    const predict = $('[data-predict]')!;
    if (cur.awaiting && step >= AWAIT_STEP) {
      predict.replaceChildren(
        h(
          'div',
          { class: 'predict' },
          h('p', { class: 'predict__q', tabindex: '-1', 'data-key': 'predict-q' }, ui.predict.question),
          h(
            'div',
            { class: 'predict__options' },
            (['no', 'unsure', 'yes'] as const).map((k) =>
              h(
                'button',
                { type: 'button', class: 'btn btn--quiet btn--small', 'data-guess': k },
                outcome(k),
              ),
            ),
          ),
          h('button', { type: 'button', class: 'linkbtn', 'data-guess': 'skip' }, ui.predict.skip),
        ),
      );
      // 猜的框第一次出現時，把焦點帶過去
      if (!predictShown && !focusAfter) focusAfter = 'predict-q';
      predictShown = true;
    } else {
      predict.replaceChildren();
      predictShown = false;
    }

    $('[data-tries]')!.replaceChildren(
      h('span', { class: 'tries__label' }, ui.peek.tries),
      ...(v.tries
        ? v.tries.map((k) => h('span', { class: 'try', 'data-kind': k }, outcome(k)))
        : [0, 1, 2].map(() => h('span', { class: 'try', 'data-kind': 'pending' }, ui.peek.waiting))),
    );

    const compare = $('[data-compare]')!;
    const pr = cur.prediction;
    if (pr && pr.guess !== 'skip' && step >= STEPS) {
      compare.replaceChildren(
        h(
          'div',
          { class: 'compare', role: 'status' },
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
          h('p', { class: 'compare__verdict' }, pr.guess === pr.actual ? ui.predict.match : ui.predict.miss),
        ),
      );
    } else compare.replaceChildren();
  };

  const render = () => {
    const active = document.activeElement as HTMLElement | null;
    const key = focusAfter ?? (app.contains(active) ? (active?.dataset.key ?? null) : null);
    focusAfter = null;
    renderHeader();
    renderLevel();
    renderPeek();
    if (key) {
      const el = $<HTMLElement>(`[data-key="${key}"]`, app);
      if (el && el !== document.activeElement) {
        el.focus({ preventScroll: true });
        el.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      }
    }
  };

  // ---- 事件 ----
  app.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!t || t.hasAttribute('disabled')) return;

    if (t.dataset.line) {
      dispatch({ type: 'line', doc: t.dataset.line }, () => {
        if (lp().done) {
          focusAfter = 'lesson';
          step = STEPS;
          showPane('level');
        }
      });
      render();
    } else if (t.dataset.option) {
      dispatch({ type: 'choose', option: t.dataset.option }, () => {
        if (narrow()) showPane('peek');
        play();
      });
    } else if (t.dataset.fix !== undefined) {
      dispatch({ type: 'fix' }, () => {
        if (narrow()) showPane('peek');
        play();
      });
    } else if (t.dataset.guess) {
      dispatch({ type: 'predict', guess: t.dataset.guess as Guess }, () => {
        stop();
        step = STEPS;
        render();
        $<HTMLElement>('[data-compare] .compare, [data-tries]', app)?.scrollIntoView({ block: 'nearest' });
        if (lp().done && narrow()) {
          // 手機上過關的說明在「關卡」分頁，讓讀者自己點過去
          const tab = $<HTMLButtonElement>('[data-tab="level"]');
          tab?.focus();
        } else focusAfter = null;
      });
    } else if (t.dataset.nextLevel !== undefined) {
      dispatch({ type: 'go', level: state.level + 1 }, () => {
        focusAfter = null;
        play();
        $<HTMLElement>('[data-title]')?.focus();
      });
    } else if (t.hasAttribute('data-prev')) {
      stop();
      step = Math.max(1, step - 1);
      render();
    } else if (t.hasAttribute('data-next')) {
      stop();
      step = Math.min(target(), step + 1);
      render();
    } else if (t.hasAttribute('data-replay')) {
      play();
    }
  });

  for (const btn of $$<HTMLButtonElement>('.level-btn')) {
    btn.addEventListener('click', () => {
      const i = Number(btn.dataset.level);
      if (!canEnter(state, i) || i === state.level) return;
      dispatch({ type: 'go', level: i }, () => {
        showPane('level');
        play();
      });
    });
  }

  play();
}
