# Code style

[繁體中文](code-style.md) | **English**

The code in this repository is part of the book: readers open it to see how Xiao Qing really works. So working is not enough. Someone who has read the book and never seen this code should understand a file by reading it from top to bottom.

The rules a machine can check are in `tests/unit/code-style.test.ts`, ESLint and TypeScript’s strictest settings. This document covers the judgement they can’t check.

## 1. Files

1. **Every file opens with a comment** saying what it does, why it is done this way and which file it pairs with. Use words a reader understands; don’t repeat the file name.
2. **One file, one job.** A new file stays under 400 lines; past that, split by responsibility, not by line count.
3. **Keep logic apart from the environment.** Calculations, rules and state transitions are pure functions that touch no network, clock, DOM or storage; the environment comes in as parameters. Example: `LedgerCore` in `worker/src/ledger.ts` is the logic and `do.ts` only connects it to SQLite; time arrives through a `now` parameter so tests can set it.
4. **Code ported from the book names its source**: which file and which function (for example `source: { file: XQ_PY, symbol: 'confirm' }`). Behaviour matches the book, guaranteed by the fixture tests; where it differs on purpose, the reason is written down.

## 2. Names

1. A name says what the thing is, not its type: `spentUsd`, `reservedUsd`, not `num` or `data2`.
2. **Numbers carry their unit**: `RESERVATION_TTL_MS`, `MAX_BODY_BYTES`, `costUsd`, `inputTokens`.
3. A number or string that appears twice, or needs explaining, becomes a named constant with one line above it saying why it has that value.
4. Booleans start with `is`, `has` or `can`, or are adjectives (`allowed`, `blocked`).
5. Use the book’s and the contract’s words: the book says “entry check”, so the code says `entry`, not an invented `preCheck`.

## 3. Functions

1. A function does one thing and fits on one screen (about 40 lines). Past that, find the steps inside it and name each one.
2. Handle the exceptions first and return early; the main path does not sit inside three levels of `if`.
3. More than three parameters become one named object.
4. Don’t mutate arguments; copy (`structuredClone`) and say so in the name or a comment.
5. Every outcome is expressed in the return type (`'answer' | 'paused'`, `TurnInput | string`); `null` does not stand for three different things.

## 4. Types

1. No `any`, `@ts-ignore`, `@ts-expect-error` or `eslint-disable`. If the type is wrong, fix the type.
2. Data from outside (the browser, an API, sessionStorage) is `unknown` until validated. The validator lives next to the type.
3. Use union types and `switch` to list every case, so the compiler complains when one is missing.
4. Types are documentation: a one-line comment on a field gives its unit, who produces it and when it is empty.

## 5. Comments

1. **Say why, not what.** `// keep one call for the exit check` is good; `// add one to i` is not.
2. Always comment what looks like a mistake: deliberate repetition, a case deliberately left unhandled, two lines whose order matters.
3. Comments are in Traditional Chinese and follow the [copy style](copy-style.en.md): one thing per sentence, and say who does it.
4. No TODO, FIXME or commented-out code. Unfinished work goes in an issue or a report.

## 6. Errors

1. Fail on the safe side: missing configuration, failed validation or an unreachable backend all fall back to the version without a model; nothing is loosened.
2. Errors given to the outside are fixed codes (`'rate-limited'`, `'too-large'`) with no internal message.
3. A `catch` is never empty without a line saying why swallowing the error is fine.

## 7. Tests

1. **A test name is a full sentence** that states the rule.
2. Every rule gets at least three cases: normal, the boundary (exactly at the limit) and someone misusing it on purpose.
3. Write the failing test first, then change the code. For a bug fix, the test reproduces the bug.
4. Tests use no network, no real clock and no real model.
5. Test data shows its intent: `capUsd: 1`, `0.6` spent, `0.5` requested, not a row of unrelated numbers.

## 8. Keep it visible

This rule is specific to this project: **no step the reader can’t see**.

1. Everything the flow does emits an event (`src/lib/assistant/types.ts`): who did it (code or model), how long it took, how many tokens, how much money, and the text sent in and received.
2. Every number on screen can be computed from the events; when a total doesn’t add up, the page says so instead of adjusting it.
3. What can’t be done, wasn’t measured or is simulated is stated on the page and in the docs.

## 9. Commits

1. One commit, one thing. The subject is an English imperative stating the result (`Keep one turn-start per turn`); the body says why.
2. Run `npm run check && npm run lint && npm test` before committing and commit only when all pass. A check that wasn’t run is named as not run in the report.
3. Never commit keys, `.env`, screenshots, build output or personal notes.

## Ask yourself when done

- Could a reader who has never seen this code say what it does from the opening comment and the function names alone?
- If this function were pasted into the book as an example, what would have to be deleted first? Delete it now.
- Did I write anything for “maybe later”?
