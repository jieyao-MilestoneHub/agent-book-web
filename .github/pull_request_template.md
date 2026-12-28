## 改了什麼

<!-- 一兩句：哪一站、哪一關、首頁或站卡的哪裡 -->

## 審查基準（docs/review-criteria.md）

自動檢查交給 CI。下面這些請逐項確認：

- [ ] 原話：每一句 `answer.quote` 都對得到書稿 repo 的實測結果（寫出檔案與第幾次）
- [ ] 數字：token、次數、秒數、金額都對得到實測紀錄或書稿註腳；沒有紀錄的標成「模擬」
- [ ] 前後一致：同一位顧客、同一張單、同一份檔案跨關狀態一致，紙上的內容撐得起小晴說的每一句
- [ ] 一關一件事：解鎖的新詞是這一關演出的事
- [ ] 智能客服（改到 `worker/`、`src/lib/assistant/`、`src/scripts/assistant-*`、CSP 才需要）：寫出碰到 [安全設計](../docs/assistant-security.md) 的哪幾條、補了哪些攻擊測試，並貼上 `/security-review` 的結果
- [ ] 截圖：首頁（桌機 1280×900、手機 500px，第一次來與回訪）、改到的每一關（換你動手與揭曉）、改到的站卡

## 對照的實測紀錄

<!-- 例如：ch_03/code/results/order_tools_results.md T1 第 1 次 -->
