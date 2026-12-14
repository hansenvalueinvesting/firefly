# LongMemEval: firefly 0.5.7

60 questions from LongMemEval-S (bench/longmemeval/subset.json). Saving and answering: claude-opus-5-5. Marking: claude-sonnet-5-5 with LongMemEval's marking prompts. Save s7-opus, run x1, 2026-12-14.

| Question type | Questions | Accuracy | Saved | Recalled when saved |
|---|---|---|---|---|
| knowledge-update | 10 | 90% | 100% | 100% |
| multi-session | 10 | 90% | 100% | 100% |
| single-session-assistant | 10 | 80% | 80% | 100% |
| single-session-preference | 10 | 90% | 100% | 90% |
| single-session-user | 10 | 100% | 100% | 100% |
| temporal-reasoning | 10 | 100% | 100% | 100% |
| **All** | 60 | 91.7% | 96.4% | 98.1% |

- **Accuracy:** answers marked right (for questions that cannot be answered: the agent said so).
- **Saved:** the memory holds what the answer needs, judged from everything saved. Answerable questions only.
- **Recalled when saved:** accuracy on the questions whose answer was saved.

Saving: 1,161,105 tokens per question (69.7M in all, about US$155.88 at API prices, 236 agent-minutes); memory kept: 6379 words per question on average.
Answering: 17,575 tokens per question (about US$2.40 in all), 6.2 s per question.
