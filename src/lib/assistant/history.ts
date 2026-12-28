/**
 * 對話紀錄裡，哪些可以再給模型看（docs/assistant-security.md 的 R6）。
 *
 * 被入口擋下的那一句和固定的拒絕，會留在對話紀錄裡給讀者看，但不能在下一輪跟著歷史送進模型：
 * 那一句就是因為可能在操縱模型才被擋下的。認得出來的依據是它後面接著的那一則固定拒絕。
 */
import { BLOCK_TEXT } from './guards';
import type { ChatMessage } from './types';

/** 去掉被擋下的那幾組（讀者的那一句加上固定的拒絕），其餘照原本的順序。 */
export const withoutBlocked = (messages: ChatMessage[]): ChatMessage[] =>
  messages.filter((message, i) => {
    const isRefusal = message.from === 'assistant' && message.text === BLOCK_TEXT;
    const next = messages[i + 1];
    const wasRefused = message.from === 'reader' && next?.from === 'assistant' && next.text === BLOCK_TEXT;
    return !isRefusal && !wasRefused;
  });
