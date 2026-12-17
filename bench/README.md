# Memory benchmark: LongMemEval

How well an agent remembers past conversations, with firefly and with Claude Code's built-in memory. The website's Benchmarks section and the [Benchmarking page](https://hansenvalueinvesting.github.io/firefly/benchmarking.html) come from the results here.

## What is tested

Both saving and recall, on [LongMemEval](https://github.com/xiaowu0162/LongMemEval) (the cleaned LongMemEval-S set). Each question comes with about 50 dated past conversations, roughly 115,000 tokens.

1. **Save:** an agent reads the conversations, oldest first, about 10 at a time, and saves to its memory what it should remember, following that memory's own rules.
2. **Answer:** a fresh agent, given the question's date, answers from its memory alone.
3. **Mark:** a judge marks the answer with LongMemEval's own marking prompts. It also checks whether what was saved holds the answer at all, so a miss shows whether saving or recall failed.

The test uses 60 of the 500 questions, 10 of each of the six kinds, picked with a fixed seed ([longmemeval/subset.json](longmemeval/subset.json)). Saving and answering use Claude Opus; the judge is Claude Sonnet.

## The two systems

- **firefly:** a fresh firefly per question. Saving can use all of firefly's tools; answering uses only `enlighten`.
- **Claude:** Claude Code's built-in memory, a memory folder with a `MEMORY.md` index. Saving uses Claude Code's file tools; answering can read, search and list the folder, and Claude Code loads the index at the start of the session as usual.

Each step is a single headless `claude -p` run with no other memory, tools or settings.

## Results (firefly 0.5.16)

One save, answered three times, all on Claude Opus: firefly 0.5.16 in `lme-c1` to `lme-c3`, Claude in `lme-o1-claude` to `lme-o3-claude`.

| System | Accuracy | Saved | Found when saved | Consistency |
|---|---|---|---|---|
| firefly | 93.3% | 98.2% | 98.2% | 96.7% |
| Claude | 85.0% | 83.9% | 100% | 100% |

- **Accuracy:** answers marked right, averaged over the three runs.
- **Saved:** questions whose saved memory holds the answer.
- **Found when saved:** of those, the share answered right.
- **Consistency:** questions marked the same in all three runs.

firefly 0.5.8, with six tools and longer rules, also scored 93.3% (`lme-x1` to `lme-x3`, saved 96.4%). firefly 0.5.7, before its rules said to save what the assistant itself gave, scored 87.2% (`lme-o1` to `lme-o3`). An earlier run on Claude Haiku (`lme-r1` to `lme-r3`) scored firefly 67.8% and Claude 56.7%; its files are kept in results too.

Every answer, with its marking, tokens and time, is in the matching `.json` file in [results](results); each `.md` file is that run's table.

## Running it

You need firefly built (`npm run build`), Claude Code signed in, and the data file `longmemeval_s_cleaned.json` from LongMemEval in `bench/data/`.

```
node bench/longmemeval.mjs --save-label s1 --label r1
node bench/longmemeval.mjs --save-label s1 --label r1 --system claude
```

Options: `--steps save,recall,grade`, `--per-type`, `--questions`, `--concurrency`, `--model`, `--judge`. What was saved is kept in `bench/work/`, so answering can be run again on a new version without saving again, and every step resumes where it stopped.
