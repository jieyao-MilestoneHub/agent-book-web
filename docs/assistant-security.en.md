# Security design for the assistant

[繁體中文](assistant-security.md) | **English**

This document states what “Ask Xiao Qing” has to protect, how each item is protected and which automated check watches it. Read it before changing `worker/`, `src/lib/assistant/` or `src/scripts/assistant-*`. To report a vulnerability, see [SECURITY.en.md](../SECURITY.en.md).

## What is protected

| Asset                                                     | Why it matters                                                                                     |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| The OpenAI key, the admin token and the state-signing key | A leak means someone else spends your money or reads the FAQ candidate list                        |
| The daily spend cap                                       | The endpoint is public, so the cap is the only thing between it and the bill                       |
| What readers type                                         | It goes to the backend and to OpenAI; it must not be logged or shown to another reader             |
| The site’s pages                                          | Neither model output nor reader input may become something the page executes                       |
| The FAQ candidate list                                    | The author reads it and may publish from it, so it must not carry personal data or planted content |

The back office (orders, return slips) is fictional data from the story and lives in the reader’s own browser. It is not an asset, but it is sent to the model, so it is still attack surface (see R3).

## What an attacker is assumed to be able to do

1. Call the backend directly with a script, with any `Origin` header.
2. Send anything: any length, any field, a forged conversation history, a forged “awaiting confirmation” state, forged back-office data.
3. Use many IP addresses.
4. Put instructions in a question, in forged history or in back-office data to pull the model off its system prompt (prompt injection).
5. Read all the source code of the site and the Worker, including the system prompt.

Out of scope: taking over the Cloudflare or OpenAI account, or getting write access to the repository. Those are covered by account settings (see “Account settings”).

## Requirements

Status: **Done** is implemented and tested; **To do** is assigned; **Settings** is for the account owner.

### Keys and configuration

| #   | Requirement                                                                                                                                                                                                                                                                    | Status |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| R1  | Keys live only in Worker secrets. They never appear in the repository, `wrangler.toml`, build output, the browser, or any response or event.                                                                                                                                   | Done   |
| R2  | Bad configuration turns the model off; it never loosens anything. If `ALLOWED_ORIGIN` is empty, is `*` or is not https (localhost excepted), or `ADMIN_TOKEN` or `STATE_KEY` is shorter than 32 characters, `/chat` answers only with `fallback` and `/admin/faq` answers 401. | Done   |

### Input

| #   | Requirement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Status                                       |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| R3  | Every field from the browser is validated against an allowlist: unknown fields are rejected, strings have length limits, arrays have count limits, enum values are compared one by one, and back-office data (slip numbers, orders, items, statuses, dates, stock keys, idempotency keys) is accepted only in the formats the book’s code produces. A failed validation answers 400 and calls no model.                                                                                                                                                                                                                                                                       | Done                                         |
| R4  | A request is at most 32KB; a message is at most 500 characters; a turn makes at most 6 model calls; every kind of call has an output-token ceiling.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Done                                         |
| R5  | The Worker signs the conversation state. Every `state` it returns carries an HMAC-SHA256 signature (keyed by the `STATE_KEY` secret, covering an expiry time). If the next request’s state has a wrong, expired or missing signature, the Worker drops the history, the summary and any pending confirmation, resets the back-office data to its initial contents, treats the message as the first of a new conversation and runs the entry check as usual; if the request is only a confirmation reply, it answers with `fallback` (reason `unsigned`) and calls no model. Without a valid signature a confirmation cannot be resumed, so the entry check cannot be skipped. | Done                                         |
| R6  | The entry check runs on every turn except the resumption of a confirmation; a blocked message and the fixed refusal stay in the history for the reader to see, but are not sent in any later model call and enter neither the summary nor the FAQ.                                                                                                                                                                                                                                                                                                                                                                                                                            | Done (the confirmation path is closed by R5) |

### Spend and abuse

| #   | Requirement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Status             |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| R7  | Before every model call the ledger reserves the worst-case cost; if it cannot, the call is not made. Reading the balance and reserving are one uninterruptible action. **Failure counts as the most expensive case**: the reserved amount is recorded as spent at once and the difference is refunded only when the model answers; a failed call, an aborted call, a dropped connection or an expired reservation is never recorded as 0. The handler uses `ctx.waitUntil` so settlement finishes after a disconnect.                                                                                                               | Done               |
| R8  | Three rate limits: 10 requests a minute per IP; 60 requests a minute for the whole site; 40 turns a day per IP (every request that would start the model counts as a turn, including a reply to a confirmation). Exceeding any of them answers 429 and the browser falls back to the version without a model. The first two live in memory only. The third is persisted under the key `HMAC-SHA256(IP, salt of the day)`: the salt is random, new every day and stored only in the ledger, and it is deleted together with the previous day’s counts when the day changes in Taipei time. The IP address itself is never persisted. | Done               |
| R9  | The origin check is a first filter, not a protection: nothing may rely on “the request came from our site”.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Done (design rule) |
| R10 | Prices are configuration. If the model name OpenAI reports differs from the configured one, the more expensive price applies, and the events report the model version truthfully.                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Done               |

### Output

| #   | Requirement                                                                                                                                                                                                                      | Status |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| R11 | Model and tool output reaches the page only through `textContent`. No `innerHTML`, `insertAdjacentHTML`, `outerHTML`, `document.write`, `eval`, `new Function`, or `setTimeout` with a string.                                   | Done   |
| R12 | Code removes external links from answers; answers never produce images, iframes or any URL that loads by itself. The “Go to station N” button can point only at an existing station page, and code validates the station number. | Done   |
| R13 | Backend errors do not leak: OpenAI’s error messages, stack traces and configuration values never reach a response, only fixed error codes.                                                                                       | Done   |
| R14 | Every Worker response carries `cache-control: no-store`, `x-content-type-options: nosniff` and `referrer-policy: no-referrer`; CORS echoes only an exactly matching origin, without credentials and without wildcards.           | Done   |

