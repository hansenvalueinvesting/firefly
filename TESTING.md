# Testing

##  Connection Test

**Question:** Whether agents connect to firefly when sessions are started, and whether thry load or use firefly when given a request that does not need memory at all.

**Method:** 20 fresh sessions with CC Fable 5.2, each with firefly 0.2.4 available. Each received one request that did not need memory. Results were read from firefly's activity log. 30 November 2026.

**Data:**

| Measure | Count |
|---|---|
| Sessions started | 20 |
| Had firefly available | 20 |
| Called firefly | 0 |
| Read `INDEX.md` and `CORE.md` before answering | 0 |
| Answered correctly | 20 |

**Conclusion:** Agents connected to firefly on start in every session, and did not call anything for requests that did not need memory in all sessions tested.

## Simple Memory Load and Recall Test

**Question:** Whether the agent loads its memory, reaches the right memory by pathfinding, and answers correctly when given a request that can only be answered from memory.

**Method:** 20 fresh CC Fable 5.2 sessions, each with firefly 0.2.4 available and a memory of 6 files. Each received one request whose answer was held in a single memory. Results were read from firefly's activity log. 30 November 2026.

**Data:**

| Measure | Count |
|---|---|
| Sessions started | 20 |
| Had firefly available | 20 |
| Read `INDEX.md` and `CORE.md` | 20 |
| Read the memory holding the answer | 20 |
| Answered correctly | 20 |
| Changed any memory | 0 |
| Avg unecessary files read | 0.00/6 |

**Conclusion:** Agents loaded memory through firefly, followed the index pathfinding to the right memory, read nothing it did not need, and answered correctly in every session.
