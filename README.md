# AgentMap：《Agent 理解地圖》互動網站

[繁體中文](#繁體中文) · [English](#english)

跟著晴衣選物的 AI 客服小晴，從顧客的一句問題走到她的一句回答。九站，每站對應書裡的一章：先看她出錯，再動手改一個設定，親眼看她的回答怎麼變。

讀者不需要會寫程式。網站只放讀者會做的判斷（找出錯的那一行、替店長做決定、動手改文件），不出現「混合檢索」「權重」「相似度門檻」這類參數。

## 繁體中文

### 網站有什麼

| 頁面     | 路徑                 | 內容                                                   |
| -------- | -------------------- | ------------------------------------------------------ |
| 首頁地圖 | `/`                  | 九站蛇行地圖、站點預覽、你的進度、解鎖的新詞、書的目錄 |
| 站內     | `/stations/02/`      | 三關闖關，右邊是一直開著的透視窗                       |
| 站卡     | `/stations/02/card/` | 補上的拼圖、站卡六問、下一站伏筆                       |

三種語系：繁體中文（`/`）、简体中文（`/zh-hans/`）、English（`/en/`）。目前開放第 2 站「找資料」，其他站可以預覽，標示「製作中」。

### 教學設計：為什麼這樣做

每一個機制都有學習研究的根據，而且只用書裡實測登記過的原話，不編造小晴的回答。

1. **先猜再看**（Predict–Observe–Explain）
   - 讀者每做一個新決定（第 2 關選聽誰的、第 3 關改文件），透視窗先換上新的那張紙，停在「模型讀紙」。
   - 讀者先猜她會答 ✗ 不能退、△ 不敢保證，還是 ✓ 可以退，再揭曉。猜錯不扣分，畫面只說「看透視窗，找找差在哪一步」。
   - 先預測再看到答案，對預測過的題目有中等的學習效果（St. Hilaire 等人 2024 的預測題統合分析，g = 0.54）。而且讀者猜的對象，正是這個網站要教的事：看紙上寫了什麼，推出模型會說什麼。
2. **先嘗試，再說明**（Productive Failure，Sinha & Kapur 2021，53 篇研究的統合分析）
   - 每關先讓讀者動手，「這關學到的」放在過關之後。
   - 第 1 關點錯時，提示分兩層：先給書裡登記的提示，第二次點錯才把對的那一行加上虛線框，只指方向，不直接給答案。
3. **錯了要說為什麼**（Wisniewski, Zierer & Hattie 2020：回饋的效果取決於它帶了多少資訊）
   - 選錯不只顯示錯，透視窗會把選錯的那一次重播出來，附上登記過的說明。
4. **讀者自己控制節奏**（Mayer 的分段、提示、鄰近原則）
   - 透視窗的五步可以上一步、下一步、重播，每一步配一句白話說明。
   - 系統設定「減少動態」時不自動播放。
   - 手機上「關卡／透視窗」分頁切換，答題後自動切到透視窗，看結果不用捲過一整頁。
5. **間隔提取**（測試效應）
   - 走完一站、回到地圖時，下一站的預覽先從上一站的站卡抽一題，讀者先想一下再翻開答案。
6. **進度與詞庫**
   - 進度存在瀏覽器的 localStorage，只記過了哪幾關、哪一站走完、解鎖了哪些新詞，不存任何個人資料。可以清除，清除後也能復原。

不做：積分、排行榜、計時。這些和理解本身無關，只會增加負擔。

### 開發

需要 Node.js 22 以上。

```sh
npm ci                 # 照 lockfile 安裝
npm run dev            # 本機開發 http://localhost:4321
npm run check          # 型別檢查
npm run lint           # ESLint + Prettier
npm test               # 單元測試（關卡狀態、進度存檔）
npm run test:e2e       # 端對端測試：完整走一站、無障礙（axe）、CSP、無 JS、橫向捲動
npm run build          # 輸出靜態網站到 dist/
```

### 專案結構

```
src/
  content/            # 所有文字內容，依語系分資料夾
    zh-hant/          #   原稿（繁體中文）
    zh-hans/          #   由 npm run gen:zh-hans 從繁體產生，再人工校對
    en/               #   英文翻譯
  lib/
    schema.ts         # 內容的 Zod schema，資料有錯 build 就失敗
    station-machine.ts# 一站三關的狀態（純函式，有單元測試）
    progress.ts       # 進度存檔
    i18n.ts           # 語系、路徑
  components/         # 頁面元件（Astro）
  scripts/            # 瀏覽器端互動，原生 TypeScript，不用前端框架
  styles/             # tokens.css（書的 C 風格）、base.css、site.css
  pages/              # 路由：/、/zh-hans/、/en/
docs/design/          # 原始設計交接稿（Claude Design 畫布匯出）
tests/                # unit（Vitest）、e2e（Playwright）
```

### 內容規則

- 小晴與顧客的每一句原話、每個「問 3 次」的結果，都來自書的 `02_全書設定檔` 登記的實測原文。**不要自己編小晴的回答，也不要做書裡沒有實測過的組合。**
- 書中不出現版本號（v0、v1），網站也一樣。
- 方括號 `[...]`、`［...］` 是待補的佔位文字，上線前要換掉。
- `pipeline[].reviewed: false` 的透視窗說明是網站新增的草稿，等作者確認。
- 英文版的小晴回答是翻譯，頁面上會註明原話是中文實測。

新增一站的方法寫在 [CONTRIBUTING.md](CONTRIBUTING.md)。

### 安全與隱私

- 完全靜態，沒有後端、沒有 cookie、沒有分析或追蹤腳本。
- 字體全部自己架設，不連 Google Fonts 或任何外部網域（e2e 測試會檢查）。
- 每頁都有 Content Security Policy：`default-src 'self'`，腳本和樣式用雜湊放行。
- 瀏覽器端一律用 `textContent` 建 DOM，ESLint 禁止 `innerHTML`。
- GitHub Actions 釘在 commit SHA、權限最小化；Dependabot 每週檢查套件。

回報安全問題請看 [SECURITY.md](SECURITY.md)。

### 部署

`npm run build` 產生的 `dist/` 可以放到任何靜態主機。

- **GitHub Pages**：到 Settings → Pages，把 Source 設成 GitHub Actions，再到 Actions 手動執行 `Deploy to GitHub Pages`。
- **子路徑**：部署在子路徑時，設定環境變數 `BASE_PATH`（例如 `/agent-book-web/`）和 `SITE_URL`。
- **Netlify／Cloudflare Pages**：會自動套用 `public/_headers` 裡的安全標頭。

上線前要補的連結（早鳥表單、電子報）在 `src/site.config.ts`。

### 授權

- **程式碼**：[MIT](LICENSE)。
- **書的文字、小晴與顧客的對話、站卡內容**（`src/content/`、`docs/design/`）：保留所有權利，見 [CONTENT-LICENSE.md](CONTENT-LICENSE.md)。
- **字體**：Noto Sans TC／SC／Latin、IBM Plex Mono、LXGW WenKai（SIL Open Font License 1.1），透過 Fontsource 與 lxgw-wenkai-webfont 自架。

## English

An interactive companion to the book _The Agent Map_ (《Agent 理解地圖》). Follow Xiao Qing, an AI customer-support assistant, across nine stations, one per chapter. At each station you watch her get something wrong, open up exactly what the model saw, change one thing, and see her answer change. No coding required.

- **Predict, then observe.** Before her reply is revealed, you guess it from the page the model reads.
- **Try first, explanation after.** Two-tier hints, and feedback that shows _why_.
- **Self-paced.** The five-step "look inside" panel can be stepped through and replayed, and respects reduced motion.
- **Spaced recall.** Returning to the map asks one question from the previous station's card.

Built with Astro and TypeScript (strict), with no client framework. Fully static and self-hosted, with no trackers or cookies. Each page carries a strict CSP, passes automated axe checks, and works in Traditional Chinese, Simplified Chinese and English.

Code is MIT-licensed. The book's text and dialogue are © the author, all rights reserved (see [CONTENT-LICENSE.md](CONTENT-LICENSE.md)).

### References

- Sinha, T., & Kapur, M. (2021). When problem solving followed by instruction works: Evidence for productive failure. _Review of Educational Research_, 91(5). doi:10.3102/00346543211019105
- Wisniewski, B., Zierer, K., & Hattie, J. (2020). The power of feedback revisited: A meta-analysis of educational feedback research. _Frontiers in Psychology_, 10, 3087. doi:10.3389/fpsyg.2019.03087
- St. Hilaire, K. J., Chan, J. C. K., & Ahn, D. (2024). Guessing as a learning intervention: A meta-analytic review of the prequestion effect. _Psychonomic Bulletin & Review_, 31, 411–441. doi:10.3758/s13423-023-02353-8
- Pan, S. C., & Carpenter, S. K. (2023). Prequestioning and pretesting effects: A review of empirical research, theoretical perspectives, and implications for educational practice. _Educational Psychology Review_. doi:10.1007/s10648-023-09814-5
- Mayer, R. E. (2021). _Multimedia Learning_ (3rd ed.). Cambridge University Press.
- Roediger, H. L., & Karpicke, J. D. (2006). Test-enhanced learning: Taking memory tests improves long-term retention. _Psychological Science_, 17(3), 249–255.