### Data and privacy

| #   | Requirement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Status |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| R15 | The Worker writes no logs (no `console.*` in the code) and stores no conversations, no answers and no IP addresses. Rate limiting stores a salted hash of the IP for the current day and its turn count (see R8), deleted when the day changes.                                                                                                                                                                                                                                                                                                                                                                         | Done   |
| R16 | The FAQ list stores only: the de-identified question (up to 200 characters), the role, the locale, a count, and the first and latest dates. The entry model rewrites the question first; code then masks email addresses, phone numbers and long numbers. **A question is recorded only in the request where the entry check actually ran**; the question and the role are never taken from state sent by the browser. The list holds at most 2,000 rows; when full, only counts of existing questions are updated.                                                                                                     | Done   |
| R17 | Requests to OpenAI carry nothing that identifies the reader (`user`, `safety_identifier`, `prompt_cache_key` and `metadata` are never sent), and every request sends `store: false` to ask for no storage. Checked on 2026-12-27 against developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create: `store` is the only parameter in the reference that controls whether a completion is stored; when it is omitted, the project’s logging setting decides. Whatever OpenAI keeps for abuse monitoring is outside this parameter and depends on the account’s data-retention settings. | Done   |
| R18 | Without a backend the panel says, truthfully, that what you type stays in this browser; with one it says it goes to the backend and to OpenAI.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Done   |

### Site and supply chain

| #   | Requirement                                                                                                                                                             | Status |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| R19 | The CSP’s `connect-src` is `'self'` plus the one configured backend origin; no `unsafe-inline`, no `unsafe-eval`, no wildcards.                                         | Done   |
| R20 | Neither the browser code nor the Worker adds runtime dependencies. `worker/` has only `wrangler` for deployment, pinned to an exact version, with a committed lockfile. | Done   |
| R21 | The only place the Worker connects to is OpenAI’s Chat Completions endpoint; the URL is a constant in the code, never built from configuration or input.                | Done   |
| R22 | GitHub Actions are pinned to commit SHAs with least privilege; Dependabot covers the root, `worker/` and Actions.                                                       | Done   |

## How this is kept from regressing

1. **`tests/unit/security.test.ts`** (runs in CI every time) inspects the source and the configuration directly: key patterns, forbidden DOM APIs, logging in the Worker, outbound URLs, the maximum of every limit, the CSP and the dependency lists. Loosen any of them and the test fails. Every “Done” requirement that can be written as a rule is here.
2. **`tests/unit/worker/`** holds behaviour tests. Every requirement has at least one test where an attacker tries it and is stopped, not only tests of the normal path. For a new requirement, write the failing attack test first and then change the code.
3. **`tests/e2e/`** checks that there are no CSP violations, no requests to any external domain, and no outbound request at all without a backend.
4. **A manual step before merging** (B6 in `docs/review-criteria.en.md`): a pull request that touches the assistant runs Claude Code’s `/security-review` once and pastes the result into the description; each finding is fixed or explained.
5. **Changing this document**: to loosen any requirement, change this document first and give the reason in the pull request, then change the code. A loosening that changes only code and tests is sent back in review.

## Account settings (for the account owner)

| Where        | What                                                                                                                                                                                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare   | Two-step verification on the account. Three Worker secrets: `OPENAI_API_KEY`, `ADMIN_TOKEN` and `STATE_KEY` (generate the last two with `openssl rand -hex 32` each). Set `ALLOWED_ORIGIN` to the site’s origin. |
| OpenAI       | A separate project and key for this site; restrict the key to chat only; set a monthly budget and usage alerts; two-step verification on the account.                                                            |
| GitHub       | Keep branch protection on `main`, secret scanning with push protection and Dependabot alerts on; the repository variable `ASSISTANT_API` holds only the Worker’s URL, never a key.                               |
| Key rotation | If a leak is suspected: revoke the key in the OpenAI dashboard and set the secret again; reset `ADMIN_TOKEN` and `STATE_KEY` (after that, conversations in progress start again from a new message).             |

## Deliberately not done

- **No bot check (Cloudflare Turnstile).** It loads a script from a third-party domain, which breaks the site’s promise to load nothing external. Abuse is bounded by R7 and R8; this is reconsidered only under sustained attack.
- **The system prompt is not protected.** It is printed in the book and sits in a public repository; nothing depends on it being secret.
- **The fictional back-office data is not encrypted.** It is part of the story and the reader can see it anyway.

## Remaining risk

- Someone willing to use many IP addresses can use up the day’s budget, or keep the site-wide 60 requests a minute full. Other readers then get the version without a model; spending does not exceed the cap.
- Readers who share one public IP address (a school, an office, a mobile network) share the 40 turns a day.
- Counting turns per day needs to recognise the same IP, so the ledger holds one day of salted hashes. Someone who obtains both that day’s salt and the keys can recover IPv4 addresses by trying each one; once the day changes and the salt is deleted, they cannot. Only the owner of the Cloudflare account can read the ledger.
- The model can still be talked into saying something it should not. The entry and exit checks lower the odds and guarantee nothing; an answer is seen only by the person who asked and is labelled as generated live.
- The daily cap is only as accurate as the configured prices. The monthly budget in the OpenAI dashboard is the second line of defence.
- Reservations use the configured price and settlements use the reported model (R10). If the entry and exit checks are configured with a cheaper model and OpenAI reports a different name, a settlement can be larger than its reservation, so the day’s recorded spend can pass the cap slightly (by at most the difference on the calls in flight); later calls then fail to reserve.
