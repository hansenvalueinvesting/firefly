# LongMemEval: Claude Code's built-in memory

60 questions from LongMemEval-S (bench/longmemeval/subset.json). Saving and answering: claude-haiku-5-5. Marking: claude-sonnet-5-5 with LongMemEval's marking prompts. Save s1, run r2-claude, 2026-12-10.

| Question type | Questions | Accuracy | Saved | Recalled when saved |
|---|---|---|---|---|
| knowledge-update | 10 | 90% | 100% | 88.9% |
| multi-session | 10 | 40% | 77.8% | 42.9% |
| single-session-assistant | 10 | 30% | 30% | 33.3% |
| single-session-preference | 10 | 40% | 100% | 40% |
| single-session-user | 10 | 80% | 88.9% | 87.5% |
| temporal-reasoning | 10 | 60% | 77.8% | 71.4% |
| **All** | 60 | 56.7% | 78.6% | 63.6% |

- **Accuracy:** answers marked right (for questions that cannot be answered: the agent said so).
- **Saved:** the memory holds what the answer needs, judged from everything saved. Answerable questions only.
- **Recalled when saved:** accuracy on the questions whose answer was saved.

Saving: 946,186 tokens per question (56.8M in all, about US$4.35 at API prices, 190 agent-minutes); memory kept: 6353 words per question on average.
Answering: 14,156 tokens per question (about US$0.10 in all), 5.9 s per question.
