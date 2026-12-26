/**
 * 透視窗：每則回答下方的收據列與過程、視窗底部的花費列。trace 線負責。
 * 這是整合分支放的佔位版本：只顯示步數、花費、秒數。
 */
import type { CreateTraceKit } from '../lib/assistant/contract';

export const createTraceKit: CreateTraceKit = async () => ({
  mountTrace(container) {
    let steps = 0;
    return {
      push(event) {
        if (event.type === 'step') steps += 1;
        if (event.type === 'turn-end')
          container.textContent = `${steps} · US$${event.totals.costUsd.toFixed(4)} · ${(event.totals.ms / 1000).toFixed(1)}s`;
      },
      finish() {},
    };
  },
  mountLedger(container) {
    let cost = 0;
    const push: ReturnType<Awaited<ReturnType<CreateTraceKit>>['mountLedger']>['push'] = (event) => {
      if (event.type === 'turn-end') cost += event.totals.costUsd;
      container.textContent = `US$${cost.toFixed(4)}`;
    };
    return { push, restore: (events) => events.forEach(push) };
  },
});
