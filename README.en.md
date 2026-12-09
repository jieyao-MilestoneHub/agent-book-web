# AgentMap: the interactive companion to _The Agent Map_

[繁體中文](README.md) | **English**

Follow Xiao Qing, the AI support assistant at Qingyi Select, from a customer’s question to her reply. There are nine stations, one for each chapter of the book. At each one you watch her get something wrong, change one setting yourself, and see how her answer changes.

Readers don’t need to code. The site only asks for judgements a reader would actually make: spot the line that caused the mistake, decide as the store owner, fix the document. It never exposes parameters such as “hybrid search”, “weights” or “similarity thresholds”.

## What’s on the site

| Page         | Path                    | Contents                                                                                                      |
| ------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| Map          | `/en/`                  | The nine-station route map, a preview of each station, your progress, unlocked words, the book’s chapter list |
| Station      | `/en/stations/02/`      | Three levels, with the “look inside” panel always open beside them                                            |
| Station card | `/en/stations/02/card/` | The piece you filled in, the six station-card questions, a hint of the next station                           |

Three locales, each at its own URL: Traditional Chinese (`/`), Simplified Chinese (`/zh-hans/`) and English (`/en/`). Station 2, “Looking things up”, is open; the other stations can be previewed and are marked “Being built”.

## Teaching design: why it works this way

Each mechanism is grounded in learning research, and uses only replies recorded in the book’s test log. Xiao Qing’s answers are never invented.

1. **Predict, then observe** (Predict–Observe–Explain)
   - Each time the reader makes a new choice (whose word wins in level 2, fixing the document in level 3), the panel first shows the new page sent to the model and stops at “Model reads”.
   - The reader guesses whether she will answer ✗ no returns, △ can’t promise, or ✓ can return, and only then sees the reply. A wrong guess costs nothing; the page just says “look inside and find the step where it changed”.
   - Guessing before seeing the answer gives a moderate learning benefit for the questions guessed (St. Hilaire et al. 2024 meta-analysis of the prequestion effect, g = 0.54). Here the reader guesses exactly what the site teaches: what the model will say, given what is on its page.
2. **Try first, explanation after** (Productive Failure; Sinha & Kapur 2021, a meta-analysis of 53 studies)
   - Each level starts with the reader acting; “What this level showed” comes only after it is solved.
   - Wrong clicks in level 1 get two tiers of hints: first the hint recorded in the book, then, on a second miss, a dashed outline around the right line. It points the way without giving the answer.
3. **Feedback that says why** (Wisniewski, Zierer & Hattie 2020: feedback works according to the information it carries)
   - A wrong choice is not just marked wrong. The panel replays that choice, with the recorded explanation.
4. **Self-paced** (Mayer’s segmenting, signalling and contiguity principles)
   - The five steps of the panel can be stepped back, forward and replayed, each with one plain-language line.
   - With “reduce motion” set in the system, nothing plays automatically.
   - On phones, “Level” and “Look inside” are tabs, and the page switches to “Look inside” after each answer, so the result is never a long scroll away.
5. **Spaced recall** (the testing effect)
   - Back on the map after finishing a station, the next station’s preview asks one question from the previous station card. The reader thinks first, then reveals the answer.
6. **Progress and glossary**
   - Progress is kept in the browser’s localStorage: which levels are done, which station is finished, which words are unlocked. No personal data. It can be cleared, and the clear can be undone.

Left out on purpose: points, leaderboards and timers. They don’t help understanding and add load.

## Development

Requires Node.js 22 or later.

```sh
npm ci                 # install from the lockfile
npm run dev            # local dev server at http://localhost:4321
npm run check          # type check
npm run lint           # ESLint + Prettier
npm test               # unit tests (level state, saved progress)
npm run test:e2e       # end-to-end: a full station, accessibility (axe), CSP, no-JS, horizontal scroll
npm run build          # static site in dist/
```

## Project structure

