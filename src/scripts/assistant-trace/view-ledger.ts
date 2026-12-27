/** 視窗底部的花費列：整段對話的合計、今天全站的額度、為什麼沒有接模型、下載完整紀錄。 */
import type { MountLedger } from '../../lib/assistant/contract';
import type { AssistantEvent } from '../../lib/assistant/types';
import { h } from '../dom';
import { secs, usd, usdCap, usdCents } from './format';
import { checkEvent, checkEvents } from './guard';
import { ledgerOf } from './ledger-model';
import { fill, type Strings } from './strings';

const FILE_NAME = 'ask-xiaoqing-trace.json';

export function createMountLedger(S: Strings): MountLedger {
  const L = S.ledger;
  return (container) => {
    /** 收到的每一個事件，原樣留著給下載用；合計只用其中合格的。 */
    let received: AssistantEvent[] = [];
    /** 合格的事件和不合格的個數。每個事件進來時檢查一次（guard.ts），不是每次重畫都重查。 */
    let checked = checkEvents(received);
    const why = h('p', { class: 'al__why', 'data-al': 'fallback', hidden: true });
    const conversation = h('span', { class: 'al__conv at-n', 'data-al': 'conversation' });
    const budget = h('span', { class: 'al__day at-n', 'data-al': 'budget' });
    const bar = h('progress', { class: 'al__bar', max: '1', value: '0', 'aria-label': L.progress });
    const bad = h('p', { class: 'al__note', 'data-al': 'skipped', hidden: true });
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
            bad,
            download,
            h('p', { class: 'al__note' }, L.downloadNote),
          ),
        ),
      ),
    );

    download.addEventListener('click', () => {
      // 在瀏覽器裡用 Blob 產生檔案：不送出任何請求，CSP 也不受影響
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(received, null, 2)], { type: 'application/json' }),
      );
      const link = h('a', { href: url, download: FILE_NAME, hidden: true });
      container.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    const render = () => {
      // 後端送來的事件不能信：格式不對的不算進合計，只照實說有幾個
      const model = ledgerOf(checked.events);
      bad.hidden = checked.skipped === 0;
      bad.textContent = fill(L.skipped, { n: checked.skipped });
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
      // 上限是 0 的額度畫不出量表（progress 的 max 必須大於 0），只留文字
      bar.hidden = !model.budget || model.budget.capUsd === 0;
      if (model.budget && model.budget.capUsd > 0) {
        bar.max = model.budget.capUsd;
        bar.value = Math.min(model.budget.spentUsd, model.budget.capUsd);
      }
      why.hidden = !model.fallback;
      why.textContent = model.fallback ? L.fallback[model.fallback] : '';
    };
    render();

    return {
      push(event) {
        received.push(event);
        const valid = checkEvent(event);
        if (valid) checked.events.push(valid);
        else checked.skipped += 1;
        render();
      },
      restore(list) {
        received = [...list];
        checked = checkEvents(received);
        render();
      },
    };
  };
}
