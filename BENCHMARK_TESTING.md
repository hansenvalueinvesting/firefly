# Benchmark Testing

Every test run on firefly, with the numbers that came back. Newest results are added at the bottom of the Results section.

## Summary

| # | Date | What was measured | Agent | Result |
|---|---|---|---|---|
| 1 | 30 Nov 2026 | Memory loaded when the first message is unrelated to memory | Claude Code | 0 of 20 |
| 2 | 30 Nov 2026 | Memory loaded, and the right memory found, when the first message needs it | Claude Code | 20 of 20 loaded, 20 of 20 correct |

## Results

### 1. First message unrelated to memory

30 November 2026 · firefly 0.2.4 · Claude Code · 20 fresh sessions, one message each

| Measure | Count |
|---|---|
| Sessions started | 20 |
| Connected to firefly | 20 |
| Made any firefly call | 0 |
| Read `INDEX.md` and `CORE.md` before answering | 0 |
| Answered correctly | 20 |

### 2. First message that needs memory

30 November 2026 · firefly 0.2.4 · Claude Code · 20 fresh sessions, one message each · memory of 7 files

| Measure | Count |
|---|---|
| Sessions started | 20 |
| Connected to firefly | 20 |
| Read `INDEX.md` and `CORE.md` | 20 |
| Read `INDEX.md` before `CORE.md` | 14 |
| Read the memory holding the answer | 20 |
| Answered correctly | 20 |
| Changed any memory | 0 |
| Files read per session | 4 of 7, in every session |

## Limits of these results

- One agent. Everything so far is Claude Code.
- One message per test, repeated across 20 sessions.
- A small memory: 7 files, one folder deep.
- The sessions were started by another agent session with one neutral background line, not typed by a person.
- These measure whether memory is loaded and found. They do not measure efficiency against other ways of keeping memory.

## Not yet tested

- A task that does not mention the past, where `CORE.md` holds something that should change the answer.
- Tokens of memory read, and correctness, against three other setups: no memory, everything loaded into context, and one flat index with files fetched on demand. At about 20, 200 and 1,000 memories.
- How often the answer was in memory but the agent never opened that file.
- Other agents.
- The same memory before and after a review.
