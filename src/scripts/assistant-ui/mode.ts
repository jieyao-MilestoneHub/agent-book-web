/**
 * 標題列第二行的字：這一輪有沒有接模型。接了就寫出是哪一個模型，沒接就寫出為什麼退回固定規則。
 * 只算文字，不碰畫面；畫面由 assistant-panel.ts 的 showMode() 更新。
 */
import type { FallbackReason, Mode } from '../../lib/assistant/types';
import { fill, type Strings } from './strings';

/** 現在的模式。第一輪開始之前還不知道有沒有接模型，mode 是 null。 */
export interface ModeNow {
  mode: Mode | null;
  /** 接了模型時，是哪一個。 */
  model?: string | undefined;
  /** 沒接模型時，退回的原因；空的表示這個網站本來就沒接。 */
  reason?: FallbackReason | undefined;
}

/** 表裡自己有這個鍵才回它的字；「constructor」這種每個物件都繼承到的名字不算。 */
const lookup = (table: Record<string, string>, key: string): string | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

export const modeLine = (s: Strings, now: ModeNow): string => {
  if (now.mode === 'live') return now.model ? fill(s.mode.live, { model: now.model }) : s.mode.liveNoModel;
  // 原因是後端送來的，現場收到時沒有對照過列舉值：不認得的就只說沒有接模型，不把 undefined 印出來
  const why = now.reason ? lookup(s.fallback, now.reason) : undefined;
  return why ? fill(s.mode.offlineBecause, { reason: why }) : s.mode.offline;
};
