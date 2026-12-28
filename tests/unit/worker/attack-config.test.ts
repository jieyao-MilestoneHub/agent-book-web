/**
 * 攻擊測試：設定不合格的 Worker（docs/assistant-security.md 的 R2）。
 *
 * 部署的人把來源設成萬用字元、忘了改成 https、或金鑰太短，都不能變成「放寬了還照樣接模型」：
 * /chat 只回 fallback，/admin/faq 回 401，模型一次都不會被呼叫。
 */
import { describe, expect, it } from 'vitest';
import { configProblems, MIN_SECRET_CHARS } from '../../../worker/src/readiness';
import { turnInput } from '../assistant/helpers';
import { ADMIN_TOKEN, ORIGIN, setup, shippingModel, type SetupOptions } from './helpers';

const SHORT = 'k'.repeat(MIN_SECRET_CHARS - 1);

/** 用這份設定問一句、再用正確的管理金鑰讀常見問答。 */
const probe = async (options: SetupOptions) => {
  const model = shippingModel();
  const { post, request } = setup({ ...options, model });
  const chat = await post(turnInput('運費多少？'));
  const admin = await request('/admin/faq', {
    headers: { authorization: `Bearer ${options.adminToken ?? ADMIN_TOKEN}` },
  });
  return { chat, admin, modelCalls: model.requests.length };
};

describe('設定不合格就不啟動模型', () => {
  it.each<[string, SetupOptions]>([
    ['來源清單裡有萬用字元', { allowedOrigin: `${ORIGIN}, *` }],
    ['來源清單裡有一個帶萬用字元的網域', { allowedOrigin: `${ORIGIN}, https://*.example` }],
    ['來源清單裡有一個不是 https 的網站', { allowedOrigin: `${ORIGIN}, http://agentmap.example` }],
    ['來源清單裡有一個冒充本機的網域', { allowedOrigin: `${ORIGIN}, http://localhost.evil.example` }],
    ['來源寫成帶路徑的網址', { allowedOrigin: `${ORIGIN}, https://agentmap.example/app` }],
    ['管理金鑰少一個字', { adminToken: SHORT }],
    ['簽章金鑰少一個字', { stateKey: SHORT }],
  ])('%s：/chat 只回 fallback，/admin/faq 回 401，模型沒被呼叫', async (_name, options) => {
    const { chat, admin, modelCalls } = await probe(options);
    expect(chat.events).toEqual([{ type: 'fallback', reason: 'unconfigured' }]);
    expect(admin.status).toBe(401);
    expect(modelCalls).toBe(0);
  });

  it('來源是空的：沒有任何網站可以呼叫（403），管理端也不開', async () => {
    const { chat, admin, modelCalls } = await probe({ allowedOrigin: '' });
    expect(chat.response.status).toBe(403);
    expect(admin.status).toBe(401);
    expect(modelCalls).toBe(0);
  });

  it(`金鑰剛好 ${MIN_SECRET_CHARS} 個字、來源是 https 加上本機：照常接模型（邊界）`, async () => {
    const exact = 'k'.repeat(MIN_SECRET_CHARS);
    const { chat, admin, modelCalls } = await probe({
      adminToken: exact,
      stateKey: exact,
      allowedOrigin: `${ORIGIN}, http://localhost:4321, http://localhost`,
    });
    expect(chat.answer).toMatchObject({ source: 'live' });
    expect(admin.status).toBe(200);
    expect(modelCalls).toBeGreaterThan(0);
  });
});

describe('哪一項不合格', () => {
  const good = { allowedOrigins: [ORIGIN], adminToken: 'a'.repeat(32), stateKey: 's'.repeat(32) };

  it('都合格：沒有問題', () => {
    expect(configProblems(good)).toEqual([]);
  });

  it('三項都不合格：三項都列出來', () => {
    expect(configProblems({ allowedOrigins: [] })).toEqual(['origin', 'admin-token', 'state-key']);
  });

  it('金鑰算的是字數：31 個字不行，32 個字可以', () => {
    expect(configProblems({ ...good, stateKey: 's'.repeat(31) })).toEqual(['state-key']);
    expect(configProblems({ ...good, adminToken: 'a'.repeat(31) })).toEqual(['admin-token']);
  });
});
