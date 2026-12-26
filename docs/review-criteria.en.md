# Review criteria

[繁體中文](review-criteria.md) | **English**

This document sets one yardstick for every change. Whether you open a new station, change a level or rework the home page, check it against this list. The goal is twofold: problems that were fixed stay fixed, and new work is at least as good as the current version.

The criteria come from the trial review on 18 December 2026 ([record](reviews/2026-12-18.md)). That review looked through three kinds of reader against four standards and found more than 50 problems. Apart from recorded quotes the author chose to keep, all were fixed in #19. This document fixes that way of judging in place.

## Four standards

Every problem belongs to one standard. Hold each screen against these four:

1. **You know what to do at first glance**: each screen has one main action, and the reader never has to guess the next step.
2. **The feedback after an action satisfies**: after doing something, the reader sees at once whether it was right and why, and the result is visible, not covered.
3. **The logic holds and the wording is clean**: levels agree with each other, the numbers add up, and each term gets a plain definition the first time it appears.
4. **It reads like someone cared**: follows the [copy rules](copy-style.en.md), with no filler and no signs of work in progress.

Truthfulness comes before all four: every line from Xiao Qing or the customer, and every number, must match the book’s test records. If it doesn’t, leave it out, or label it “simulated” and say why.

The assistant is the only place where text is produced on the spot, so three more rules apply to it:

- Every answer is labelled with its source: generated live, measured in the book, document text / tool result, or fixed reply. Text generated live does not go into levels, station cards or site copy.
- With no model connected, an answer holds only document text, tool results and the fixed replies written in the book’s code.
- The cost, tokens and seconds the assistant shows are measured on that run. A step that called no model shows US$0 and says it was decided by fixed rules.

## Severity

- **High**: the reader will misunderstand, stop trusting the site or get stuck. For example, a quote or number that doesn’t match the records, levels that contradict each other, placeholder text on screen, or no visible next step on the first screen.
- **Medium**: the reader can finish but is confused, or misses what the level should teach.
- **Low**: wording or visual details that don’t affect understanding.

## Release gate

A change merges into main only when it passes both A and B.

### A. Automated checks (CI blocks)

1. Format, types, unit tests, build: `npm run lint`, `npm run check`, `npm test`, `npm run build`.
2. Content rules (`tests/unit/review.test.ts`):
   - No bracketed notes, “for the author” placeholders or TODOs.
   - Every result after a store-owner choice or a fix explains why.
   - Every result in a level has the same number of runs.
   - Station cards keep their six section names; “Where the money goes” has numbers; further reading has https links; the recall question before a station is a real question.
   - The site says “station”, not “Chapter N’s Xiao Qing”.
   - Traditional Chinese has no 爲, no em dashes and no half-width punctuation after Chinese; Simplified Chinese uses mainland terms.
   - Length limits (Traditional Chinese characters; English × 3.6): reveal why and notes 70, lesson 80, level brief 100, each station-card paragraph 180. Nothing over the limit is deleted: it is split into the key line and a folded detail (`whyMore`, `lessonMore`, `briefMore`); long card answers get paragraph breaks and further reading is one entry per line. All three languages fold and break in the same places; a note and its why never say the same sentence.
3. Browser checks (`tests/e2e/`, once on desktop and once on mobile):
   - Accessibility (axe), CSP, no external requests, no horizontal scrolling, no Chinese on English pages.
   - The styles actually loaded.
   - The home page shows the title and main button on the first screen, for first visits and returning visits, in all three languages.
   - Results aren’t covered by the guide bar when revealed; the page and the guide bar don’t jump between beats.
   - At the reveal the guide bar holds one key line; the test details are folded under the run counts and close when the level changes.
4. The assistant’s security rules (`tests/unit/security.test.ts`, against the [security design](assistant-security.en.md)): no keys in the repository, no limit loosened, no API that treats a string as HTML, no logging in the Worker, no connection except to OpenAI, no weaker CSP, no extra dependency.

### B. Manual checks (the reviewer ticks each one)

1. **Quotes**: every `answer.quote` can be found word for word in the book repo’s test results. The PR description names the file, for example run 1 of T1 in `ch_03/code/results/order_tools_results.md`.
2. **Numbers**: tokens, run counts, seconds and amounts all match the test records or the book’s footnotes. Anything without a record is labelled “simulated”, with where to recompute it.
3. **Consistency**: the same customer, order and file are in the same state across levels. What’s on the page supports every line Xiao Qing says.
4. **One thing per level**: in every level the reader does one thing with their own hands; the unlocked word is what the level actually shows; each station has at least one level with a before-and-after from the measured numbers.
5. **Screenshots**: these screens have been looked at and are fine:
   - Home: desktop 1280×900 and mobile 500px wide, first visit and returning visit.
   - Every level changed: one at “your turn” and one at the reveal.
   - Any station card changed, and the completion page.
6. **Assistant security** (when `worker/`, `src/lib/assistant/`, `src/scripts/assistant-*` or the CSP changes):
   - Against the [security design](assistant-security.en.md), the PR description names the requirements touched.
   - Every requirement touched has a test where an attacker tries it and is stopped.
   - Claude Code’s `/security-review` has been run and its result is in the PR description; each finding is fixed or explained.
   - To loosen any requirement, the security design changes first, in the same PR, with the reason.

## Done for a station

When a new station opens, all of these hold:

- It starts with one line from the customer and Xiao Qing’s actual wrong reply.
- Each of the three levels has one thing to do. Before the guess, the page already shows the new version; the reveal says whether the guess was right, why, and which line on the page shows it.
- When the page changes, the guide says which part was added or removed and marks that line; when it doesn’t change, nothing is said.
- Speech bubbles hold only Xiao Qing’s and the customer’s own words; narration and statistics sit outside.
- Every term has a plain definition the first time it appears and goes into the glossary.
- One screen, one point: the guide bar says why; run counts, tokens and trade-offs are folded. The lesson gives the level’s conclusion first, with the rest folded.
- The station card has six sections: what it is, why you need it, when you don’t need it, where the money goes (with numbers), a real case, further reading (with links).

## Measuring the effect: trial readers

Each time a station opens, or the home page or level flow changes a lot, ask 3 target readers to try it: one PM, one job seeker, one student. Each walks 1 or 2 stations. Record:

- **Time**: compare with “about 15 minutes per station” on the home page. If the median is over 22 minutes or under 8, change the content or the home page.
- **Finishing**: it passes only if all 3 finish; if anyone stops, note where.
- **Understanding**: after finishing, without looking, they answer the first question on the station card, “What is it”. At least 2 of 3 get the core idea; for station 3, that the model only writes which tool to use and a program does the lookup.
- **Where they got stuck**: ask for one sentence on what was hardest.

Write the results into `docs/reviews/`, next to the review records.

## Review process

1. Use the [template](reviews/TEMPLATE.md) every time, in the same format as the 18 December review: grouped by kind of reader, each row giving severity, page, what happens, why it’s a problem, suggestion and standard.
2. State the scope: which pages, languages and devices were checked, and which weren’t.
3. After fixing, mark each item in the same record with how it was fixed and the PR number.
4. When a problem can be written as a rule, add it to `tests/unit/review.test.ts` or `tests/e2e/review.spec.ts`. Keep the manual list for judgements a rule can’t make.
5. Compare with the previous review: problems fixed last time must not come back. High severity must be zero before release.
