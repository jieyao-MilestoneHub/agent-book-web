# Teaching design: why it works this way

[繁體中文](teaching-design.md) | **English**

For teachers, instructional designers and anyone curious about the method. Every mechanism on the site is grounded in learning research.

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
   - On phones, the level and “Look inside” stack in one column. When a guess is revealed, the page scrolls straight to “Same question, 10 times”, so readers don’t have to hunt for the result.
5. **Spaced recall** (the testing effect)
   - Back on the map after finishing a station, the next station’s preview asks one question from the previous station card. The reader thinks first, then reveals the answer.
6. **Progress and glossary**
   - Progress is kept in the browser’s localStorage: which levels are done, which station is finished, which words are unlocked. No personal data. It can be cleared, and the clear can be undone.

Left out on purpose: points, leaderboards and timers. They don’t help understanding and add load.

## References

- Sinha, T., & Kapur, M. (2021). When problem solving followed by instruction works: Evidence for productive failure. _Review of Educational Research_, 91(5). doi:10.3102/00346543211019105
- Wisniewski, B., Zierer, K., & Hattie, J. (2020). The power of feedback revisited: A meta-analysis of educational feedback research. _Frontiers in Psychology_, 10, 3087. doi:10.3389/fpsyg.2019.03087
- St. Hilaire, K. J., Chan, J. C. K., & Ahn, D. (2024). Guessing as a learning intervention: A meta-analytic review of the prequestion effect. _Psychonomic Bulletin & Review_, 31, 411–441. doi:10.3758/s13423-023-02353-8
- Pan, S. C., & Carpenter, S. K. (2023). Prequestioning and pretesting effects: A review of empirical research, theoretical perspectives, and implications for educational practice. _Educational Psychology Review_. doi:10.1007/s10648-023-09814-5
- Mayer, R. E. (2021). _Multimedia Learning_ (3rd ed.). Cambridge University Press.
- Roediger, H. L., & Karpicke, J. D. (2006). Test-enhanced learning: Taking memory tests improves long-term retention. _Psychological Science_, 17(3), 249–255.
