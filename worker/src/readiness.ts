/**
 * 設定合不合格（docs/assistant-security.md 的 R2）。
 *
 * 設定不對就不啟動模型，不是放寬：來源清單是空的、有萬用字元、有不是 https 的網站（本機 localhost 除外），
 * 或管理金鑰、簽章金鑰太短，index.ts 就讓 /chat 只回 fallback、/admin/faq 回 401。
 * 這裡只判斷，不讀環境：要檢查的三樣東西從參數傳進來。
 */

/** 管理金鑰和簽章金鑰最少幾個字。`openssl rand -hex 32` 產生的是 64 個字。 */
export const MIN_SECRET_CHARS = 32;

/** 哪一項不合格。只給程式和測試看，不放進回應。 */
export type ConfigProblem = 'origin' | 'admin-token' | 'state-key';

/** 一個來源只能是 https 的網站，或本機的 localhost；不帶路徑、不帶萬用字元。 */
const isSafeOrigin = (origin: string): boolean =>
  /^https:\/\/[^/*\s]+$/.test(origin) || /^http:\/\/localhost(?::\d+)?$/.test(origin);

const isLongEnough = (secret: string | undefined): boolean => (secret?.length ?? 0) >= MIN_SECRET_CHARS;

export const configProblems = (settings: {
  /** config.ts 拆好的來源清單。 */
  allowedOrigins: readonly string[];
  adminToken?: string;
  stateKey?: string;
}): ConfigProblem[] => {
  const { allowedOrigins, adminToken, stateKey } = settings;
  const problems: ConfigProblem[] = [];
  // 清單裡只要有一個不合格就整個不算：不替部署的人猜哪幾個是寫對的
  if (allowedOrigins.length === 0 || !allowedOrigins.every(isSafeOrigin)) problems.push('origin');
  if (!isLongEnough(adminToken)) problems.push('admin-token');
  if (!isLongEnough(stateKey)) problems.push('state-key');
  return problems;
};
