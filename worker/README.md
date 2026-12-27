# 「問小晴」的後端（Cloudflare Worker）

網站是純靜態的。沒有這個 Worker，「問小晴」照樣能用：瀏覽器裡跑的是同一份程式，只是不呼叫模型，回答只有文件原文和工具回傳。
部署這個 Worker 之後，才會真的呼叫模型（gpt-5.5），每天最多花 1 美元，超過就自動退回沒接模型的版本。

這個資料夾沒有被根專案安裝或建置。部署由網站的擁有者手動做。

## 檔案

| 檔案               | 做什麼                                                                               |
| ------------------ | ------------------------------------------------------------------------------------ |
| `src/entry.ts`     | 部署的進入點：接上 OpenAI 和帳本                                                     |
| `src/index.ts`     | 路由：`POST /chat`、`GET /admin/faq`、CORS、限流                                     |
| `src/pipeline.ts`  | 一輪對話：查額度 → 跑 `src/lib/assistant/graph.ts`（跟瀏覽器同一份）→ 整理記憶、記錄 |
| `src/ledger.ts`    | 帳本的邏輯：預留與結算、常見問題的候選清單                                           |
| `src/rate.ts`      | 三層限流：每個 IP 每分鐘、全站每分鐘、每個 IP 每天                                   |
| `src/day.ts`       | 台北時間的換日                                                                       |
| `src/do.ts`        | 帳本的 Durable Object，只是把 `ledger.ts` 接到儲存                                   |
| `src/sql-store.ts` | 帳本的儲存寫成 SQL；測試用 Node 內建的 SQLite 真的跑過                               |
| `src/openai.ts`    | Chat Completions，原生 `fetch`；每一次都送 `store: false`                            |
| `src/billing.ts`   | 回報的模型跟設定的不同時，照比較貴的單價算                                           |
| `src/respond.ts`   | 三種回應（JSON、預檢、事件串流），每一個都帶同一組標頭                               |
| `src/log.ts`       | 「記錄」這一步：把去掉個資的問法記進候選清單                                         |
| `src/stream.ts`    | `/chat` 的回應串流；讀者斷線時通知那一輪停下後面的步驟                               |
| `src/sign.ts`      | 對話狀態的簽章（HMAC-SHA256，金鑰是 `STATE_KEY`）                                    |
| `src/trust.ts`     | 簽章對不上時，瀏覽器送來的狀態哪些留、哪些丟                                         |
| `src/faq.ts`       | 記錄之前遮掉信箱、電話、長數字                                                       |
| `src/validate.ts`  | 瀏覽器送來的內容照白名單逐欄檢查                                                     |
| `src/readiness.ts` | 設定合不合格：來源清單、兩把金鑰的長度                                               |
| `src/config.ts`    | 讀 `wrangler.toml` 的設定；各種上限也在這裡                                          |
| `src/cf.d.ts`      | 用到的 Cloudflare 型別，照文件手寫（不安裝型別套件）                                 |

## 部署

需要一個 Cloudflare 帳號（免費方案就可以）和一把 OpenAI 的 API 金鑰。以下指令都在 `worker/` 這個資料夾裡跑。

```bash
cd worker
npm install            # 只裝 wrangler
npx wrangler login     # 開瀏覽器登入 Cloudflare
```

1. 打開 `wrangler.toml`，把 `ALLOWED_ORIGIN` 改成網站正式的網址（只有網址的來源部分，結尾不加斜線，例如 `https://example.com`）。要讓本機也能連，用逗號加上 `http://localhost:4321`。

2. 第一次部署：

   ```bash
   npx wrangler deploy
   ```

   結束時會印出 Worker 的網址，長得像 `https://agentmap-assistant.<你的子網域>.workers.dev`。

3. 設定三把金鑰（會提示你貼上，不會寫進任何檔案）：

   ```bash
   npx wrangler secret put OPENAI_API_KEY
   npx wrangler secret put ADMIN_TOKEN
   npx wrangler secret put STATE_KEY
   ```

   `ADMIN_TOKEN` 和 `STATE_KEY` 各自產生一串夠長的亂數，例如 `openssl rand -hex 32`，兩把不要用同一串。`STATE_KEY` 用來替對話狀態簽章（見下面「對話狀態的簽章」）。`OPENAI_API_KEY` 沒有設定時，Worker 不會呼叫模型，網站自動用沒接模型的版本。

   設定不合格也一樣不呼叫模型（`src/readiness.ts`）：`ADMIN_TOKEN` 或 `STATE_KEY` 短於 32 個字，或 `ALLOWED_ORIGIN` 是空的、有 `*`、有不是 https 的網站（`http://localhost` 加埠號除外）。這時 `/chat` 只回 `fallback`，`/admin/faq` 回 401。

