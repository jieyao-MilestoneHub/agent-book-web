/**
 * 時間線最下面的合計：秒數和花費對齊上面每一列的欄位，下面是模型呼叫與 token，
 * 再來是花費的佔比，最後是核對（回報的合計跟各步驟加起來對不對得上）和沒有顯示的壞事件個數。
 * 數字全部來自 model.ts 算好的結果，這裡只排版；對不上就照實寫，不修成好看的。
 */
import { h } from '../dom';
import { describeStep, mismatchText } from './describe';
import { count, percent, secs, usd } from './format';
import { costSegments, reconcile, shownTotals, waitMs, type TurnModel } from './model';
import { fill, type Strings } from './strings';

/** 花費的佔比：一條依比例分段的橫條，每一段是一次有花費的步驟；下面一句說最大的那一段是哪一步。 */
function costSplit(S: Strings, model: TurnModel): HTMLElement[] {
  const segments = costSegments(model.steps);
  if (segments.length === 0) return [];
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
  return [
    bar,
    h(
      'p',
      { class: 'at-total__note', 'data-at-split': String(segments.length) },
      segments.length === 1
        ? fill(S.totals.splitOne, { title })
        : fill(S.totals.split, { n: segments.length, title, pct: percent(top?.share ?? 0) }),
    ),
  ];
}

/** 核對的那一句。還沒收到 turn-end 的不核對：那時的合計本來就是各步驟加起來的。 */
function checkNote(S: Strings, model: TurnModel): HTMLElement[] {
  const { partial, tailOnly } = shownTotals(model);
  // 跑到一半退回：回傳的合計漏了退回之前的步驟，上面的數字是全部步驟加起來的
  if (tailOnly) return [h('p', { class: 'at-total__note', 'data-at-check': 'tail' }, S.totals.tail)];
  if (partial) return [];
  const diffs = reconcile(model);
  const wait = waitMs(model.steps);
  return [
    h(
      'p',
      { class: 'at-total__note', 'data-at-check': diffs.length ? 'mismatch' : 'match' },
      diffs.length ? diffs.map((m) => mismatchText(S, m, wait)).join(' ') : S.totals.match,
    ),
  ];
}

/** 合計那一塊的每一行。skipped：格式不對、沒有顯示的事件有幾個。 */
export function totalsBlock(S: Strings, model: TurnModel, skipped: number): HTMLElement[] {
  const { totals, partial } = shownTotals(model);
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
  const out = [line, usage, ...costSplit(S, model), ...checkNote(S, model)];
  if (skipped > 0)
    out.push(
      h(
        'p',
        { class: 'at-total__note', 'data-at-skipped': String(skipped) },
        fill(S.totals.skipped, { n: skipped }),
      ),
    );
  return out;
}
