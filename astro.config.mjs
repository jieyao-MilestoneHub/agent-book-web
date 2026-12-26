// @ts-check
import { defineConfig } from 'astro/config';

// 部署到子路徑（例如 GitHub Pages 的 /agent-book-web/）時，設定 BASE_PATH。
const base = process.env.BASE_PATH ?? '/';
const site = process.env.SITE_URL ?? 'https://jieyao-milestonehub.github.io';

// 智能客服的後端網址。有設定時，CSP 只多放行這一個來源；沒設定時網站完全不連外，客服只走瀏覽器內、沒接模型的版本。
const assistantApi = process.env.PUBLIC_ASSISTANT_API;
/** @type {`connect-src${string}`} */
const connectSrc = assistantApi
  ? `connect-src 'self' ${new URL(assistantApi, site).origin}`
  : "connect-src 'self'";

export default defineConfig({
  site,
  base,
  trailingSlash: 'always',
  build: { format: 'directory' },
  // 不把小檔案內嵌成 data: 網址，字體一律當檔案送出，CSP 才能維持 font-src 'self'
  vite: { build: { assetsInlineLimit: 0 } },
  security: {
    // Astro 會替每頁的腳本和樣式算出雜湊，寫進 CSP。網站不載入任何外部資源；唯一的例外是智能客服的後端（見上面）。
    csp: {
      directives: [
        "default-src 'self'",
        "img-src 'self' data:",
        "font-src 'self'",
        connectSrc,
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ],
    },
  },
});