4. 讓網站連到它：建置網站時設定環境變數 `PUBLIC_ASSISTANT_API` 為第 2 步的網址，重新建置、部署網站。

5. 確認：

   ```bash
   # 應該回 401
   curl -i https://<worker 的網址>/admin/faq
   # 應該回 {"items":[...]}
   curl -H "Authorization: Bearer <ADMIN_TOKEN>" https://<worker 的網址>/admin/faq
   # 別的來源應該回 403
   curl -i -X POST -H "Origin: https://evil.example" https://<worker 的網址>/chat
   ```

   然後在網站上問一句「運費多少？」，回答下面那一行應該寫著模型的名稱和這一輪花的錢。

## 設定（`wrangler.toml` 的 `[vars]`）

| 名稱                              | 預設                 | 意思                                          |
| --------------------------------- | -------------------- | --------------------------------------------- |
| `DAILY_BUDGET_USD`                | `1`                  | 每天最多花幾美元，台北時間午夜換日            |
| `OPENAI_MODEL`                    | `gpt-5.5-2026-04-23` | 模型                                          |
| `OPENAI_REASONING_EFFORT`         | `low`                | 推理的力道；調高會多花輸出 token              |
| `PRICE_INPUT_PER_M`               | `5`                  | 每一百萬輸入 token 的美元單價                 |
| `PRICE_CACHED_INPUT_PER_M`        | `0.5`                | 每一百萬快取輸入 token 的美元單價             |
| `PRICE_OUTPUT_PER_M`              | `30`                 | 每一百萬輸出 token 的美元單價（含推理 token） |
| `OPENAI_MODEL_CHECKS`             | 同 `OPENAI_MODEL`    | 入口與出口檢查用的模型                        |
| `PRICE_CHECKS_INPUT_PER_M`        | 同主模型             | 檢查模型每一百萬輸入 token 的美元單價         |
| `PRICE_CHECKS_CACHED_INPUT_PER_M` | 同主模型             | 檢查模型每一百萬快取輸入 token 的美元單價     |
| `PRICE_CHECKS_OUTPUT_PER_M`       | 同主模型             | 檢查模型每一百萬輸出 token 的美元單價         |
| `ALLOWED_ORIGIN`                  | 要改                 | 允許呼叫的網站來源，逗號分開                  |
| `RATE_PER_MINUTE`                 | `10`                 | 同一個 IP 一分鐘最多幾次                      |

換模型時，單價要一起改：帳是照這裡的單價算的，不是照 OpenAI 的帳單。
模型名稱寫帶日期的完整版本（例如 `gpt-5.5-2026-04-23`）：OpenAI 回報的名稱跟這裡寫的不一樣時，
那一次呼叫會照主模型和檢查模型兩組單價裡比較貴的算（`src/billing.ts`）。

入口檢查（判斷要不要擋、該由誰回答）和出口檢查（回答有沒有亂承諾）可以用另一個模型：
在 `wrangler.toml` 把 `OPENAI_MODEL_CHECKS` 和三個 `PRICE_CHECKS_*` 前面的 `#` 拿掉。
想下一步、判斷要不要轉真人、整理記憶仍然用 `OPENAI_MODEL`。每一步的花費、預留的額度、
畫面上顯示的模型版本都照那一步實際用的模型算。`OPENAI_REASONING_EFFORT` 兩個模型共用，
換的模型要支援這個值。

寫在程式裡的上限（`src/config.ts`）：一則訊息 500 個字、一次請求 32KB、一輪最多呼叫 6 次模型、
對話歷史估計超過 6,000 個 token 就整理記憶並留下最近 4 個回合。

瀏覽器送來的每個欄位都照白名單檢查（`src/validate.ts`）：沒列出來的欄位、超過長度的字串、超過筆數的陣列、
列舉以外的值、書的程式不會產生的後台資料，一律回 400，不呼叫模型。

一次請求帶著瀏覽器那邊的整段對話狀態，上限 32KB，超過回 413，網站改用沒接模型的版本回答。
量到的大小（`npx vitest run tests/unit/worker/cost.test.ts --disable-console-intercept`，單位是位元組）：

| 對話                                                | 一般的一句 | 等確認時 |
| --------------------------------------------------- | ---------- | -------- |
| 一般長度（問句 60 字、回答 300 字，假設值不是實測） | —          | 9,642    |
| 每一則都寫滿，中文，剛整理完記憶                    | 28,544     | 31,107   |
| 每一則都寫滿，中文，有一輪沒整理到                  | 34,617     | 37,179   |
| 每一則都寫滿，英文，剛整理完記憶                    | 30,386     | 32,949   |
| 每一則都寫滿，英文，有一輪沒整理到                  | 36,959     | 39,522   |

