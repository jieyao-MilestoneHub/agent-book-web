/**
 * Worker 的每一個回應都帶同一組標頭（docs/assistant-security.md 的 R14）：
 * 不讓任何地方快取、不讓瀏覽器猜內容的類型、不把來源網址帶出去。CORS 只回完全相符的那一個來源。
 */
import { describe, expect, it } from 'vitest';
import { MAX_BODY_BYTES } from '../../../worker/src/config';
import { turnInput } from '../assistant/helpers';
import { ADMIN_TOKEN, ORIGIN, setup, shippingModel } from './helpers';

const REQUIRED: Record<string, string> = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

describe('每個回應都帶 no-store、nosniff、no-referrer', () => {
  const env = setup({ model: shippingModel(), ratePerMinute: 4 });
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    env.request('/chat', env.chatInit(body, headers));
  const paths: [string, number, () => Promise<Response>][] = [
    ['一輪對話的串流', 200, () => post(turnInput('運費多少？'))],
    ['格式不對', 400, () => post({ ...turnInput('運費多少？'), locale: 'ja' })],
    ['不是 JSON', 400, () => post('{')],
    ['請求太大', 413, () => post(' '.repeat(MAX_BODY_BYTES + 1))],
    ['一分鐘內第五次', 429, () => post(turnInput('運費多少？'))],
    ['別的來源', 403, () => post(turnInput('運費多少？'), { origin: 'https://evil.example' })],
    ['預檢', 204, () => env.request('/chat', { method: 'OPTIONS', headers: { origin: ORIGIN } })],
    [
      '別的來源的預檢',
      403,
      () => env.request('/chat', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }),
    ],
    ['GET /chat', 405, () => env.request('/chat', { headers: { origin: ORIGIN } })],
    ['不存在的路徑', 404, () => env.request('/nope')],
    ['沒帶管理金鑰', 401, () => env.request('/admin/faq')],
    [
      '管理金鑰正確',
      200,
      () => env.request('/admin/faq', { headers: { authorization: `Bearer ${ADMIN_TOKEN}` } }),
    ],
  ];

  it.each(paths)('%s（%i）', async (_name, status, send) => {
    const response = await send();
    expect(response.status).toBe(status);
    for (const [name, value] of Object.entries(REQUIRED))
      expect(response.headers.get(name), name).toBe(value);
  });
});

describe('CORS', () => {
  it('只回完全相符的那一個來源；不帶 credentials，不用萬用字元', async () => {
    const { request, chatInit } = setup({ model: shippingModel() });
    const ok = await request('/chat', chatInit(turnInput('運費多少？')));
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
    expect(ok.headers.get('vary')).toBe('Origin');
  });

  it.each(['https://evil.example', 'https://agentmap.example.evil.example', 'null', '*'])(
    '來源是 %s：回 403，不回任何 CORS 標頭',
    async (origin) => {
      const { request, chatInit } = setup({ model: shippingModel() });
      const response = await request('/chat', chatInit(turnInput('運費多少？'), { origin }));
      expect(response.status).toBe(403);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
    },
  );
});
