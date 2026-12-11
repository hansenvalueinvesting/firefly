# LongMemEval: firefly 0.5.7

60 questions from LongMemEval-S (bench/longmemeval/subset.json). Saving and answering: claude-opus-5-5. Marking: claude-sonnet-5-5 with LongMemEval's marking prompts. Save s2-opus, run o3, 2026-12-10.

| Question type | Questions | Accuracy | Saved | Recalled when saved |
|---|---|---|---|---|
| knowledge-update | 10 | 100% | 100% | 100% |
| multi-session | 10 | 100% | 100% | 100% |
| single-session-assistant | 10 | 30% | 30% | 100% |
| single-session-preference | 10 | 100% | 100% | 100% |
| single-session-user | 10 | 100% | 100% | 100% |
| temporal-reasoning | 10 | 100% | 100% | 100% |
| **All** | 60 | 88.3% | 87.5% | 100% |

- **Accuracy:** answers marked right (for questions that cannot be answered: the agent said so).
- **Saved:** the memory holds what the answer needs, judged from everything saved. Answerable questions only.
- **Recalled when saved:** accuracy on the questions whose answer was saved.

Saving: 1,012,604 tokens per question (60.8M in all, about US$132.95 at API prices, 199 agent-minutes); memory kept: 3770 words per question on average.
Answering: 16,773 tokens per question (about US$1.59 in all), 7.4 s per question.
