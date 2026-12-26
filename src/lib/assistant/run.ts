/**
 * 跑一輪對話的進入點：agent 線負責。
 * 這是整合分支放的佔位版本，只回報「還沒接上」，讓另外兩條線的畫面跑得起來。
 */
import type { CreateRunTurn } from './contract';

export const createRunTurn: CreateRunTurn = async () => async (input, onEvent) => {
  const turn = input.state.turn + 1;
  onEvent({ type: 'turn-start', turn, mode: 'offline', model: 'rules' });
  onEvent({ type: 'fallback', reason: 'unconfigured' });
  onEvent({
    type: 'answer',
    answer: { role: input.state.role, source: 'fixed', text: '…', papers: [], actions: [] },
  });
  onEvent({ type: 'state', state: { ...input.state, turn } });
  onEvent({
    type: 'turn-end',
    turn,
    totals: { modelCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, ms: 0 },
  });
};
