# Agent 理解地圖（網站）

Astro 靜態網站加上智能客服「問小晴」。程式碼是書的一部分，讀者會點開來看，所以要寫到「讀過書的人從頭讀得懂」。回覆使用者一律用繁體中文。

## 規範在哪裡

動手前讀跟這次改動有關的那一份，不要憑印象。

| 要做的事                 | 讀這份                                               | 用這個 skill                                     |
| ------------------------ | ---------------------------------------------------- | ------------------------------------------------ |
| 寫或改任何程式           | `docs/code-style.md`                                 | `showcase-code`                                  |
| 改到客服、Worker、CSP    | `docs/assistant-security.md`                         | `assistant-security`                             |
| 寫畫面上的字、註解、文件 | `docs/copy-style.md`                                 |                                                  |
| 改關卡、站卡、首頁       | `docs/teaching-design.md`、`docs/review-criteria.md` |                                                  |
| 做新的畫面或改版面       | `CONTRIBUTING.md` 的「設計規則」                     | `frontend-design`（使用者點名時才用 `hallmark`） |
| 準備提交或回報           | `docs/review-criteria.md`                            | `finish-change`                                  |

## 一定要守的

1. **只改自己範圍內的檔案**。契約（`src/lib/assistant/types.ts`、`contract.ts`、`state.ts`、`fixtures.ts`）和共用檔案要改，先停下來寫進回報。
2. **不加相依套件**。真的需要，先停下來問。
3. **不可以有讀者看不到的步驟**：流程裡每做一件事就發事件，數字照實寫。
4. **文字只用書裡實測登記過的原話**；模型當場寫的要標「現場生成」。不替小晴編話。
5. **不 push、不開 PR、不部署、不用真金鑰、不呼叫真的模型**，除非使用者在這個工作階段明確說要。
6. **不放寬任何檢查**來讓測試通過：不刪測試、不加 `skip`、不改大上限。規則不合理就寫進回報。
7. 改了 `src/content/zh-hant/` 就跑 `npm run gen:zh-hans`，並同步 `src/content/en/`。

## 指令

```sh
npm run check && npm run lint && npm test      # 提交前必跑
npm run e2e:local -- --port <埠> <spec 檔>      # 瀏覽器測試：自己建置、開預覽、跑完關掉
npm run e2e:local -- --port <埠> --no-build …   # 同一輪改動第二次以後
```

- 不要直接跑 `npx playwright test`，也不要自己開預覽：在 Windows 上會留下佔著埠的程序。
- 幾個 worktree 同時開發時各用各的埠，不要加大 `--workers`。
- 只關自己開的程式。

## 回報

照實寫：做完什麼、沒做什麼、哪些檢查跑了和結果、哪些沒跑。測試沒過就貼出失敗的那幾行，不寫「大致通過」。
