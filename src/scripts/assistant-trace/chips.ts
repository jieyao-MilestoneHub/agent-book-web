/** 收據列的標籤：這一輪參考了哪些文件、用了哪些工具，以及一行放不下時收成「+N」。純函式。 */
import type { Passage, ToolStep, TraceStep } from '../../lib/assistant/types';

export type Ref =
  | { type: 'doc'; key: string; passage: Passage }
  | { type: 'tool'; key: string; name: string; steps: ToolStep[] };

/** 照出現的順序；同一段文件、同一個工具只出現一顆。 */
export function collectRefs(steps: readonly TraceStep[]): Ref[] {
  const refs: Ref[] = [];
  for (const step of steps) {
    if (step.kind === 'retrieve') {
      for (const passage of step.data.top) {
        const key = `doc:${passage.kb}:${passage.name}`;
        if (!refs.some((r) => r.key === key)) refs.push({ type: 'doc', key, passage });
      }
    } else if (step.kind === 'tool') {
      const key = `tool:${step.data.call.name}`;
      const found = refs.find((r) => r.key === key);
      if (found?.type === 'tool') found.steps.push(step);
      else refs.push({ type: 'tool', key, name: step.data.call.name, steps: [step] });
    }
  }
  return refs;
}

/**
 * 一行放得下幾顆。全部放得下就全放；放不下時要留位置給「+N」，而且第一顆一定留著（由 CSS 截短）。
 */
export function fitCount(
  widths: readonly number[],
  available: number,
  moreWidth: number,
  gap: number,
): number {
  const n = widths.length;
  if (n === 0) return 0;
  const all = widths.reduce((a, b) => a + b, 0) + gap * (n - 1);
  if (all <= available) return n;
  let used = 0;
  let fit = 0;
  for (let i = 0; i < n - 1; i += 1) {
    used += (widths[i] ?? 0) + gap;
    if (used + moreWidth > available) break;
    fit = i + 1;
  }
  return Math.max(1, fit);
}

/** 「運費說明・運費」的前半是文件名稱。沒有分隔符號時整個名稱就是文件。 */
export const docOf = (name: string): string => name.split('・')[0] ?? name;
