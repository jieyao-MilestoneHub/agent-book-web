/**
 * 瀏覽器送來的對話狀態，哪些可以信（docs/assistant-security.md 的 R5）。
 *
 * 簽章對得上（sign.ts）：整份照用。
 * 對不上：這一句有文字，就丟掉對話紀錄、摘要和等確認，當成新對話的第一句，入口檢查照跑；
 * 這一次只是在回覆確認、沒有文字可以重新檢查，就整個不接，瀏覽器會用自己手上的狀態在本地接續。
 * 丟掉的東西裡有先前的對話時，回傳的 restarted 是 true：畫面要照實告訴讀者這一句是從頭開始的。
 */
import type { ConversationState, TurnInput } from '../../src/lib/assistant/types';
import { initialState } from '../../src/lib/assistant/state';
import { isStateTrusted } from './sign';

/**
 * 簽章對不上時留下來的狀態：對話紀錄、摘要、等確認、轉真人的原因都丟掉，後台資料換回一開始的樣子
 * （裡面的文字會進系統提示和工具結果，沒驗證過不能用）。回合數留著，步驟編號才不會跟畫面上已有的重複。
 */
export const withoutUntrusted = (state: ConversationState): ConversationState => ({
  ...initialState(),
  role: state.role,
  turn: state.turn,
});

/**
 * 等確認時留在狀態裡的模型呼叫次數：不是 0 到上限之間的整數，就當成已經用完。
 * 簽章有效的狀態是 Worker 自己寫的，照理不會走到這裡；這是金鑰外流時的最後一層。
 */
const clampModelCalls = (state: ConversationState, maxModelCalls: number): ConversationState => {
  const scratch = state.pending?.scratch;
  if (!state.pending || !scratch || typeof scratch !== 'object') return state;
  const { modelCalls } = scratch as { modelCalls?: unknown };
  const valid =
    Number.isInteger(modelCalls) && (modelCalls as number) >= 0 && (modelCalls as number) <= maxModelCalls;
  if (valid) return state;
  return { ...state, pending: { ...state.pending, scratch: { ...scratch, modelCalls: maxModelCalls } } };
};

/** 這一輪真正要用的輸入。 */
export interface Trusted {
  input: TurnInput;
  /** 送來的狀態裡有先前的對話，但簽章對不上，所以這一句被當成新對話的第一句。 */
  restarted: boolean;
}

/** 這份狀態裡有沒有先前的對話：有對話紀錄、已經過了至少一輪，或有摘要。 */
const hasHistory = (state: ConversationState): boolean =>
  state.messages.length > 0 || state.turn > 0 || !!state.summary;

/** 回 undefined 是這一次不接（沒有可信的東西可以接續）。 */
export const trustedInput = async (
  input: TurnInput,
  stateKey: string,
  nowMs: number,
  maxModelCalls: number,
): Promise<Trusted | undefined> => {
  if (await isStateTrusted(input.state, stateKey, nowMs))
    return { input: { ...input, state: clampModelCalls(input.state, maxModelCalls) }, restarted: false };
  if (!input.message.trim()) return undefined;
  // 有文字：連同對不上的確認一起丟掉，只留這一句
  const { confirm: _confirm, ...rest } = input;
  void _confirm;
  return { input: { ...rest, state: withoutUntrusted(input.state) }, restarted: hasHistory(input.state) };
};
