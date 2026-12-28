/**
 * 每則回答下方的那一張透視窗：收據列（第 0 層）、走過的路（第 1 層）、每一步的細節（第 2 層）。
 * 這裡的 Controller 把骨架組起來、吃合格的事件、每次重畫；一輪的資料怎麼算在 model.ts。
 * 各塊怎麼畫分在旁邊的檔案：標籤 view-chips.ts、一步 view-step.ts、合計 view-totals.ts、
 * 手機整片滑出 view-sheet.ts、原文的標法 view-raw.ts。事件的檢查和接續在 mount-trace.ts。
 */
import type { AssistantEvent, TraceStep } from '../../lib/assistant/types';
import { h } from '../dom';
import { nowPhrase } from './describe';
import { secs, usd } from './format';
import {
  emptyTurn,
  MIN_DRAWABLE_TURN_MS,
  isSettled,
  isRetry,
  reduceTurn,
  shownTotals,
  stopTurn,
  sumSteps,
  timeBars,
  type TurnModel,
} from './model';
import { fill, type Strings } from './strings';
import { Chips } from './view-chips';
import type { Page } from './view-raw';
import { wireSheet } from './view-sheet';
import { chev, stepRow } from './view-step';
import { totalsBlock } from './view-totals';

/** 收據列上跳動的秒數多久更新一次（毫秒）。顯示到小數一位，所以 0.1 秒一次。 */
const CLOCK_TICK_MS = 100;

let serial = 0;

/** 一則回答下面的那一張透視窗：吃合格的事件，畫出三層。 */
export class Controller {
  model: TurnModel = emptyTurn();
  private readonly id = `at-${(serial += 1)}`;
  private readonly lead = h('span', { class: 'at__lead' });
  private readonly status = h('span', { class: 'at__status', role: 'status' });
  private readonly cost = h('span', { class: 'at__cost at-n', 'data-at-total': 'cost' });
  private readonly time = h('span', { class: 'at__time at-n', 'data-at-total': 'time' });
  private readonly toggle = h('summary', { class: 'at__toggle' });
  private readonly axisEnd = h('span', { class: 'at-n' });
  private readonly flat = h('p', { class: 'at-flat', 'data-at-flat-note': '' });
  private readonly list = h('ol', { class: 'at__steps' });
  private readonly totals = h('div', { class: 'at__totals' });
  private readonly chips: Chips;
  private readonly root: HTMLElement;
  private readonly rows = new Map<string, HTMLLIElement>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private resumedAt = 0;
  /** 這一輪到目前為止跑了多久（毫秒），不含停下來等確認的時間。 */
  private elapsedMs = 0;
  /** 格式不對、沒有顯示的事件有幾個。 */
  private skipped = 0;

  private readonly page: Page;
  private readonly S: Strings;

  constructor(page: Page, container: HTMLElement) {
    const { S } = page;
    this.page = page;
    this.S = S;
    this.chips = new Chips(page, `${this.id}-ref`, (shown) => {
      this.root.dataset['atLead'] = shown ? 'show' : 'hide';
    });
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
        this.chips.list,
        h('span', { class: 'at__nums' }, this.status, this.cost, this.time),
      ),
      this.chips.detail,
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
    wireSheet(this.list, this.root);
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

  /** 收到格式不對的事件：不進時間線、不進合計，只在合計下面照實說有幾個。 */
  skip(count = 1): void {
    this.skipped += count;
    this.renderTotals();
  }

  private upsert(step: TraceStep): void {
    const old = this.rows.get(step.id);
    const index = this.model.steps.findIndex((s) => s.id === step.id);
    const row = stepRow(this.page, step, {
      open: old?.querySelector('details')?.open ?? false,
      retry: isRetry(this.model.steps, index),
    });
    if (old) old.replaceWith(row);
    else this.list.append(row);
    this.rows.set(step.id, row);
  }

  private render(): void {
    this.root.dataset['atState'] = this.model.phase;
    this.renderReceipt();
    this.renderBars();
    this.renderTotals();
  }

  /** 收據列：參考了什麼、現在走到哪、花費、秒數。 */
  private renderReceipt(): void {
    const { S, model } = this;
    const { phase } = model;
    const { totals } = shownTotals(model);
    const refCount = this.chips.update(model.steps);
    this.lead.textContent = refCount ? S.receipt.lead : isSettled(phase) ? S.receipt.none : '';
    this.lead.dataset['none'] = String(refCount === 0);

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
    // 花費和秒數出現或消失，標籤能用的寬度就變了
    this.chips.fit();
  }

  /** 時間橫條。整輪太短就不畫比例橫條：1 毫秒的那一步不該佔滿整條。 */
  private renderBars(): void {
    const { S, model } = this;
    const bars = timeBars(model);
    this.root.dataset['atFlat'] =
      bars.state === 'drawn' ? 'false' : bars.state === 'none' ? 'true' : 'pending';
    this.flat.textContent =
      bars.state === 'none' ? fill(S.axis.flat, { limit: secs(S, MIN_DRAWABLE_TURN_MS) }) : '';
    for (const [id, row] of this.rows) {
      const span = bars.spans.get(id);
      if (span) {
        row.style.setProperty('--at-start', span.start.toFixed(4));
        row.style.setProperty('--at-len', span.len.toFixed(4));
      } else {
        row.style.removeProperty('--at-start');
        row.style.removeProperty('--at-len');
      }
    }
    this.axisEnd.textContent = secs(S, Math.max(shownTotals(model).totals.ms, sumSteps(model.steps).ms));
  }

  private renderTotals(): void {
    this.totals.replaceChildren(...totalsBlock(this.S, this.model, this.skipped));
  }

  /** 進行中每 0.1 秒更新收據列的秒數；停下來（等確認、結束）就把這一段記進已經跑的時間。 */
  private clock(running: boolean): void {
    const now = () => (typeof performance === 'undefined' ? Date.now() : performance.now());
    if (running && this.timer === undefined) {
      this.resumedAt = now();
      const tick = () => {
        this.time.textContent = fill(this.S.unit.secs, {
          n: ((this.elapsedMs + now() - this.resumedAt) / 1000).toFixed(1),
        });
      };
      tick();
      this.timer = setInterval(tick, CLOCK_TICK_MS);
    } else if (!running && this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
      this.elapsedMs += now() - this.resumedAt;
    }
  }
}
