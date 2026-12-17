# Search model test (2026-12-07)

Question: can a reranker or a local decision model make enlighten's search more accurate without making it slow?

## Method

- Search only, no agent and no Claude usage: `findByLayers` from `dist/search.js` (0.5.2), run directly.
- Memory: the 521-memory `clearwater-2` firefly from the 0.5.1 benchmark run, with its cached vectors.
- 30 searches written by Claude for the 15 memories that answer the benchmark's questions. Each memory gets one search naming the thing ("Kirklees pilot") and one paraphrase ("council trial of our sensors"). Some paraphrases sit next to the set's deliberate traps, such as an old supplier or an old staff memo.
- Right = the memory the search lands on is the expected one. Nearby = the expected memory is the runner-up, or the search stopped at the folder holding it, so an agent finds it with one more call.
- Time = median of 5 runs per search, after warm-up, on the Mac mini (M4 Pro), 2 threads.
- Rerankers and Decima pick from up to 6 candidates: the current result, its runner-up, and the top 3 by meaning and the top 3 by words. "close" runs them only when the current search names a runner-up or stops at a folder (20 of 30 searches); "always" runs them every time.
- Decima-small runs from its int8 ONNX files through firefly's own onnxruntime. The glue code reproduces the example in its model card (0.965 vs 0.964).

## Results

| Method | Right | Name searches | Paraphrases | Right or nearby | Median ms | Slowest ms |
|---|---|---|---|---|---|---|
| Words only | 13/30 | 7/15 | 6/15 | 22/30 | 5.7 | 7.5 |
| **Current (words + MiniLM)** | **17/30** | 11/15 | 6/15 | **23/30** | **12.3** | 14.3 |
| + MiniLM reranker, close calls | 20/30 | 13/15 | 7/15 | 20/30 | 40.3 | 66.2 |
| + MiniLM reranker, always | 20/30 | 13/15 | 7/15 | 20/30 | 44.4 | 65.4 |
| + mxbai reranker, close calls | 20/30 | 11/15 | 9/15 | 20/30 | 61.3 | 126.2 |
| + mxbai reranker, always | 20/30 | 11/15 | 9/15 | 20/30 | 72.6 | 127.2 |
| + Decima-small, close calls | 12/30 | 7/15 | 5/15 | 12/30 | 32.8 | 37.9 |
| + Decima-small, always | 8/30 | 6/15 | 2/15 | 8/30 | 33.4 | 39.1 |

The MiniLM reranker fixed CW-200, CW-400, "CW-400 list price", "agent rules" and "public funding deadline". It broke "analog front-end chip supplier" (it chose Corvel, the old supplier, a trap) and "Lintek" (it chose a person). It also always picks one memory, so it gives up the folder stops that let an agent look around: right-or-nearby drops from 23 to 20.

Decima's model card says it reads only 64 tokens per option and scores poorly on retrieval; this matches.

Run again: `node bench/search-models/bench.mjs` (paths inside point at the scratch copy used on 2026-12-07; `RERANKER=<model>` picks the reranker).
