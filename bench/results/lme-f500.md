# LongMemEval: firefly 0.5.24

All 500 questions of LongMemEval-S (order: bench/longmemeval/chunks-500.json). Saving and answering: claude-opus-5-5. Marking: claude-sonnet-5-5 with LongMemEval's marking prompts. Save full-opus, run f500, 2026-12-19.

| Question type | Questions | Accuracy | Saved | Recalled when saved |
|---|---|---|---|---|
| knowledge-update | 78 | 93.6% | 100% | 93.1% |
| multi-session | 133 | 89.5% | 99.2% | 90.8% |
| single-session-assistant | 56 | 76.8% | 69.6% | 97.4% |
| single-session-preference | 30 | 90% | 96.7% | 93.1% |
| single-session-user | 70 | 98.6% | 98.4% | 98.4% |
| temporal-reasoning | 133 | 93.2% | 96.9% | 95.1% |
| **All** | 500 | 91% | 94.9% | 94.2% |

- **Accuracy:** answers marked right (for questions that cannot be answered: the agent said so).
- **Saved:** the memory holds what the answer needs, judged from everything saved. Answerable questions only.
- **Recalled when saved:** accuracy on the questions whose answer was saved.

Saving: 771,644 tokens per question (385.8M in all, about US$1213.55 at API prices, 2171 agent-minutes); memory kept: 6354 words per question on average.
Answering: 17,815 tokens per question (about US$21.43 in all), 10.6 s per question.
