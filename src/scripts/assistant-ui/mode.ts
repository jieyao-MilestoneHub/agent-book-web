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

export const modeLine = (s: Strings, now: ModeNow): string => {
  if (now.mode === 'live') return now.model ? fill(s.mode.live, { model: now.model }) : s.mode.liveNoModel;
  return now.reason ? fill(s.mode.offlineBecause, { reason: s.fallback[now.reason] }) : s.mode.offline;
};
