# 貢獻指南

**繁體中文** | [English](CONTRIBUTING.en.md)

謝謝你願意幫忙。開始前請先讀 [教學設計](docs/teaching-design.md)，以及下面的「修改文字」：這個網站的原則是只用書裡實測登記過的原話。

## 開發流程

```sh
npm ci
npm run dev
```

`main` 受保護：請在分支上開發、開 pull request，CI 通過後以 squash 合併。送 PR 前請在本機跑過：

```sh
npm run check && npm run lint && npm test && npm run test:e2e
```

CI 會跑同一套檢查，另外還會確認簡體中文內容和繁體同步、`npm audit` 沒有高風險漏洞。

## 修改文字

寫網站文案前，先讀[文案規範](docs/copy-style.md)：動詞寫出實際的動作、一句只講一件事、交代是誰做的。

- 原稿是 `src/content/zh-hant/`。改完後執行 `npm run gen:zh-hans` 重新產生簡體中文，**再人工看一次**轉換結果，例如「資料」「程式」這類兩岸用法不同的詞。轉換規則在 `scripts/gen-zh-hans.mjs`。
- 英文在 `src/content/en/`，要手動同步。單元測試會檢查三種語系的關卡結構一致。
- 小晴和顧客的話只能用書的 `02_全書設定檔` 登記過的實測原文，**不要自己編**，也不要做書裡沒有實測過的組合。
- 標點用全形；英文用彎引號（’ “ ”）。全站不用破折號。

## 新增一站

1. 在書的設定檔裡找到這一章登記過的原話和實測結果。
2. 複製 `src/content/zh-hant/station-02.json`，改名為 `station-0N.json`，依序填好：
   - `docs`：會出現在文件櫃和紙上的文件
   - `levels`：三關，每關有 `task`（`find-line` 點出那一行、`choose` 選一個、`fix` 動手改）和 `states`（每種狀態下紙上放了什麼、她怎麼答、「問 3 次」的結果）
   - `card`：站卡六問
3. 在 `src/lib/i18n.ts` 把新的檔案加進 `bundle()`，並把 `stations.json` 裡這一站的 `playable` 改成 `true`。
4. 產生簡體中文、補上英文翻譯。
5. 跑 `npm test`：schema 會擋掉打錯的文件名稱或狀態。

`station-machine.ts` 的三種任務如果不夠用，請先開 issue 討論，不要在單一站裡寫特例。

## 設計規則

- 顏色、字體、間距一律用 `src/styles/tokens.css` 的 token，不寫死色碼或 px 間距。
- 不寫行內 `style="..."`：CSP 會擋。
- 每個可以點的元素都要有 `:focus-visible`、點擊範圍至少 44px。
- 動畫只用 `transform` 和 `opacity`，並且支援 `prefers-reduced-motion`。
- 狀態不能只靠顏色區分（✓ ✗ △、虛線、文字）。
- 瀏覽器端只用 `textContent` 或 `src/scripts/dom.ts` 的 `h()` 建 DOM。

## Commit 與 PR

- 一個 PR 做一件事，說明改了什麼、為什麼。
- 介面有變動的話，附上改動前後的截圖（桌面和手機各一張）。
- 改到關卡、站卡或首頁時，照 [審查基準](docs/review-criteria.md) 填 PR 範本裡的人工檢查。

## 專案結構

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

## 部署

`npm run build` 產生的 `dist/` 可以放到任何靜態主機。

- **GitHub Pages**：PR 合併到 `main` 就會自動部署（`.github/workflows/deploy.yml`）。要重新部署，也可以到 Actions 手動執行 `Deploy to GitHub Pages`。
- **子路徑**：部署在子路徑時，設定環境變數 `BASE_PATH`（例如 `/agent-book-web/`）和 `SITE_URL`。
- **Netlify／Cloudflare Pages**：會自動套用 `public/_headers` 裡的安全標頭。

上線前要補的連結（早鳥表單、電子報）在 `src/site.config.ts`。
