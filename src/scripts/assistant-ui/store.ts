/**
 * 對話存在 sessionStorage：換頁還在，關掉分頁就清掉。
 * 每一輪存讀者的那句話、這一輪收到的全部事件、讀者對確認的回答。
 */
import { SESSION_KEY } from '../../lib/assistant/contract';
import type { AssistantEvent, ConversationState } from '../../lib/assistant/types';

export interface SavedTurn {
  ask: string;
  events: AssistantEvent[];
  /** 確認的編號 → 讀者按了確認（true）或先不要（false）。 */
  decisions: Record<string, boolean>;
}

export interface Saved {
  v: 1;
  state: ConversationState;
  turns: SavedTurn[];
}

export function loadSaved(): Saved | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<Saved> | null;
    if (!data || data.v !== 1 || data.state?.v !== 1 || !Array.isArray(data.turns)) return null;
    const ok = data.turns.every(
      (t) => typeof t?.ask === 'string' && Array.isArray(t.events) && typeof t.decisions === 'object',
    );
    return ok ? (data as Saved) : null;
  } catch {
    return null;
  }
}

export function save(state: ConversationState, turns: SavedTurn[]): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ v: 1, state, turns } satisfies Saved));
  } catch {
    // 存不進去（空間滿了、瀏覽器不給存）：這一頁的對話照常，只是換頁後不會還原
  }
}
