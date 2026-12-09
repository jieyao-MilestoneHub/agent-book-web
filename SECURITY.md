# 安全政策／Security policy

## 回報漏洞

請**不要**在公開 issue 裡回報安全問題。

請用 GitHub 的私密回報：到本 repo 的 **Security → Report a vulnerability**（Private vulnerability reporting）。我們會在 7 天內回覆。

## 範圍

這是一個沒有後端的靜態網站。我們特別在意：

- 能讓頁面執行非本站腳本的問題（XSS、CSP 繞過）
- 從第三方網域載入資源，或洩漏讀者資料
- 建置流程或 GitHub Actions 的供應鏈風險

## 已有的防護

- 每頁都有 Content Security Policy（`default-src 'self'`，腳本與樣式以雜湊放行，`object-src 'none'`）
- 瀏覽器端只用 `textContent` 與 DOM API 建立內容，ESLint 禁止 `innerHTML`
- 不使用 cookie、分析或任何外部腳本，字體全部自架
- 進度只存在讀者自己瀏覽器的 localStorage，不含個人資料
- GitHub Actions 釘在 commit SHA，權限最小化；Dependabot 每週更新

---

Please report vulnerabilities privately through **Security → Report a vulnerability** on this repository, not in public issues. We aim to respond within 7 days.
