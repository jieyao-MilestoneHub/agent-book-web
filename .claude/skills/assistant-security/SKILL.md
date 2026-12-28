---
name: assistant-security
description: Security rules for the「問小晴」assistant. Use before changing or reviewing anything under worker/, src/lib/assistant/, src/scripts/assistant-*, src/components/Assistant.astro, astro.config.mjs (CSP), worker/wrangler.toml or the assistant's tests, and whenever a task mentions the Worker, the OpenAI key, the spend cap, rate limits, the FAQ list, prompt injection or CSP.
---

# 問小晴：安全規則

設計在 `docs/assistant-security.md`（R1 到 R22）。那份文件是準則，這裡只寫動手時要照做的事。

## 動手前

1. 讀 `docs/assistant-security.md`，找出這次改動碰到哪幾條要求，寫在回報裡。
2. 假設攻擊者能直接呼叫後端、送任意內容、換很多 IP、讀得到全部原始碼。任何防護都不能建立在「請求來自我們的網站」或「瀏覽器送來的狀態是我們自己產生的」上。

## 寫程式時

- **先寫攻擊測試**：新的或改到的要求，先在 `tests/unit/worker/` 寫一個「攻擊者這樣做」會失敗的測試，再改程式讓它被擋下。只測正常情況不算完成。
- **瀏覽器送來的東西全部驗證**：白名單欄位、長度、筆數、列舉值、格式。不合格回 400，不呼叫模型。
- **花錢之前先預留**：任何會呼叫模型的新路徑，都先經過帳本的 `reserve`，結束時 `settle`。
- **出錯就關閉，不是放寬**：設定缺漏、簽章不對、帳本連不上，一律退回沒接模型的版本。
- **輸出只當文字**：只用 `textContent`。不建立 `img`、`iframe`、`script` 之類會自動載入網址的元素。
- **不記內容**：Worker 裡不寫 `console.*`，不存對話、回答、IP。
- **不加套件**：瀏覽器端和 Worker 執行期零相依。真的需要，先停下來寫進回報。
- **金鑰**：只用假值（例如 `test-key`）寫測試；不讀、不印、不寫入任何真的金鑰；不新增會把 secret 放進回應或事件的程式。

## 不可以做的事

- 放寬 `tests/unit/security.test.ts` 的任何數字或清單，或刪掉、略過裡面的測試，除非同一個改動先改了 `docs/assistant-security.md` 並寫明理由。
- 把 `ALLOWED_ORIGIN` 設成 `*`、在 CSP 加 `unsafe-inline`／`unsafe-eval`／萬用字元、把 OpenAI 的網址改成從設定或輸入組出來。
- 部署、`wrangler login`、設定 secret、呼叫真的 OpenAI。

## 收尾

1. `npx vitest run tests/unit/security.test.ts` 和 `npm test` 全過。
2. 完成了文件裡標「待做」「部分」的要求：把 `security.test.ts` 對應的 `it.todo` 換成真的測試，並把文件（中、英兩份）的狀態改成「有」。
3. 改動要合併前，跑一次 `/security-review`，把發現逐項修掉或寫明為什麼不適用。
4. 回報列出：碰到哪幾條要求、補了哪些攻擊測試、還有哪些沒做到。
