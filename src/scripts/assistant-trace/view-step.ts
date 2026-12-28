/**
 * 走過的路上的一步：第 1 層的那一列（誰做的、做了什麼、幾秒、多少錢），和點開後第 2 層的全部細節
 * （重點數字、送進去和拿回來的原文；找資料的那一步多了切出的詞和排名表）。
 * 這裡只把一個步驟畫成元素，不記任何狀態；哪一步開著、橫條畫多長，由 view-trace.ts 的 Controller 決定。
 */
import type { DetailSection, RetrieveStep, TraceStep } from '../../lib/assistant/types';
import { h } from '../dom';
import { costText, dataFacts, describeStep, nodeOf, statusMark, stepFacts, type Fact } from './describe';
import { count, score, secs } from './format';
import { fill, fillParts, type Strings } from './strings';
import type { Page, RawKit } from './view-raw';

/** 可以展開的那一列右邊的箭頭。「看過程」的那一列（view-trace.ts）也用同一個。 */
export const chev = (): HTMLElement => h('span', { class: 'at-chev', 'aria-hidden': 'true' });

/** 這幾段是送進模型的整包內容，長，預設收起；其餘是這一步的結果，預設打開。 */
const FOLDED = new Set<DetailSection['key']>(['system', 'passages', 'history', 'tools']);

const isWide = (fact: Fact): boolean =>
  fact.wide === true || fact.as === 'verbatim' || fact.value.length > 20 || fact.value.includes('\n');

/** 重點數字：緊湊的兩欄，長的值佔整列。 */
function factGrid(kit: RawKit, facts: readonly Fact[]): HTMLElement {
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
        ? kit.raw(fact.value, undefined, cls)
        : h('span', { class: cls }, fact.value);
    dl.append(
      h(
        'div',
        { 'data-wide': isWide(fact) ? '' : null },
        // 轉真人摘要的欄位名稱是事件帶來的字，不是這一頁的語言時要標出來
        h('dt', { lang: kit.langOf(fact.label) }, fact.label),
        h(
          'dd',
          {},
          value,
          fact.tail ? ' ' : null,
          fact.tail ? kit.raw(fact.tail, undefined, 'mono') : null,
          fact.note ? h('span', { class: 'at-kv__note' }, fact.note) : null,
        ),
      ),
    );
  }
  return dl;
}

/** 可以收合的一段：標題、右邊的小字、內容。 */
interface Fold {
  key: string;
  title: (Node | string)[];
  /** 標題列右邊的小字（token 數、「已放進 context」）；沒有就不畫。 */
  side: string | null;
  body: HTMLElement;
  open: boolean;
}

/** 一段原文：標題列帶 token 數，點標題收合。 */
const fold = ({ key, title, side, body, open }: Fold): HTMLElement =>
  h(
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

const section = ({ S, kit }: Page, sec: DetailSection): HTMLElement =>
  fold({
    key: sec.key,
    title: [S.section[sec.key]],
    side: sec.tokens === undefined ? null : fill(S.unit.about, { n: count(sec.tokens) }),
    body: kit.paper(sec.text, S.section[sec.key], sec.lang),
    open: !FOLDED.has(sec.key),
  });

function rankingTable({ S, kit }: Page, step: RetrieveStep): HTMLElement {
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
              kit.raw(row.name),
              top.has(row.name) ? h('span', { class: 'at-tag' }, R.inContext) : null,
            ),
            h('td', { class: 'at-n' }, score(row.score)),
          ),
        ),
      ),
    ),
  );
}

/** 找資料才有的兩樣：問句切出的詞（一顆一顆的標籤），和放進 context 的每一段原文。 */
function retrieveExtras({ S, kit }: Page, step: RetrieveStep): HTMLElement[] {
  const R = S.retrieve;
  return [
    h(
      'section',
      { class: 'at-sec', 'data-at-section': 'tokens' },
      h('p', { class: 'at-sec__label' }, R.tokens),
      h(
        'ul',
        { class: 'at-toks' },
        step.data.tokens.map((t) => h('li', { 'data-at-raw': '', lang: kit.langOf(t) }, t)),
      ),
    ),
    ...step.data.top.map((p) =>
      fold({
        key: 'passage',
        title: kit.renderParts(fillParts(R.passage, { rank: p.rank, name: [{ raw: p.name }] })),
        side: R.inContext,
        body: kit.paper(p.text, p.name, p.lang),
        open: false,
      }),
    ),
  ];
}

/** 只有手機整片滑出時才看得到的那一列：「回到過程」和這一步的名稱。 */
const sheetHead = (S: Strings, step: TraceStep, title: string): HTMLElement =>
  h(
    'div',
    { class: 'at-sheet__head' },
    h('button', { type: 'button', class: 'at-back', 'data-at-back': '' }, chev(), S.sheet.back),
    h(
      'p',
      { class: 'at-sheet__title' },
      h('span', { class: 'at-who' }, S.actor[step.actor]),
      h('strong', {}, title),
    ),
  );

function stepBody(page: Page, step: TraceStep, title: string): HTMLElement {
  const { S, kit } = page;
  const body = h(
    'div',
    { class: 'at-step__body' },
    sheetHead(S, step, title),
    factGrid(kit, [...stepFacts(S, step), ...dataFacts(S, step)]),
  );
  if (step.kind !== 'retrieve') {
    body.append(...step.sections.map((sec) => section(page, sec)));
    return body;
  }
  // 找資料：切出的詞和排名用資料畫成標籤和表格，取代同一份內容的純文字段落
  body.append(...retrieveExtras(page, step));
  let ranked = false;
  for (const sec of step.sections) {
    if (sec.key === 'tokens') continue;
    if (sec.key === 'ranking') {
      if (!ranked) body.append(rankingTable(page, step));
      ranked = true;
    } else body.append(section(page, sec));
  }
  if (!ranked) body.append(rankingTable(page, step));
  return body;
}

/** 時間線上的一列。open：重畫之前這一步是不是開著；retry：是不是同一個工具失敗後的重試。 */
export function stepRow(
  page: Page,
  step: TraceStep,
  { open, retry }: { open: boolean; retry: boolean },
): HTMLLIElement {
  const { S, kit } = page;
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
    h('span', { class: 'at-step__out' }, kit.renderParts(text.outcome)),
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
    h('details', { class: 'at-step', open }, summary, stepBody(page, step, text.title)),
  );
}
