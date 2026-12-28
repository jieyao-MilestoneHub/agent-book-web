# Copy guidelines

[繁體中文](copy-style.md) | **English**

The site’s first readers are product managers, job seekers and students who don’t write code. They read while they play, so every sentence has to be clear at a glance. These guidelines cover every word the site writes itself. Lines from the book stay as they are.

## 1. Text you must not rewrite

These are the book’s originals or measured results. Change them only when the book changes:

- every line spoken by Xiao Qing or a customer (`ask`, `answer.quote`, `cantDoAsk`)
- what goes to the model: system prompt, documents, tool definitions, tool results, logs (`system`, `docs`)
- each chapter’s opening question (`hook`) and title (`chapter`)
- measured figures: counts, tokens, seconds, similarity scores, dates, prices

English versions of these are translations. Keep them faithful to the Chinese, not smoother than it.

## 2. Sentences

**1. Use the verb that names the action.** Avoid verbs that hide what happens: do, handle, use, get, give, make, process, deal with.

| ✗                       | ✓                                                               |
| ----------------------- | --------------------------------------------------------------- |
| Give her tools          | Let her call the order-lookup tool                              |
| Handle the return       | Create the return order                                         |
| Leave it to the program | The program filters out this passage before it goes on the page |

**2. One idea per sentence.** If a sentence has two actions or more than two commas, split it.

- ✗ Try another way and see her answer change, then collect the station card and fill in a piece of the map.
- ✓ Try another way and watch her answer change. Clear all three levels to collect the station card.

**3. Say who does it.** The site is about who is responsible for each step: the program, the model, Xiao Qing, the store or the reader. Make the subject clear. Prefer active voice.

**4. Connect the sentences.** Start the next sentence from the key word of the last one, and keep events in the order they happen.

**5. Address the reader as “you”.** Describe the site’s own design in the third person (“this station”, “Chapter 2 of the book”). Never “I” or “we”.

**6. Plain over clever.** No slogans, parallel triplets, “not A but B” constructions, or idioms translated word for word from Chinese. Read each sentence aloud: if a native speaker wouldn’t say it, rewrite it.

**7. No inflation.** Avoid “crucial”, “powerful”, “seamless”, “unlock”, “leverage”. State observations as observations.

## 3. Terms

| Use                                  | Not                     |
| ------------------------------------ | ----------------------- |
| Xiao Qing                            | the bot, the AI         |
| system prompt                        | instructions, prompt    |
| context (the page sent to the model) | prompt content          |
| tool, call a tool                    | function, invoke, API   |
| look inside (the panel)              | window, viewer          |
| Ask Xiao Qing (the site’s assistant) | chatbot, AI helper      |
| Qingyi Select support, book guide    | mode 1, mode 2          |
| generated live, measured in the book | AI answer, right answer |
| level, piece, station card           | task, badge, card       |

## 4. Style

- Sentence case for headings, labels and buttons.
- Curly quotes (“ ” ‘ ’); no em or en dashes.
- Buttons name the action: “Look inside”, “Strike the old copy”, never “OK” or “Next page”.
- British spelling throughout: licence, metre, colour, organise.