「每一則都寫滿」是讀者每一句都打滿 500 個字、回答每一則都用滿輸出上限。這種對話有五格超過 32KB，
會被退回沒接模型的版本；上限沒有為它放寬。一直沒接模型的對話不會整理記憶，聊得夠久也會超過這個上限，
之後那段對話就都由沒接模型的版本回答，重新整理頁面開新的對話才會再接上模型。

## 限流

三層，任何一層超過都回 429，網站改用沒接模型的版本回答（`src/rate.ts`）：

| 哪一層         | 上限  | 放在哪裡 |
| -------------- | ----- | -------- |
| 每個 IP 每分鐘 | 10 次 | 記憶體   |
| 全站每分鐘     | 60 次 | 記憶體   |
| 每個 IP 每天   | 40 輪 | 帳本     |

每一次會啟動模型的請求算一輪，回覆確認的那一次也算；格式不對（400）和沒接模型時不算。
帳本不存 IP。每天的輪數記在 `HMAC-SHA256(IP, 當天的鹽)` 這個鍵底下：鹽每天隨機產生、只存在帳本裡，
台北時間換日時連同前一天的計數一起刪。共用同一個對外 IP 的讀者共用這 40 輪。

## 對話狀態的簽章

對話狀態放在讀者的瀏覽器裡，每一輪帶上來，所以任何人都可以改它。Worker 回傳狀態時用 `STATE_KEY` 簽章
（HMAC-SHA256，12 小時到期）。下一次帶上來的狀態：

- 簽章對得上：整份照用。
- 簽章對不上、過期或沒有簽章，這一句有文字：丟掉對話紀錄、摘要和「等確認」，故事裡的後台資料（退換貨單、庫存）換回一開始的樣子，當成新對話的第一句，入口檢查照跑。
- 簽章對不上，這一次只是在回覆確認：Worker 只回 `fallback`（原因 `unsigned`；沒簽、偽造、過期對外不區分），不呼叫模型，瀏覽器用自己手上的狀態在本地接續。

沒接模型的版本產生的狀態沒有有效的簽章。所以只要有一輪退回沒接模型的版本（額度不夠、被限流、連不上、後端出錯都算），
下一次接上模型的那一句就會從頭開始，先前的對話紀錄和摘要不會帶給模型。
重設 `STATE_KEY` 之後，進行中的對話也會從新的一句開始。
簽過的「等確認」狀態在到期前可以原樣重送；每一次仍然受額度、限流和每輪模型呼叫次數限制，也不會寫常見問答。

## 額度怎麼算

每一次呼叫模型之前，先向帳本預留「這一次最壞會花多少」：輸出用滿上限；輸入照送出內容的 UTF-8 位元組數算
（一個 token 至少佔一個位元組，所以不管內容是什麼，實際的 token 數都不會超過它；中文一個字算 3 個）。
不用粗估的 token 數，是因為一長串數字或標點的粗估會偏低，預留就不夠。
已經花的、別的請求預留的、加上這一次的，超過每日上限就不呼叫，這一輪退回沒接模型的版本。
預留的金額當下就記成花費。呼叫回來以後，照 API 回報的 token 數結算，多預留的退回。所以實際花的錢不會超過上限，但上限附近會提早停。

**出錯就算最貴**：呼叫失敗、被中止、讀者中途斷線、或預留了兩分鐘還沒結算，預留的金額都不退。
請求可能已經送到 OpenAI 並且計費，帳本寧可多記。代價是 OpenAI 那一端連續出錯時，當天的額度會提早用完，
網站退回沒接模型的版本，隔天（台北時間午夜）恢復。

帳本是一個 Durable Object，一次只處理一個操作，所以同時進來的請求不會一起超支。

## 一輪大約花多少

下面是估計，沒有呼叫過模型。輸入 token 用 `src/lib/assistant/pricing.ts` 的粗估
（中日韓一個字一個 token，其餘四個字元一個），不是 OpenAI 的 tokenizer；沒有算快取折扣。
「典型」的輸出 token 是假設值（入口 120、要工具 150、回答 300、出口 120，含推理 token），沒有實測。
「最壞預留」是帳本真的會預留的金額：輸入照 UTF-8 的位元組數算（見「額度怎麼算」）、輸出用滿上限。
數字由 `npx vitest run tests/unit/worker/cost.test.ts --disable-console-intercept` 印出來。

全部用 gpt-5.5（輸入 5、快取輸入 0.5、輸出 30 美元／百萬 token）：

