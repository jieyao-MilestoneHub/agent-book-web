/**
 * Worker 的回應只有三種：一段 JSON、CORS 預檢的空回應、一輪對話的事件串流。
 * 三種都從這裡做，所以每一個回應一定帶同一組標頭（docs/assistant-security.md 的 R14），不會有哪一條路漏掉。
 */

/** 每個回應都帶：不讓任何地方快取、不讓瀏覽器猜內容的類型、不把來源網址帶出去。 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

/** 預檢的結果瀏覽器可以記多久（秒）。 */
const PREFLIGHT_MAX_AGE_S = 86_400;

/** 一段 JSON。錯誤只給固定的代碼，例如 { error: 'too-large' }。 */
export const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...headers },
  });

/** CORS 預檢通過：只允許 POST 和 content-type 這一個標頭。 */
export const preflight = (cors: Record<string, string>): Response =>
  new Response(null, {
    status: 204,
    headers: {
      ...SECURITY_HEADERS,
      ...cors,
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'access-control-max-age': String(PREFLIGHT_MAX_AGE_S),
    },
  });

/** 一輪對話的事件串流：一行一個事件的 NDJSON。 */
export const eventStream = (body: ReadableStream<Uint8Array>, cors: Record<string, string>): Response =>
  new Response(body, {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', ...SECURITY_HEADERS, ...cors },
  });
