# 安全政策

**繁體中文** | [English](SECURITY.en.md)

## 回報漏洞

請**不要**在公開 issue 裡回報安全問題。

請用 GitHub 的私密回報：到本 repo 的 **Security → Report a vulnerability**。維護者會在 7 天內回覆。

## 範圍

這是一個沒有後端的靜態網站，以下幾類問題最需要回報：

- 能讓頁面執行非本站腳本的問題（XSS、CSP 繞過）
- 從第三方網域載入資源，或洩漏讀者資料
- 建置流程或 GitHub Actions 的供應鏈風險

## 已有的防護

- 每頁都有 Content Security Policy（`default-src 'self'`，腳本與樣式以雜湊放行，`object-src 'none'`）
- 瀏覽器端只用 `textContent` 與 DOM API 建立內容，ESLint 禁止 `innerHTML`
- 不使用 cookie、分析或任何外部腳本，字體全部自架
- 進度只存在讀者自己瀏覽器的 localStorage，不含個人資料
- `main` 分支受保護：必須透過 pull request、CI 通過才能合併，禁止強制推送
- GitHub Actions 釘在 commit SHA，權限最小化；Dependabot 與 secret scanning 已開啟