| 情況                 | 呼叫模型 | 輸入 token | 典型    | 最壞預留 | 1 美元幾輪（典型） | 1 美元幾輪（最壞） |
| -------------------- | -------- | ---------- | ------- | -------- | ------------------ | ------------------ |
| 問運費               | 3 次     | 3,255      | $0.0325 | $0.1277  | 30                 | 7                  |
| 建立退貨單（含確認） | 5 次     | 7,106      | $0.0607 | $0.2834  | 16                 | 3                  |
| 被入口擋下           | 1 次     | 519        | $0.0062 | $0.0229  | 161                | 43                 |
| 問這本書             | 3 次     | 2,053      | $0.0274 | $0.1372  | 36                 | 7                  |

入口、出口換成 gpt-5.4-mini（輸入 0.75、快取輸入 0.075、輸出 4.50 美元／百萬 token）：

| 情況                 | 典型    | 最壞預留 | 1 美元幾輪（典型） | 1 美元幾輪（最壞） |
| -------------------- | ------- | -------- | ------------------ | ------------------ |
| 問運費               | $0.0196 | $0.0817  | 50                 | 12                 |
| 建立退貨單（含確認） | $0.0472 | $0.2351  | 21                 | 4                  |
| 被入口擋下           | $0.0009 | $0.0034  | 1,076              | 291                |
| 問這本書             | $0.0221 | $0.1179  | 45                 | 8                  |

單價 2026-12-26 對照 developers.openai.com/api/docs/pricing 與兩個模型各自的頁面。
gpt-5.4-mini 判斷得準不準沒有測過；換之前先用書的測試題跑一遍入口與出口。
問這本書不跑出口的承諾檢查，所以換模型只省到入口那一次。

## 常見問題的候選清單

讀者問的問題如果跟晴衣選物或這本書有關、也沒被入口擋下，Worker 會記下**去掉個資的問法**（模型改寫一次，程式再遮一次信箱、電話、訂單編號以外的長數字），
加上角色、語系、次數、第一次和最後一次的日期。不記 IP、不記回答、不記對話內容。
清單最多 2,000 筆，滿了就只更新既有問句的次數，不收新的；`/admin/faq` 一次回次數最多的 500 筆。

要把候選清單變成網站的內容：

```bash
# 在專案根目錄
ASSISTANT_API=https://<worker 的網址> ADMIN_TOKEN=<管理金鑰> npm run faq:pull
```

候選會寫進 `src/content/zh-hant/faq.json` 的 `draft`。看過之後，把要收的搬進 `reviewed`，補上 `answer`：

```json
{
  "reviewed": [{ "question": "這個網站要錢嗎？", "answer": "不用，九站都可以直接玩。" }],
  "draft": []
}
```

清空 `draft`，跑 `npm run gen:zh-hans` 產生簡體版，英文版手寫在 `src/content/en/faq.json`，然後照一般的流程提交。
回答要照貢獻指南的真實性規則寫：只寫網站和書裡查得到的事。

## 還沒驗證過的事

這個 Worker 的邏輯有單元測試（`tests/unit/worker/`，模型和帳本的儲存都是假的），但下面這些沒有實際跑過：

- 沒有部署過。打包是實際跑過的（見下面「打包實測」），但 `[exports.BudgetLedger]` 這個寫法在 Cloudflare 那一端
  會不會照預期建立 SQLite 的 Durable Object，要真的部署才知道。如果部署時被拒絕，改用舊的寫法（兩者只能擇一）：

  ```toml
  [[migrations]]
  tag = "v1"
  new_sqlite_classes = ["BudgetLedger"]
  ```

- 沒有真的呼叫過 OpenAI。請求與回應的欄位是照文件寫的（頁面列在 `src/openai.ts` 開頭）。
- `src/do.ts` 的 SQLite 語法沒有在真的 Durable Object 上跑過。

### 打包實測

2026-12-26 用 wrangler 4.177.0 跑過 `npx wrangler deploy --dry-run --outdir <暫存資料夾>`（不登入、不部署）：

- `wrangler.toml` 被接受，沒有設定上的警告或錯誤；列出的綁定是 `LEDGER`（Durable Object `BudgetLedger`）和 `[vars]` 的每一項。
- 從資料夾外面 import 的網站程式（`../../src/lib/assistant/*.ts`）和三個語系的 `assistant-kb.json`、`faq.json` 都打進去了。
- 打包後一個檔案 `entry.js`，wrangler 回報 163.63 KiB、gzip 後 42.90 KiB（免費方案的上限是 gzip 後 3 MiB）。

要自己重跑：在 `worker/` 裡 `npm install` 之後跑上面那個指令。

第一次部署後，建議先把 `DAILY_BUDGET_USD` 設成 `0.1`，問幾句、用 `npx wrangler tail` 看有沒有錯，再調回 `1`。
