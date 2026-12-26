/** 視窗底部的花費列：整段對話的合計、今天全站的額度、為什麼沒有接模型、下載完整紀錄。 */
import type { MountLedger } from '../../lib/assistant/contract';
import type { AssistantEvent } from '../../lib/assistant/types';
import { h } from '../dom';
import { secs, usd, usdCap, usdCents } from './format';
import { ledgerOf } from './ledger-model';
import { fill, type Strings } from './strings';

const FILE_NAME = 'ask-xiaoqing-trace.json';

export function createMountLedger(S: Strings): MountLedger {
  const L = S.ledger;
  return (container) => {
    let events: AssistantEvent[] = [];
    const why = h('p', { class: 'al__why', 'data-al': 'fallback', hidden: true });
    const conversation = h('span', { class: 'al__conv at-n', 'data-al': 'conversation' });
    const budget = h('span', { class: 'al__day at-n', 'data-al': 'budget' });
    const bar = h('progress', { class: 'al__bar', max: '1', value: '0', 'aria-label': L.progress });
    const download = h('button', { type: 'button', class: 'linkbtn', 'data-al': 'download' }, L.download);
    container.replaceChildren(
      h(
        'div',
        { class: 'al' },
        why,
        h(
          'details',
          { class: 'al__box' },
          h(
            'summary',
            { class: 'al__sum' },
            h('span', { class: 'al__line' }, conversation, budget),
            h('span', { class: 'at-chev', 'aria-hidden': 'true' }),
            bar,
          ),
          h(
            'div',
            { class: 'al__more' },
            h('p', {}, L.how),
            download,
            h('p', { class: 'al__note' }, L.downloadNote),
          ),
        ),
      ),
    );

    download.addEventListener('click', () => {
      // 在瀏覽器裡用 Blob 產生檔案：不送出任何請求，CSP 也不受影響
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(events, null, 2)], { type: 'application/json' }),
      );
      const link = h('a', { href: url, download: FILE_NAME, hidden: true });
      container.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    const render = () => {
      const model = ledgerOf(events);
      // 只有花費用粗體：整句照字串的順序，金額那一段另外包起來
      const [before = '', after = ''] = L.conversation.split('{cost}');
      conversation.replaceChildren(
        before,
        h('strong', {}, usd(model.costUsd)),
        fill(after, { secs: secs(S, model.ms) }),
      );
      budget.textContent = model.budget
        ? fill(L.budget, { spent: usdCents(model.budget.spentUsd), cap: usdCap(model.budget.capUsd) })
        : L.noBudget;
      bar.hidden = !model.budget;
      if (model.budget) {
        bar.max = model.budget.capUsd;
        bar.value = Math.min(model.budget.spentUsd, model.budget.capUsd);
      }
      why.hidden = !model.fallback;
      why.textContent = model.fallback ? L.fallback[model.fallback] : '';
    };
    render();

    return {
      push(event) {
        events.push(event);
        render();
      },
      restore(list) {
        events = [...list];
        render();
      },
    };
  };
}
