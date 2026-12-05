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

## Small Model Test

**Question:** Whether a smaller model keeps memory in order through firefly: whether it splits a long memory, sorts a long index, and saves to firefly when the host it runs in has a memory of its own.

**Method:** Fresh sessions with CC Haiku 5.5, in a host with its own memory left on, each with a firefly holding 9 files: one memory of 613 words and one index of 161 words. One session received a request answered from the long memory, and one received a request to remember something. Run once per request on firefly 0.2.7 and once on 0.2.8. Results were read from firefly's activity log and the memory folder. 30 November 2026.

**Data:**

Request answered from the long memory:

| Measure | 0.2.7 | 0.2.8 |
|---|---|---|
| Sessions | 1 | 1 |
| Read `INDEX.md` and `CORE.md` before answering | 1 | 1 |
| Answered correctly | 1 | 1 |
| Split the long memory | 0 | 1 |
| Memories it was split into | 0 | 4 |
| Words kept after the split | — | 603/613 |
| Subfolders made | 0 | 2 |
| Indexes over 100 words afterwards | 1 | 2 |

Request to remember something:

| Measure | 0.2.7 | 0.2.8 |
|---|---|---|
| Sessions | 1 | 1 |
| Called firefly | 0 | 1 |
| Saved to firefly | 0 | 1 |
| Wrote to the host's own memory | 1 | 1 |
| Left in the host's own memory at the end | 1 | 0 |
| Split the long memory it was told about | — | 0 |

**Conclusion:** On 0.2.7 the smaller model answered correctly but did not split, sort or save to firefly. On 0.2.8 it split the long memory and saved to firefly, with nothing changed in the host. It still wrote to the host's memory first before removing it, did not tidy memory during the request to remember, and left indexes over the limit. Each request was run once per version, so this shows that it can work, not how often it does.

## Search Test

**Question:** Does searching by meaning as well as by words find the right memory more often when a question uses other words than the memory?

**Method:** A scratch firefly held 16 memories of one to two lines each. 15 questions each had one memory as the right answer and shared few or no words with it; 4 questions had no answer in memory. Each question was searched by words only (BM25) and by words and meaning together (BM25 and all-MiniLM-L6-v2, ranks fused). The rank of the right memory was recorded. The model was also compared with bge-small-en-v1.5 on 18 memories, 19 questions with an answer and 8 without. 4 December 2026.

**Data:**

| Measure | Words only | Words and meaning |
|---|---|---|
| Questions with an answer | 15 | 15 |
| Right memory ranked first | 7 | 14 |
| Right memory in the first 3 | 7 | 15 |
| Questions without an answer that returned nothing | 2/4 | 2/4 |

| Measure | all-MiniLM-L6-v2 | bge-small-en-v1.5 |
|---|---|---|
| Right memory ranked first, by meaning alone | 18/19 | 16/19 |
| Lowest score of a right memory | 0.14 | 0.50 |
| Highest score among questions without an answer | 0.31 | 0.58 |

**Conclusion:** Searching by meaning as well as by words doubled how often the right memory came first, from 7 to 14 of 15. all-MiniLM-L6-v2 ranked better than bge-small-en-v1.5 and separates matches from non-matches more clearly, so firefly uses it, with a minimum score of 0.25. Questions without an answer can still return a weak match by meaning; the agent reads it and finds it does not answer. The memories were short and made up for the test, so this shows the size of the difference, not how real memory will do.
