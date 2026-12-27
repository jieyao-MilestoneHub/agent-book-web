# 安全政策

**繁體中文** | [English](SECURITY.en.md)

## 回報漏洞

請**不要**在公開 issue 裡回報安全問題。

請用 GitHub 的私密回報：到本 repo 的 **Security → Report a vulnerability**。維護者會在 7 天內回覆。

## 範圍

網站本身是靜態的。唯一的後端是智能客服用的 Cloudflare Worker（`worker/`），它保管模型的金鑰、計算每天的花費、記下去識別後的常見問題。以下幾類問題最需要回報：

- 能讓頁面執行非本站腳本的問題（XSS、CSP 繞過）
- 從第三方網域載入資源，或洩漏讀者資料
- 建置流程或 GitHub Actions 的供應鏈風險
- 智能客服：繞過每日花費上限或限流、讓客服說出金鑰或其他讀者的內容、把內容寫進常見問答、讓回答帶出外部連結或圖片

智能客服要守住什麼、怎麼守、由哪個測試盯著，寫在 [docs/assistant-security.md](docs/assistant-security.md)。

## 已有的防護

- 每頁都有 Content Security Policy（`default-src 'self'`，腳本與樣式以雜湊放行，`object-src 'none'`）
- 瀏覽器端只用 `textContent` 與 DOM API 建立內容，ESLint 禁止 `innerHTML`
- 不使用 cookie、分析或任何外部腳本，字體全部自架
- 智能客服只連自己的後端：CSP 的 `connect-src` 只多放行那一個來源。後端有每日花費上限、每個 IP 的請求上限與訊息長度上限；金鑰只放在 Worker 的 secret，不進 repo
- 後端只記下去識別後的問題與次數，不存對話，也不存 IP 本身。為了限制每個 IP 每天能問幾輪，後端會暫存「IP 加當天隨機鹽」的雜湊和當天的輪數，台北時間換日時連同鹽一起刪掉；常見問答要經過人工審查的 pull request 才會上線
- 進度只存在讀者自己瀏覽器的 localStorage，不含個人資料；客服的對話紀錄只放在 sessionStorage，關掉分頁就清掉
- `main` 分支受保護：必須透過 pull request、CI 通過才能合併，禁止強制推送
- GitHub Actions 釘在 commit SHA，權限最小化；Dependabot 與 secret scanning 已開啟
