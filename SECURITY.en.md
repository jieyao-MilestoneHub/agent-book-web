# Security policy

[繁體中文](SECURITY.md) | **English**

## Reporting a vulnerability

Please **don’t** report security issues in public issues.

Use GitHub’s private reporting instead: **Security → Report a vulnerability** on this repository. The maintainers aim to reply within 7 days.

## Scope

The site itself is static. The only backend is the Cloudflare Worker the assistant uses (`worker/`): it holds the model key, tracks the day’s spend and records de-identified common questions. These are the reports that matter most:

- anything that lets a page run script not served by this site (XSS, CSP bypass)
- resources loaded from third-party domains, or reader data leaking
- supply-chain risk in the build or in GitHub Actions
- the assistant: getting around the daily spend cap or the rate limit, making it reveal the key or another reader’s content, writing content into the FAQ, or making an answer carry an external link or image

What the assistant has to protect, how, and which test watches each item is in [docs/assistant-security.en.md](docs/assistant-security.en.md).

## Protections in place

- A Content Security Policy on every page (`default-src 'self'`, scripts and styles allowed by hash, `object-src 'none'`)
- In the browser, content is built with `textContent` and DOM APIs only; ESLint forbids `innerHTML`
- No cookies, analytics or external scripts; all fonts are self-hosted
- The assistant connects only to its own backend: the CSP’s `connect-src` allows that one extra origin. The backend has a daily spend cap, a per-IP request limit and a message length limit; the key lives only in a Worker secret, never in the repository
- The backend records only de-identified questions and counts. It stores no conversations and no IP address itself. To limit how many turns one IP address gets in a day, it keeps a hash of the address plus a random salt for that day, together with that day’s turn count, and deletes both along with the salt when the day changes in Taipei time; FAQ entries go live only through a reviewed pull request
- Progress lives only in the reader’s own browser (localStorage) and holds no personal data; the assistant’s conversation is kept in sessionStorage and cleared when the tab closes
- `main` is protected: changes go through pull requests and must pass CI; force pushes are blocked
- GitHub Actions are pinned to commit SHAs with least privilege; Dependabot and secret scanning are on
