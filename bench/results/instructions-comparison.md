# Recall instructions compared (firefly 0.5.0, Haiku, clearwater-1)

Averages over runs; each run is 20 questions x 5 trials per size. Accuracy / consistency / tokens per question / seconds per question.

| Memories | Original (1 run) | One topic (3 runs) | Look up the thing (2 runs) | Both (3 runs) |
|---|---|---|---|---|
| 20 | 89% / 80% / 12,978 / 4.5 | 93.7% / 90% / 12,609 / 4.4 | 90.0% / 88% / 13,106 / 4.6 | **94.7%** / 90% / 13,383 / 4.7 |
| 50 | 84% / 80% / 13,396 / 4.7 | 85.3% / 92% / 13,197 / 4.6 | 82.0% / 82% / 14,128 / 5.0 | **88.3%** / 80% / 14,417 / 4.9 |
| 100 | 82% / 85% / 13,582 / 4.6 | 87.0% / 88% / 14,099 / 4.8 | 88.0% / 90% / 15,016 / 5.0 | **89.3%** / 93% / 15,179 / 5.1 |
| Overall accuracy | 85.0% | 88.7% | 86.7% | **90.8%** |
