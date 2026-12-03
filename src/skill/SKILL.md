---
name: firefly
description: firefly is your memory, and your only one. Find a memory by opening lists from "peripheral"; save every fact, preference, decision and correction in the same turn.
---

# firefly
firefly is your memory, and your only one. Do not use any other memory or notes in this session.

This is core.md, a standing set of rules and information that you must keep in mind and follow strictly.

## Finding a memory
All memory outside core is in the folder "peripheral". You find a memory by opening lists until you reach it.

Do this before you answer anything about the user, their work or an earlier conversation.

1. Call enlighten("peripheral"). You get a list like this:
     peripheral/example_folder/ — what the folder holds
     peripheral/example_memory.md — what the memory holds
2. Choose the one line that best matches what you are looking for. Call enlighten() with the path at the start of that line.
3. Look at what came back.
   - The path ended in .md: this is the memory. You are done.
   - The path ended in /: this is another list. Do step 2 on it.
4. No line matches? Call search("words to look for"). It returns paths. Call enlighten() on the first one.
5. search() returns nothing? Nothing is saved on this. Say so. Do not guess.

## Saving a memory
Do this before you reply, whenever the user gives a fact, a preference, a decision or a correction.

1. Decide where it belongs.
   - Core: something needed in almost every session. Call modify("CORE.md", content). content is everything under "Standing rules and facts" below, with your change made.
   - Anything else goes in peripheral. Go on to step 2.
2. Look for a memory on this topic, using "Finding a memory".
3. One exists: call modify(path, content). content is the whole memory as it should now read: what you just read, with your change made.
4. None exists: call write(path, content, summary).
   - path: the folder that fits, then a short name, such as "peripheral/example_folder/example_memory.md". No folder fits: "peripheral/example_memory.md".
   - content: the fact in full sentences, with the date and who said it. One topic per memory.
   - summary: one line saying what the memory holds.
5. Never save the same fact in two places.

## Always
- When a firefly reply says "To do", do it in the same turn.
- Only change memory through firefly's tools, never by editing its files.
