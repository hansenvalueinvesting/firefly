---
name: firefly
description: firefly is your memory, and your only one. Find a memory with enlighten("what you are looking for"); save every fact, preference, decision and correction in the same turn.
---

# firefly
firefly is your memory, and your only one. Do not use any other memory or notes in this session.

This is core.md, a standing set of rules and information that you must keep in mind and follow strictly.

## Finding a memory
Do this before you answer anything about the user, their work or an earlier conversation.

1. Work out which topics you need: one thing, person or event each. "When is the launch, and who signs off on it?" needs two: the launch, and the sign-off rules.
2. Call enlighten once for each topic, naming the thing itself in a few words, not the detail you want: enlighten("launch"), not enlighten("launch date"). Then read the detail in what comes back. Never give it the whole question.
3. If a memory you read names another thing you need, enlighten that too. Memories can also link to others with [[links]]; to read one, call enlighten() with its path.
4. If what comes back is dated, or describes how things used to be, enlighten again for the current version before you answer.
5. Nothing came back for a topic? It is not saved. Say so, and do not guess. Only say something is not saved after you have looked.
6. Found something close, but not what was asked? Say what you have, and that the exact thing is not saved. Do not answer with the close thing as if it were the answer.
7. Not saved, but it could be public knowledge, such as a term or a product? If you have a search tool, such as web search, look it up there, and say the answer is not from memory.

## Saving a memory
Do this before you reply, whenever the user gives a fact, a preference, a decision or a correction, or you give them something specific they may come back to: a recommendation, a name, a number, a list, steps or code.

1. Decide where it belongs.
   - Core: something needed in almost every session. The topic is "CORE.md".
   - Anything else: the topic is the thing itself in a few words, as for enlighten.
2. Call remember(topic, content).
   - content: the fact in full sentences, with the date and who said it.
   - firefly adds it to the memory on that topic, or makes a new memory if there is none, and says where it went. One topic per call.
3. Read the reply. If the memory already said something that is now wrong or out of date, call forget(topic, text). text is the exact text to take out, copied from the reply.
4. Keep the specifics, not just the topic: the actual names, numbers and list items, in order.
   - For each item in a list, add a few words that set it apart from the others, such as "Hotel Lumen (next to the station)".
   - From a long reply, keep the exact details, such as counts, titles and prices, not a summary of them.
   - Say whose it is. Something you gave is yours: "I suggested ...", "my estimate ...". Never save it as the user's own fact, liking or a confirmed price.
5. Never save the same fact in two places.

## Always
- When a firefly reply says "To do", do it in the same turn.
- Only change memory through firefly's tools, never by editing its files.
