# LongMemEval: Claude Code's built-in memory

60 questions from LongMemEval-S (bench/longmemeval/subset.json). Saving and answering: claude-opus-5-5. Marking: claude-sonnet-5-5 with LongMemEval's marking prompts. Save s2-opus, run o3-claude, 2026-12-10.

| Question type | Questions | Accuracy | Saved | Recalled when saved |
|---|---|---|---|---|
| knowledge-update | 10 | 90% | 100% | 100% |
| multi-session | 10 | 100% | 100% | 100% |
| single-session-assistant | 10 | 20% | 10% | 100% |
| single-session-preference | 10 | 100% | 100% | 100% |
| single-session-user | 10 | 100% | 100% | 100% |
| temporal-reasoning | 10 | 100% | 100% | 100% |
| **All** | 60 | 85% | 83.9% | 100% |

- **Accuracy:** answers marked right (for questions that cannot be answered: the agent said so).
- **Saved:** the memory holds what the answer needs, judged from everything saved. Answerable questions only.
- **Recalled when saved:** accuracy on the questions whose answer was saved.

Saving: 874,562 tokens per question (52.5M in all, about US$133.26 at API prices, 210 agent-minutes); memory kept: 3669 words per question on average.
Answering: 17,403 tokens per question (about US$1.25 in all), 7.4 s per question.