```
src/
  content/            # all copy, one folder per locale
    zh-hant/          #   the source text (Traditional Chinese)
    zh-hans/          #   generated from zh-hant by npm run gen:zh-hans, then proofread
    en/               #   English translation
  lib/
    schema.ts         # Zod schema for the content; bad data fails the build
    station-machine.ts# state of a station’s three levels (pure functions, unit tested)
    progress.ts       # saved progress
    i18n.ts           # locales and paths
  components/         # page components (Astro)
  scripts/            # in-browser interaction, plain TypeScript, no client framework
  styles/             # tokens.css (the book’s style), base.css, site.css
  pages/              # routes: /, /zh-hans/, /en/
docs/design/          # the original design handoff (exported from a Claude Design canvas)
tests/                # unit (Vitest), e2e (Playwright)
```

## Content rules

- Every line spoken by Xiao Qing or a customer, and every “ask 3 times” result, comes from the measured responses recorded in the book’s `02_全書設定檔` (master settings file). **Don’t write new replies for her, and don’t create combinations the book never tested.**
- The book never shows version numbers (v0, v1), and neither does the site.
- Text in square brackets `[...]` or `［...］` is a placeholder and must be replaced before launch.
- Panel explanations with `pipeline[].reviewed: false` are drafts written for the site and await the author’s review.
- Xiao Qing’s replies in English are translations; the English pages say the originals were recorded in Chinese.

How to add a station is in [CONTRIBUTING.en.md](CONTRIBUTING.en.md).

## Security and privacy

- Fully static: no backend, no cookies, no analytics or tracking scripts.
- All fonts are self-hosted; nothing loads from Google Fonts or any other domain (checked by the e2e tests).
- Every page has a Content Security Policy: `default-src 'self'`, with scripts and styles allowed by hash.
- In the browser, the DOM is built with `textContent` only; ESLint forbids `innerHTML`.
- GitHub Actions are pinned to commit SHAs with least privilege; Dependabot checks dependencies weekly.

To report a security issue, see [SECURITY.en.md](SECURITY.en.md).

## Deployment

`npm run build` produces `dist/`, which any static host can serve.

- **GitHub Pages**: in Settings → Pages, set Source to GitHub Actions, then run “Deploy to GitHub Pages” from the Actions tab.
- **Sub-path**: when deploying under a sub-path, set the `BASE_PATH` (for example `/agent-book-web/`) and `SITE_URL` environment variables.
- **Netlify / Cloudflare Pages**: the security headers in `public/_headers` apply automatically.

Links still to fill in before launch (early-bird form, newsletter) live in `src/site.config.ts`.

## Licences

- **Code**: [MIT](LICENSE).
- **The book’s text, the dialogue of Xiao Qing and the customers, and the station cards** (`src/content/`, `docs/design/`): all rights reserved; see [CONTENT-LICENSE.en.md](CONTENT-LICENSE.en.md).
- **Fonts**: Noto Sans TC / SC / Latin, IBM Plex Mono and LXGW WenKai (SIL Open Font License 1.1), self-hosted through Fontsource and lxgw-wenkai-webfont.

## References

- Sinha, T., & Kapur, M. (2021). When problem solving followed by instruction works: Evidence for productive failure. _Review of Educational Research_, 91(5). doi:10.3102/00346543211019105
- Wisniewski, B., Zierer, K., & Hattie, J. (2020). The power of feedback revisited: A meta-analysis of educational feedback research. _Frontiers in Psychology_, 10, 3087. doi:10.3389/fpsyg.2019.03087
- St. Hilaire, K. J., Chan, J. C. K., & Ahn, D. (2024). Guessing as a learning intervention: A meta-analytic review of the prequestion effect. _Psychonomic Bulletin & Review_, 31, 411–441. doi:10.3758/s13423-023-02353-8
- Pan, S. C., & Carpenter, S. K. (2023). Prequestioning and pretesting effects: A review of empirical research, theoretical perspectives, and implications for educational practice. _Educational Psychology Review_. doi:10.1007/s10648-023-09814-5
- Mayer, R. E. (2021). _Multimedia Learning_ (3rd ed.). Cambridge University Press.
- Roediger, H. L., & Karpicke, J. D. (2006). Test-enhanced learning: Taking memory tests improves long-term retention. _Psychological Science_, 17(3), 249–255.
