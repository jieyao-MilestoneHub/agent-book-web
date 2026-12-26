# Agent 理解地圖：互動網站

**繁體中文** | [English](README.en.md)

不會寫程式，也能看懂 AI 客服在做什麼。跟著晴衣選物的客服小晴闖關：先看她答錯，再打開她看到的東西，動手改一個地方，親眼看她的回答怎麼變。

**[開始玩](https://jieyao-milestonehub.github.io/agent-book-web/)**　｜　網站也有 [简体中文](https://jieyao-milestonehub.github.io/agent-book-web/zh-hans/) 和 [English](https://jieyao-milestonehub.github.io/agent-book-web/en/) 版

## 適合誰

PM、求職者、學生：想弄懂 AI 客服為什麼會答錯、該從哪裡改，但不想寫程式的人。網站裡沒有參數要調，只有你本來就會做的判斷：找出錯的那一行、替店長做決定、動手改文件。

## 九站在學什麼

每一站對應書裡的一章。目前開放第 1 到 8 站，第 9 站可以先在地圖上預覽。

| 站                | 這站要回答的問題                                                     | 對應章  | 狀態                                                                      |
| ----------------- | -------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------- |
| 01 模型與系統提示 | 在指令裡寫「不確定就說不知道」，它能照做到什麼程度？                 | 第 1 章 | [開放](https://jieyao-milestonehub.github.io/agent-book-web/stations/01/) |
| 02 找資料         | FAQ 都給它了，它還會答錯嗎？                                         | 第 2 章 | [開放](https://jieyao-milestonehub.github.io/agent-book-web/stations/02/) |
| 03 工具           | 顧客只說「我的訂單到哪了」，它該先問清楚，還是自己猜一筆去查？       | 第 3 章 | [開放](https://jieyao-milestonehub.github.io/agent-book-web/stations/03/) |
| 04 迴圈與記憶     | 退貨辦到一半顧客改口要換貨，它會不會兩張單都開？                     | 第 4 章 | [開放](https://jieyao-milestonehub.github.io/agent-book-web/stations/04/) |
| 05 分流           | 顧客問個運費，也要等它想十秒嗎？                                     | 第 5 章 | [開放](https://jieyao-milestonehub.github.io/agent-book-web/stations/05/) |
| 06 防線與轉真人   | 說錯一次就要公司賠的問題，還能讓它自己答嗎？                         | 第 6 章 | [開放](https://jieyao-milestonehub.github.io/agent-book-web/stations/06/) |
| 07 評估           | 分數說變好了，顧客卻說變難用了，該信誰？                             | 第 7 章 | [開放](https://jieyao-milestonehub.github.io/agent-book-web/stations/07/) |
| 08 框架           | Claude Code、Claude Duet、客服機器人都叫 Agent，它們是同一種東西嗎？ | 第 8 章 | [開放](https://jieyao-milestonehub.github.io/agent-book-web/stations/08/) |
| 09 上線之後       | 一次退貨對話，錢花在哪？                                             | 第 9 章 | 製作中                                                                    |

## 怎麼玩，學得最多

1. **先猜再看。** 每次你做完決定，網站會先讓你猜小晴會怎麼答。就算沒把握也猜一個，別按「直接看結果」。猜錯的地方，就是這一站真正要教你的地方。
2. **一步一步看透視窗。** 揭曉之後，用「上一步／下一步」把五個步驟走一遍，找出是哪一步讓答案變了：紙上換了哪一段文件？
3. **點錯沒關係。** 提示有兩層，先給方向，再指出範圍，不會直接告訴你答案。先自己找，記得比較牢。
4. **站卡先答再翻。** 拿到站卡後，先在心裡回答每一題，再點開對照。
5. **隔天再回來。** 回到地圖時，下一站的預覽會抽一題上一站的站卡考你。隔一段時間再回想，比當天重讀一遍記得久。
6. **玩完一站，再讀書裡對應的那一章。** 網站讓你先有感覺，書裡有完整的拆解、實測數字與來源。

## 你的進度

進度只存在你自己的瀏覽器裡，不用註冊。換瀏覽器或換裝置會從頭開始。在共用電腦上玩完，可以到首頁按「清除進度」（按錯了還能復原）。

## 問小晴：網站上的智能客服

每一頁都可以直接問小晴。選取頁面上的一句話，再按「拿這句問小晴」；或按畫面右緣的泡泡角；電腦上也可以按 `/`。

這個客服跑的就是書裡的程式：照關鍵字找資料、十個工具、入口與出口的檢查、轉真人。每一則回答下面都有一行，寫出這一輪參考了哪幾段文件、花了多少錢、等了幾秒。展開之後，可以看到每一步是程式還是模型做的，以及送進模型的完整內容。

- 網站每天最多花 1 美元呼叫模型。額度用完之後，客服改用沒有接模型的版本：只放文件原文和工具的回傳，不替小晴編話。
- 你在客服視窗裡打的字，會送到這個網站的後端和 OpenAI。跟晴衣選物或這本書有關的問題，後端會去掉個人資料，只記下問題和次數，用來整理常見問答；其他的問題不留。後端不記 IP，也不存整段對話。
- 對話紀錄只放在你這個分頁裡，關掉分頁就清掉。
- 不想把字送出去的話，不要用客服視窗就好，九站關卡完全不受影響。

## 關於這本書

《Agent 理解地圖》預計 2027 年 1 月底以電子書出版。

- 早鳥表單：https://tally.so/r/WJRKQj?utm_source=github
- 訂閱電子報，領免費的 AI 客服檢核表：https://joelagentmap.substack.com/p/ai-20?utm_source=github
- 追蹤更新：[Threads](https://www.threads.com/@joelagentmap)、[Instagram](https://www.instagram.com/joelagentmap/)、[Facebook](https://www.facebook.com/profile.php?id=61596871132633)、[方格子](https://vocus.cc/salon/agentmap)、[工程部落格（英文）](https://blog.convilyn.com/)
- 購買電子書：https://portaly.cc/agentmap
- 讀者聯絡：support@convilyn.com

## 其他

- 為什麼這樣設計，背後的學習研究：[教學設計](docs/teaching-design.md)
- 每次改版用同一把尺檢查：[審查基準](docs/review-criteria.md)，歷次審查紀錄在 [docs/reviews](docs/reviews/)
- 發現錯字、看不懂的地方，或有建議：[開一個 issue](https://github.com/jieyao-MilestoneHub/agent-book-web/issues)
- 想參與開發：[貢獻指南](CONTRIBUTING.md)
- 授權：程式碼採 [MIT](LICENSE)；書的文字與對話保留所有權利（[內容授權](CONTENT-LICENSE.md)）
