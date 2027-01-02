# The Agent Map: interactive site

[繁體中文](README.md) | **English**

See what an AI support assistant is actually doing, no coding needed. Play through stations with Xiao Qing, the assistant at Qingyi Select: watch her get it wrong, open up what she saw, change one thing yourself, and see how her answer changes.

**[Start playing](https://jieyao-milestonehub.github.io/agent-book-web/en/)**　|　Also in [繁體中文](https://jieyao-milestonehub.github.io/agent-book-web/) and [简体中文](https://jieyao-milestonehub.github.io/agent-book-web/zh-hans/)

## Who it’s for

Product managers, job seekers and students who want to understand why an AI assistant gets things wrong and where to fix it, without writing code. There are no parameters to tune, only judgements you already know how to make: spot the line that caused the mistake, decide as the store owner, fix the document.

## What the nine stations cover

Each station matches a chapter of the book. Stations 1 to 8 are open; station 9 can be previewed on the map.

| Station                         | The question it answers                                                                                               | Chapter | Status                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------- |
| 01 Model and system prompt      | You told it “if you’re not sure, say you don’t know.” How far will it follow that?                                    | 1       | [Open](https://jieyao-milestonehub.github.io/agent-book-web/en/stations/01/) |
| 02 Looking things up            | It has the FAQ now. Can it still get the answer wrong?                                                                | 2       | [Open](https://jieyao-milestonehub.github.io/agent-book-web/en/stations/02/) |
| 03 Tools                        | The customer only says “where’s my order?” Should it ask first, or guess an order and look it up?                     | 3       | [Open](https://jieyao-milestonehub.github.io/agent-book-web/en/stations/03/) |
| 04 Loops and memory             | Halfway through a return, the customer asks for an exchange instead. Will it open both?                               | 4       | [Open](https://jieyao-milestonehub.github.io/agent-book-web/en/stations/04/) |
| 05 Routing                      | They only asked about shipping. Why does it also carry tools that can open returns and send emails?                   | 5       | [Open](https://jieyao-milestonehub.github.io/agent-book-web/en/stations/05/) |
| 06 Guardrails and human handoff | If one wrong answer means the company pays, should it still answer on its own?                                        | 6       | [Open](https://jieyao-milestonehub.github.io/agent-book-web/en/stations/06/) |
| 07 Evaluation                   | The score says it got better, but customers say it got harder to use. Which do you trust?                             | 7       | [Open](https://jieyao-milestonehub.github.io/agent-book-web/en/stations/07/) |
| 08 Frameworks                   | Claude Code, Claude Duet and support chatbots are all called agents. Are they the same kind of thing?                 | 8       | [Open](https://jieyao-milestonehub.github.io/agent-book-web/en/stations/08/) |
| 09 After launch                 | One “I’ve opened this jacket. Can I still return it?” What does it cost, and how many seconds does the customer wait? | 9       | Being built                                                                  |

## How to learn the most

1. **Guess before you look.** After each choice, the site asks you to predict Xiao Qing’s reply. Guess even if you’re unsure, and skip “Just show me”. Where your guess is wrong is exactly what the station is there to teach.
2. **Step through the “look inside” panel.** Once the answer is out, use “Previous step” and “Next step” to walk the five steps and find the one that changed her answer: which document on the page was swapped?
3. **Wrong clicks are fine.** Hints come in two tiers, first a direction, then a narrower area; they never just hand you the answer. Finding it yourself makes it stick.
4. **Answer the station card before opening it.** When you get the card, answer each question in your head first, then open it to compare.
5. **Come back the next day.** On the map, the next station’s preview asks one question from the last station card. Recalling after a gap lasts longer than rereading the same day.
6. **Read the matching chapter after each station.** The site gives you the feel for it; the book has the full breakdown, measured numbers and sources.

## Your progress

Progress is kept only in your own browser: no sign-up, and nothing is collected. A different browser or device starts from scratch. On a shared computer, use “Clear progress” on the map page when you’re done (and “Undo” if you clicked it by mistake).

## About the book

_The Agent Map_ (published in Traditional Chinese) is planned as an ebook for late January 2027.

- Early-bird form: https://tally.so/r/WJRKQj?utm_source=github
- Subscribe to the newsletter and get the free AI customer service checklist: https://joelagentmap.substack.com/p/ai-20?utm_source=github
- Follow: [Threads](https://www.threads.com/@joelagentmap), [Instagram](https://www.instagram.com/joelagentmap/), [Facebook](https://www.facebook.com/profile.php?id=61596871132633), [Medium](https://medium.com/@yhocotw31016), [Engineering blog](https://blog.convilyn.com/)
- Buy the ebook: https://portaly.cc/agentmap
- Reader contact: support@convilyn.com

## More

- Why it’s designed this way, and the learning research behind it: [Teaching design](docs/teaching-design.en.md)
- The yardstick for every change: [Review criteria](docs/review-criteria.en.md), with past review records in [docs/reviews](docs/reviews/)
- Found a typo, something unclear, or have a suggestion: [open an issue](https://github.com/jieyao-MilestoneHub/agent-book-web/issues)
- Want to contribute code: [Contributing](CONTRIBUTING.en.md)
- Licences: code under [MIT](LICENSE); the book’s text and dialogue all rights reserved ([content licence](CONTENT-LICENSE.en.md))
