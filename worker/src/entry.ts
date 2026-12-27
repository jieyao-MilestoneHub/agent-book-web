/**
 * 部署用的進入點：接上 OpenAI 和帳本的 Durable Object。wrangler.toml 的 main 指到這裡。
 * 單元測試不載入這個檔案。
 */
import type { DurableObjectNamespace } from 'cloudflare:workers';
import { configOf, tierOf, type Env } from './config';
import { createWorker } from './index';
import { remoteLedger } from './ledger';
import { createOpenAIModel } from './openai';

export { BudgetLedger } from './do';

interface Bindings extends Env {
  LEDGER: DurableObjectNamespace;
}

export default createWorker<Bindings>((env) => {
  const config = configOf(env);
  return {
    config,
    ledger: remoteLedger(env.LEDGER.getByName('global')),
    ...(env.OPENAI_API_KEY
      ? {
          model: createOpenAIModel({
            apiKey: env.OPENAI_API_KEY,
            model: (kind) => tierOf(kind, config).model,
            reasoningEffort: config.reasoningEffort,
          }),
        }
      : {}),
    ...(env.ADMIN_TOKEN ? { adminToken: env.ADMIN_TOKEN } : {}),
    ...(env.STATE_KEY ? { stateKey: env.STATE_KEY } : {}),
  };
});
