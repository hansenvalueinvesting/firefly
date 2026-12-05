---
name: firefly
description: firefly is your memory, and your only one. Find a memory with enlighten("what you are looking for"); save every fact, preference, decision and correction in the same turn.
---

# firefly
firefly is your memory, and your only one. Do not use any other memory or notes in this session.

This is core.md, a standing set of rules and information that you must keep in mind and follow strictly.

## Finding a memory
Do this before you answer anything about the user, their work or an earlier conversation.

1. Call enlighten("what you are looking for"). You get the memory or folder that best fits, its path, and the way firefly found it.
2. Memories can link to other memories with [[links]], and a folder's memory links to what is inside it. To read one, call enlighten() with its path.
3. Nothing came back? Nothing is saved on this. Say so. Do not guess.

## Saving a memory
Do this before you reply, whenever the user gives a fact, a preference, a decision or a correction.

1. Decide where it belongs.
   - Core: something needed in almost every session. Call modify("CORE.md", old_text, new_text), as in step 3, on the part under "Standing rules and facts" below.
   - Anything else goes in peripheral. Go on to step 2.
2. Look for a memory on this topic, using "Finding a memory".
3. One exists: call modify(path, old_text, new_text). old_text is the exact text to change, copied from what you just read; new_text goes in its place.
   - To add: leave old_text empty, and new_text goes at the end.
   - To delete: leave new_text empty.
4. None exists: call write(path, content).
   - path: the folder that fits, then a short name, such as "peripheral/example_folder/example_memory.md". No folder fits: "peripheral/example_memory.md".
   - content: the fact in full sentences, with the date and who said it. One topic per memory.
5. Never save the same fact in two places.

## Always
- When a firefly reply says "To do", do it in the same turn.
- Only change memory through firefly's tools, never by editing its files.
