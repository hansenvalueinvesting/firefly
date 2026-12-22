# Memory benchmark: LongMemEval

How well an agent remembers past conversations, with firefly and with Claude Code's built-in memory. The website's Benchmarks section and the [Benchmarking page](https://hansenvalueinvesting.github.io/firefly/benchmarking.html) come from the results here.

## What is tested

Both saving and recall, on [LongMemEval](https://github.com/xiaowu0162/LongMemEval) (the cleaned LongMemEval-S set). Each question comes with about 50 dated past conversations, roughly 115,000 tokens.

1. **Save:** an agent reads the conversations, oldest first, about 10 at a time, and saves to its memory what it should remember, following that memory's own rules.
2. **Answer:** a fresh agent, given the question's date, answers from its memory alone.
3. **Mark:** a judge marks the answer with LongMemEval's own marking prompts. It also checks whether what was saved holds the answer at all, so a miss shows whether saving or recall failed.

firefly is tested on all 500 questions, run in ten parts of 50 ([longmemeval/chunks-500.json](longmemeval/chunks-500.json)). Claude is tested on 60 of them, 10 of each of the six kinds, picked with a fixed seed ([longmemeval/subset.json](longmemeval/subset.json)). Saving and answering use Claude Opus; the judge is Claude Sonnet.

## The two systems

- **firefly:** a fresh firefly per question. Saving can use all of firefly's tools; answering uses only `enlighten`.
- **Claude:** Claude Code's built-in memory, a memory folder with a `MEMORY.md` index. Saving uses Claude Code's file tools; answering can read, search and list the folder, and Claude Code loads the index at the start of the session as usual.

Each step is a single headless `claude -p` run with no other memory, tools or settings.

## Results (firefly 0.5.24)

All 500 questions, saved and answered once on Claude Opus (`lme-f500`): **91.0%** (455 of 500).

| Kind | Questions | Accuracy | Saved | Found when saved |
|---|---|---|---|---|
| single-session-user | 70 | 98.6% | 98.4% | 98.4% |
| knowledge-update | 78 | 93.6% | 100% | 93.1% |
| temporal-reasoning | 133 | 93.2% | 96.9% | 95.1% |
| single-session-preference | 30 | 90.0% | 96.7% | 93.1% |
| multi-session | 133 | 89.5% | 99.2% | 90.8% |
| single-session-assistant | 56 | 76.8% | 69.6% | 97.4% |
| **All** | 500 | **91.0%** | 94.9% | 94.2% |

- **Accuracy:** answers marked right.
- **Saved:** answerable questions whose saved memory holds the answer.
- **Found when saved:** of those, the share answered right.

Claude's built-in memory was tested on 60 of the questions (`lme-o1-claude` to `lme-o3-claude`) and scored 85.0%. On the same 60, firefly 0.5.24 scored 93.3%.

The first 50 questions were first run on 0.5.23 (86%) and run again from nothing on 0.5.24 (90%), so that all 500 use one version. With the first result the total would be 90.6%.

Earlier runs on the 60 questions: firefly 0.5.16 scored 93.3% (`lme-c1` to `lme-c3`), 0.5.8 scored 93.3% (`lme-x1` to `lme-x3`) and 0.5.7 scored 87.2% (`lme-o1` to `lme-o3`). On Claude Haiku (`lme-r1` to `lme-r3`), firefly scored 67.8% and Claude 56.7%.

Every answer, with its marking, tokens and time, is in the matching `.json` file in [results](results); each `.md` file is that run's table.

## Running it

You need firefly built (`npm run build`), Claude Code signed in, and the data file `longmemeval_s_cleaned.json` from LongMemEval in `bench/data/`.

```
node bench/longmemeval.mjs --save-label s1 --label r1
node bench/longmemeval.mjs --save-label s1 --label r1 --system claude
```

Options: `--steps save,recall,grade`, `--per-type`, `--questions`, `--concurrency`, `--model`, `--judge`. What was saved is kept in `bench/work/`, so answering can be run again on a new version without saving again, and every step resumes where it stopped.
