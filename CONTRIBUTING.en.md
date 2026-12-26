# Contributing

[繁體中文](CONTRIBUTING.md) | **English**

Thanks for helping. Before you start, read the [teaching design](docs/teaching-design.en.md) and “Changing copy” below: the site only uses replies recorded in the book.

## Workflow

```sh
npm ci
npm run dev
```

`main` is protected: work on a branch, open a pull request, and it merges (squashed) once CI passes. Before opening one, run locally:

```sh
npm run check && npm run lint && npm test && npm run test:e2e
```

CI runs the same checks, and also confirms the Simplified Chinese content is in sync with the Traditional and that `npm audit` finds no high-severity issues.

## Changing copy

Before writing site copy, read the [copy guidelines](docs/copy-style.en.md): name the action, one idea per sentence, say who does it.

- The source text is `src/content/zh-hant/`. After editing it, run `npm run gen:zh-hans` to regenerate Simplified Chinese, then **read the result**, especially words that differ across the strait (資料, 程式). The conversion rules are in `scripts/gen-zh-hans.mjs`.
- English lives in `src/content/en/` and is kept in sync by hand. A unit test checks that all three locales have the same level structure.
- Lines spoken by Xiao Qing or a customer may only come from the measured responses recorded in the book’s `02_全書設定檔`. **Don’t write new ones**, and don’t create combinations the book never tested.
- Use full-width punctuation in Chinese and curly quotes (’ “ ”) in English. No dashes anywhere on the site.

## The assistant, “Ask Xiao Qing”

The assistant is different from the levels: levels show only measured responses, while the assistant answers on the spot. So every answer is labelled with its source, and the reader can tell which lines are records from the book:

- **Generated live**: written by the model just now, with the model name shown. This text must not be copied into levels, station cards or any site copy.
- **Measured in the book**: when the question is exactly a line registered in the book, show the existing `answer.quote`.
- **Document text / tool result** and **fixed reply**: with no model connected, only these two appear. Don’t make up words for Xiao Qing.

Other rules:

- The book’s code is ported in `src/lib/assistant/` and shared by the browser and `worker/`. When the book changes, run `python scripts/gen-assistant-fixtures.py` to regenerate the comparison data; the unit tests show where the port differs from the book.
- Every step emits an event (`src/lib/assistant/types.ts`) that says whether the program or the model did it, how long it took, how many tokens and how much money, with the text sent to the model and the text that came back. No step may be hidden from the reader.
- Collapsed, each answer has one line under it: which passages it used, the cost and the time. Details open one layer at a time.
- Tests never call a real model. The e2e tests use sample event streams (add `?af=<name>` to the URL), and the Worker tests use a mock model.
- The FAQ (`src/content/zh-hant/faq.json`) holds only reviewed content: `npm run faq:pull` fetches candidate questions, the author writes answers against the manuscript and opens a pull request.
- For deploying the backend and setting the daily spend cap, see [`worker/README.md`](worker/README.md).

## Adding a station

1. Find the recorded lines and measured results for that chapter in the book’s settings file.
2. Copy `src/content/zh-hant/station-02.json` to `station-0N.json` and fill in:
   - `docs`: the documents that appear in the file cabinet and on the page
   - `levels`: three levels, each with a `task` (`find-line` to click a line, `choose` to pick one, `fix` to edit) and `states` (what is on the page, what she says, and the “ask 3 times” result in each state)
   - `card`: the six station-card questions
3. Add the new file to `bundle()` in `src/lib/i18n.ts`, and set the station’s `playable` to `true` in `stations.json`.
4. Generate Simplified Chinese and add the English translation.
5. Run `npm test`: the schema catches misspelt document names or states.

If the three task types in `station-machine.ts` aren’t enough, open an issue first rather than adding a one-off case for a single station.

## Code

The code is part of the book and readers open it. Read the [code style](docs/code-style.en.md) first: every file opens with a comment, names carry their unit, logic stays apart from the environment, a test name is a full sentence, and no step is hidden from the reader. The rules a machine can check are in `tests/unit/code-style.test.ts`.

When developing with Claude Code, `CLAUDE.md` and `.claude/skills/` in the repository bring in the same rules.

## Design rules

- Colours, fonts and spacing always come from the tokens in `src/styles/tokens.css`; no hard-coded colours or pixel spacing.
- No inline `style="..."`: the CSP blocks it.
- Every interactive element has `:focus-visible` and a hit area of at least 44px.
- Animate only `transform` and `opacity`, and support `prefers-reduced-motion`.
- Never signal state by colour alone (✓ ✗ △, dashed borders, text).
- In the browser, build DOM with `textContent` or `h()` from `src/scripts/dom.ts` only.

## Commits and pull requests

- One change per pull request, saying what changed and why.
- For interface changes, attach before-and-after screenshots (one desktop, one phone).
- When you change a level, a station card or the home page, fill in the manual checks in the PR template, following the [review criteria](docs/review-criteria.en.md).

## Project structure

```
src/
  content/            # all copy, one folder per locale
    zh-hant/          #   the source text (Traditional Chinese)
    zh-hans/          #   generated from zh-hant by npm run gen:zh-hans, then proofread
    en/               #   English translation
  lib/
    assistant/        # the assistant: the book’s code ported (search, tools, checks) and the event types, shared by the browser and the worker
    schema.ts         # Zod schema for the content; bad data fails the build
    station-machine.ts# state of a station’s three levels (pure functions, unit tested)
    progress.ts       # saved progress
    i18n.ts           # locales and paths
  components/         # page components (Astro)
  scripts/            # in-browser interaction, plain TypeScript, no client framework
  styles/             # tokens.css (the book’s style), base.css, site.css
  pages/              # routes: /, /zh-hans/, /en/
worker/               # the assistant’s backend (Cloudflare Worker): model calls, daily spend cap, common-question log
docs/design/          # the original design handoff (exported from a Claude Design canvas)
tests/                # unit (Vitest), e2e (Playwright)
```

## Deployment

`npm run build` produces `dist/`, which any static host can serve.

- **GitHub Pages**: merging a pull request into `main` deploys automatically (`.github/workflows/deploy.yml`). To redeploy, run “Deploy to GitHub Pages” from the Actions tab.
- **Sub-path**: when deploying under a sub-path, set the `BASE_PATH` (for example `/agent-book-web/`) and `SITE_URL` environment variables.
- **Netlify / Cloudflare Pages**: the security headers in `public/_headers` apply automatically.

Links still to fill in before launch (early-bird form, newsletter) live in `src/site.config.ts`.
