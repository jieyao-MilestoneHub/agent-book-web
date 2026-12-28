/**
 * 把透視窗掛到每則回答下面的容器上（契約的 mountTrace）。這裡管兩件事；畫面在 view-trace.ts（一張透視窗）
 * 和它用到的 view-step.ts、view-chips.ts、view-totals.ts、view-sheet.ts、view-raw.ts：
 *   1. 後端送來的事件先過 guard.ts。格式不對的不進畫面，只記下有幾個。
 *   2. 等讀者按確認的那一輪，按下之後視窗會另開一個容器；新容器收到的事件接回原本那一張。
 */
import type { MountTrace } from '../../lib/assistant/contract';
import { checkEvent } from './guard';
import type { Strings } from './strings';
import { rawKit, type Page } from './view-raw';
import { Controller } from './view-trace';

/** locale：這一頁的語言，決定事件帶來的中文原文在英文頁上要不要標 lang。 */
export function createMountTrace(S: Strings, locale: string): MountTrace {
  const page: Page = { S, kit: rawKit(locale) };
  /** 停在等確認、還沒結束的那一輪。 */
  let pending: Controller | null = null;
  return (container) => {
    let ctl: Controller | null = null;
    /** 透視窗還沒建起來就收到的壞事件，建好之後補記。 */
    let skippedEarly = 0;
    return {
      push(received) {
        const event = checkEvent(received);
        if (!event) {
          if (ctl) ctl.skip();
          else skippedEarly += 1;
          return;
        }
        if (event.type === 'turn-start') pending = null;
        if (!ctl) {
          if (pending) {
            // 新容器收到的不是新的一輪，而是等確認那一輪的後續
            ctl = pending;
            ctl.moveTo(container);
          } else ctl = new Controller(page, container);
          if (skippedEarly > 0) ctl.skip(skippedEarly);
          skippedEarly = 0;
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
