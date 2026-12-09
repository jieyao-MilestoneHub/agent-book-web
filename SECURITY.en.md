# Security policy

[繁體中文](SECURITY.md) | **English**

## Reporting a vulnerability

Please **don’t** report security issues in public issues.

Use GitHub’s private reporting instead: **Security → Report a vulnerability** on this repository. The maintainers aim to reply within 7 days.

## Scope

This is a static site with no backend. These are the reports that matter most:

- anything that lets a page run script not served by this site (XSS, CSP bypass)
- resources loaded from third-party domains, or reader data leaking
- supply-chain risk in the build or in GitHub Actions

## Protections in place

- A Content Security Policy on every page (`default-src 'self'`, scripts and styles allowed by hash, `object-src 'none'`)
- In the browser, content is built with `textContent` and DOM APIs only; ESLint forbids `innerHTML`
- No cookies, analytics or external scripts; all fonts are self-hosted
- Progress lives only in the reader’s own browser (localStorage) and holds no personal data
- `main` is protected: changes go through pull requests and must pass CI; force pushes are blocked
- GitHub Actions are pinned to commit SHAs with least privilege; Dependabot and secret scanning are on
