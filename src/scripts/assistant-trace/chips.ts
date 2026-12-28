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
  { available, moreWidth, gap }: { available: number; moreWidth: number; gap: number },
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

/** 名稱裡文件和小標之間的分隔：中文是「・」，英文是冒號加空白。 */
const SEPS = ['・', ': '];

/**
 * 「九站在學什麼・02 找資料：RAG」切成文件名、分隔符號、小標。切在第一個分隔符號；
 * 沒有分隔符號時整個名稱都是小標（doc 是空的）。三段接起來就是原來的名稱。
 */
export function splitName(name: string): { doc: string; sep: string; title: string } {
  let at = -1;
  let sep = '';
  for (const s of SEPS) {
    const i = name.indexOf(s);
    if (i > 0 && (at < 0 || i < at)) {
      at = i;
      sep = s;
    }
  }
  if (at < 0 || at + sep.length >= name.length) return { doc: '', sep: '', title: name };
  return { doc: name.slice(0, at), sep, title: name.slice(at + sep.length) };
}

/** 「運費說明・運費」的前半是文件名稱。沒有分隔符號時整個名稱就是文件。 */
export const docOf = (name: string): string => splitName(name).doc || name;

/**
 * 分成兩段的標籤沒被截短時有多寬：每一段的寬度加起來，再加內距和邊框。
 * 多留 1px：瀏覽器量出來的寬度是整數，實際的字可能多出不到 1px。
 */
export const pillWidthPx = (size: { partsPx: readonly number[]; padPx: number; borderPx: number }): number =>
  size.partsPx.reduce((sum, part) => sum + part, 0) + size.padPx + size.borderPx + 1;
