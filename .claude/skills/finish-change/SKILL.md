---
name: finish-change
description: The closing checklist for any change in this repo. Use before committing, before saying a task is done, and before writing a report to the coordinator or the user.
---

# 收尾：提交前與回報前

照順序做。任何一步沒過，就回去修，不往下走。

## 1. 自己看一遍

- `git status --short` 和 `git diff`：只有這次任務該改的檔案。多出來的還原或說明。
- 沒有金鑰、`.env`、截圖、建置產物、自己的筆記。
- 改了 `src/content/zh-hant/`：跑 `npm run gen:zh-hans`，並同步 `src/content/en/`。

## 2. 自動檢查

```sh
npm run check && npm run lint && npm test
```

改到畫面，再跑自己那一支瀏覽器測試（桌機和手機都會跑）：

```sh
npm run e2e:local -- --port <自己的埠> tests/e2e/<自己的>.spec.ts
```

## 3. 審查（照改動的種類）

| 改到                                                            | 做                                                               |
| --------------------------------------------------------------- | ---------------------------------------------------------------- |
| 兩個以上的程式檔                                                | `/simplify`，再 `/code-review`                                   |
| `worker/`、`src/lib/assistant/`、`src/scripts/assistant-*`、CSP | 加跑 `/security-review`，並照 `assistant-security` 收尾          |
| 畫面                                                            | 實際看：桌機 1280×900、手機寬 500px 各一張，三種語言至少各看一頁 |
| 畫面上的字                                                      | 對照 `docs/copy-style.md`                                        |

每個發現都修掉，或寫明為什麼不適用。

## 4. 提交

- 一個 commit 一件事。標題是英文祈使句、說出結果；內文說為什麼。
- 結尾加上工作階段指定的 `Co-Authored-By`。
- 不 push、不開 PR，除非使用者說要。

## 5. 回報

固定寫這幾段，照實寫：

1. **需要協調者處理的事**（契約、共用檔案、別條線的問題）：放最前面，一次列完。
2. **做完的**：每項一句，附 commit。
3. **沒做的**：每項一句，寫原因。
4. **檢查結果**：每個指令跑了沒有、幾個過、幾個沒過；沒過的貼出那幾行。
5. **跟原本要求不同的決定**：做了什麼、為什麼。
