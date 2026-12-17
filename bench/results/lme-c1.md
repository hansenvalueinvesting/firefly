# LongMemEval: firefly 0.5.16

60 questions from LongMemEval-S (bench/longmemeval/subset.json). Saving and answering: claude-opus-5-5. Marking: claude-sonnet-5-5 with LongMemEval's marking prompts. Save s12-opus, run c1, 2026-12-17.

| Question type | Questions | Accuracy | Saved | Recalled when saved |
|---|---|---|---|---|
| knowledge-update | 10 | 90% | 100% | 100% |
| multi-session | 10 | 90% | 100% | 100% |
| single-session-assistant | 10 | 90% | 90% | 100% |
| single-session-preference | 10 | 80% | 100% | 80% |
| single-session-user | 10 | 100% | 100% | 100% |
| temporal-reasoning | 10 | 100% | 100% | 100% |
| **All** | 60 | 91.7% | 98.2% | 96.4% |

- **Accuracy:** answers marked right (for questions that cannot be answered: the agent said so).
- **Saved:** the memory holds what the answer needs, judged from everything saved. Answerable questions only.
- **Recalled when saved:** accuracy on the questions whose answer was saved.

Saving: 633,960 tokens per question (38.0M in all, about US$134.50 at API prices, 202 agent-minutes); memory kept: 6646 words per question on average.
Answering: 17,072 tokens per question (about US$2.47 in all), 7.3 s per question.
