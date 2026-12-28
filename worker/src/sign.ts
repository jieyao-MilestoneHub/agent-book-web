/**
 * 對話狀態的簽章（docs/assistant-security.md 的 R5）。
 *
 * 對話狀態放在讀者的瀏覽器裡，每一輪帶上來，所以任何人都可以改它。Worker 回傳狀態時用只有自己知道的金鑰
 * （secret STATE_KEY）簽章；下一次帶上來的狀態簽章對得上，才相信裡面的對話紀錄、摘要和「等確認」。
 * 對不上就當成一段新對話：這一句照常跑入口檢查，偽造的歷史進不了模型，偽造的「等確認」也接不下去。
 *
 * 簽章是 HMAC-SHA256，寫成「到期時間.十六進位的簽章」放在 state.sig。到期時間也在簽的內容裡，改了就對不上。
 */
import type { ConversationState } from '../../src/lib/assistant/types';

/** 簽章的有效時間。一段對話放著超過這麼久，就從新的一句開始。 */
export const STATE_TTL_MS = 12 * 60 * 60 * 1000;

const encoder = new TextEncoder();

/** 鍵照字母排序的 JSON：瀏覽器重新序列化之後鍵的順序可能不同，簽的內容不能跟著變。 */
export const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};

/** HMAC-SHA256 的金鑰。限流的每日鹽（rate.ts）也用它。 */
export const hmacKey = (secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);

/** 簽的內容：到期時間加上去掉簽章欄位的狀態。 */
const payload = (state: ConversationState, expiresAtMs: number): Uint8Array<ArrayBuffer> => {
  const { sig: _sig, ...unsigned } = state;
  void _sig;
  return encoder.encode(`${expiresAtMs}\n${canonicalJson(unsigned)}`);
};

export const toHex = (bytes: ArrayBuffer): string =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** 十六進位字串轉成位元組；格式不對回 undefined。 */
const fromHex = (hex: string): Uint8Array<ArrayBuffer> | undefined => {
  if (!/^(?:[0-9a-f]{2})+$/.test(hex)) return undefined;
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
};

/** 回傳帶著新簽章的狀態。 */
export const signState = async (
  state: ConversationState,
  stateKey: string,
  nowMs: number,
): Promise<ConversationState> => {
  const expiresAtMs = nowMs + STATE_TTL_MS;
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(stateKey, 'sign'), payload(state, expiresAtMs));
  return { ...state, sig: `${expiresAtMs}.${toHex(mac)}` };
};

/** 這份狀態是不是這個 Worker 簽的、而且還沒到期。比對由 Web Crypto 做，花的時間不會洩漏對了幾個字。 */
export const isStateTrusted = async (
  state: ConversationState,
  stateKey: string,
  nowMs: number,
): Promise<boolean> => {
  if (typeof state.sig !== 'string') return false;
  const [expiry, hex, ...rest] = state.sig.split('.');
  if (!expiry || !hex || rest.length) return false;
  if (!/^\d{1,16}$/.test(expiry)) return false;
  const expiresAtMs = Number(expiry);
  const mac = fromHex(hex);
  if (!mac || nowMs > expiresAtMs) return false;
  return crypto.subtle.verify('HMAC', await hmacKey(stateKey, 'verify'), mac, payload(state, expiresAtMs));
};
