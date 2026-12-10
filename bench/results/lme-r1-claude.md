# LongMemEval: Claude Code's built-in memory

60 questions from LongMemEval-S (bench/longmemeval/subset.json). Saving and answering: claude-haiku-5-5. Marking: claude-sonnet-5-5 with LongMemEval's marking prompts. Save s1, run r1-claude, 2026-12-10.

| Question type | Questions | Accuracy | Saved | Recalled when saved |
|---|---|---|---|---|
| knowledge-update | 10 | 70% | 100% | 77.8% |
| multi-session | 10 | 50% | 77.8% | 57.1% |
| single-session-assistant | 10 | 30% | 30% | 33.3% |
| single-session-preference | 10 | 50% | 100% | 50% |
| single-session-user | 10 | 70% | 88.9% | 75% |
| temporal-reasoning | 10 | 60% | 77.8% | 71.4% |
| **All** | 60 | 55% | 78.6% | 63.6% |

- **Accuracy:** answers marked right (for questions that cannot be answered: the agent said so).
- **Saved:** the memory holds what the answer needs, judged from everything saved. Answerable questions only.
- **Recalled when saved:** accuracy on the questions whose answer was saved.

Saving: 946,186 tokens per question (56.8M in all, about US$4.35 at API prices, 190 agent-minutes); memory kept: 6353 words per question on average.
Answering: 14,525 tokens per question (about US$0.10 in all), 6 s per question.
