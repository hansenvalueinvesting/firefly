# Recall benchmark

How well an agent finds what it saved, with firefly and with Claude Code's own memory, as the number of saved memories grows. The website's Benchmarks section comes from [results/0.5.1.md](results/0.5.1.md).

## What is tested

Only recall. Each system starts with the same memories already saved, and the agent is asked questions about them.

- **Who:** Tomas Brandt, who runs Clearwater Systems, a 12-person company in Sheffield that makes water-quality sensors, with a factory in Poland, chips from Taiwan and AI agents doing much of the work.
- **Memories:** sets of 50, 100, 250 and 500. Every set holds the 20 memories that answer the questions, and 30 traps: memories that look like the answer but are not, such as an older price list or a firmware version that came before the current one. The larger sets add ordinary memories (tickets, meetings, contacts, ops logs) that answer nothing. So the only thing that changes between sizes is how much else is saved.
- **Questions:** 20, four of each kind: find one fact, combine two facts, give the current value of something that changed, work something out from dates, and say that something was never saved.
- **Model:** Claude Haiku, each question asked 5 times in a fresh session.

## The two systems

- **firefly:** the agent gets only `enlighten`, against a fresh firefly holding the set.
- **Claude:** Claude Code's built-in memory. The memories are files in a memory folder with a `MEMORY.md` index, as Claude Code writes them. The agent can read, search and list that folder, and Claude Code loads the index at the start of each session as usual.

Each answer is a single headless `claude -p` run with no other memory, tools or settings.

## Scoring

- **Recall accuracy:** an answer is right if it contains the expected value (for "never saved" questions, the agent must say `NOT SAVED`).
- **Usage:** all tokens the session used per question, input and output.
- **Speed:** seconds per question.
- **Consistency:** the share of questions whose 5 tries all came out the same, all right or all wrong.

## Results (firefly 0.5.1)

| Memories | System | Accuracy | Consistency | Tokens per recall | Seconds per recall |
|---|---|---|---|---|---|
| 50 | firefly | 93% | 90% | 14,980 | 4.7 |
| 50 | Claude | 94% | 85% | 19,041 | 4.8 |
| 100 | firefly | 89% | 95% | 15,884 | 5.1 |
| 100 | Claude | 90% | 85% | 23,891 | 5.1 |
| 250 | firefly | 90% | 100% | 15,831 | 5.0 |
| 250 | Claude | 76% | 75% | 35,674 | 5.2 |
| 500 | firefly | 92% | 95% | 15,615 | 5.2 |
| 500 | Claude | 68% | 60% | 47,099 | 6.0 |

Claude Code loads only the first 200 lines of `MEMORY.md`, so past that point the agent cannot see most of what is saved without searching for it. firefly's usage stays about the same however much is saved.

Every answer from every try is in the matching `.json` file in [results](results). The other files there are earlier runs: [instructions-comparison.md](results/instructions-comparison.md) compares the wordings of firefly's recall instructions that led to 0.5.1, on the older set `clearwater-1` (20, 50 and 100 memories).

## Running it

You need firefly built (`npm run build`) and Claude Code signed in.

```
node bench/run.mjs --set clearwater-2 --sizes 50,250,500 --trials 5
```

Options: `--model`, `--systems firefly,claude`, `--questions f1,c2`, `--concurrency`, `--label`, and `--remark results/<file>.json` to score saved answers again without asking. Results go to `bench/results`. `node bench/trace.mjs` replays questions and prints every call the agent made.

The sets are in [sets](sets): each memory is a file, `questions.json` holds the questions and answers, and `make_set.py` builds the set.
