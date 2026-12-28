---
name: showcase-code
description: How to write and review code in this repo so that a reader of the book can follow it. Use before writing, refactoring or reviewing any TypeScript, Astro, CSS or script file here, and when asked to make code clearer, more readable, better structured or "presentable".
---

# 寫給讀者看的程式

規範全文在 `docs/code-style.md`。這裡是動手時的順序。

## 動手前

1. 讀要改的檔案開頭的說明，和它旁邊的測試。照既有的寫法，不引進第二種風格。
2. 用一句話說出這次要加的「一件事」。說不出來，就是還要再拆。
3. 找有沒有現成的：`src/scripts/dom.ts` 的 `h()`、`src/lib/assistant/pricing.ts` 的金額計算、`format.ts` 的數字格式。不重寫第二份。

## 寫的時候

- **先寫測試名稱**（一句完整的話），再寫測試，最後寫程式。
- **邏輯寫成純函式**，網路、時鐘、DOM、儲存從參數傳進來。
- **名字帶單位**（`Ms`、`Usd`、`Bytes`、`Tokens`），需要解釋的數字取名成常數。
- **外面來的資料先當 `unknown`**，驗證過才用。
- **提早回傳**，主流程不縮排三層。
- **每做一件事發一個事件**，讓過程區塊畫得出來。
- 檔案開頭寫說明；註解寫為什麼；會讓人以為寫錯的地方一定要註解。
- 新檔案不超過 400 行，函式大約 40 行以內。

## 不要

- `any`、`@ts-ignore`、`@ts-expect-error`、`eslint-disable`、TODO、註解掉的程式。
- 為了「以後可能用到」加的參數、選項、抽象層。
- 只有一個呼叫者、又沒有讓名字更清楚的小函式。
- 順手改不相干的檔案或格式。

## 寫完

1. 重讀自己的 diff，當成第一次看到這份程式的讀者：只讀開頭說明和函式名稱，說得出它在做什麼嗎？
2. `npx vitest run tests/unit/code-style.test.ts`。
3. 改動超過一個檔案時跑 `/simplify`，照它找到的重複和多餘去改。
4. 接著用 `finish-change`。
