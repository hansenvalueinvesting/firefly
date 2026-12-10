# LongMemEval: firefly 0.5.6

60 questions from LongMemEval-S (bench/longmemeval/subset.json). Saving and answering: claude-haiku-5-5. Marking: claude-sonnet-5-5 with LongMemEval's marking prompts. Save s1, run r3, 2026-12-10.

| Question type | Questions | Accuracy | Saved | Recalled when saved |
|---|---|---|---|---|
| knowledge-update | 10 | 80% | 100% | 77.8% |
| multi-session | 10 | 70% | 100% | 66.7% |
| single-session-assistant | 10 | 30% | 30% | 100% |
| single-session-preference | 10 | 60% | 100% | 60% |
| single-session-user | 10 | 90% | 100% | 88.9% |
| temporal-reasoning | 10 | 80% | 77.8% | 85.7% |
| **All** | 60 | 68.3% | 83.9% | 76.6% |

- **Accuracy:** answers marked right (for questions that cannot be answered: the agent said so).
- **Saved:** the memory holds what the answer needs, judged from everything saved. Answerable questions only.
- **Recalled when saved:** accuracy on the questions whose answer was saved.

Saving: 1,179,720 tokens per question (70.8M in all, about US$4.56 at API prices, 184 agent-minutes); memory kept: 5808 words per question on average.
Answering: 18,499 tokens per question (about US$0.06 in all), 6.2 s per question.
