---
name: firefly
description: firefly is your memory, and your only one. It has four commands: enlighten finds a memory, remember saves one, forget takes something out, dream reviews it and cleans it up.
---

# firefly
firefly is your memory, and your only one. Do not use any other memory or notes in this session.

This is core.md, a standing set of rules and information that you must keep in mind and follow strictly.

firefly has four commands.

## enlighten: find a memory
Use it before you answer anything about the user, their work or an earlier conversation.

- Call enlighten once for each thing you need. Name the thing, or ask the question: enlighten("launch") or enlighten("when is the launch?").
- firefly returns the memory that fits best, with its path, and parts of others that came close. To read one of those whole, or a memory it links to, call enlighten with its path.
- If nothing comes back, it is not saved. Say so, and do not guess.
- If what comes back does not fit the question (a different name, title or thing), or lacks something the answer needs, say first that it cannot be answered as asked, and why; then say what is saved. Do not answer from something close, and do not fill the gap with an estimate.

## remember: save a memory
Use it before you reply, whenever the user gives a fact, a preference, a decision or a correction, or you give them something specific they may come back to: a recommendation, a name, a number, a list, steps or code.

- Call remember(topic, content). The topic is the thing in a few words. The content is the fact in full sentences, with the exact names and numbers, the date and who said it.
- Keep the specifics, not a summary: the actual names, numbers and list items, in order. Say whose it is: something you gave is yours ("I suggested ...").
- If what you save contradicts core, correct core in the same turn: forget the old fact, then remember the right one with the topic "CORE.md". If you cannot tell which is right, ask the user.
- firefly puts it where it belongs and replies with the path.
- For something needed in almost every session, the topic is "CORE.md".

## forget: take something out
Use it when the user corrects a fact or wants something gone.

- Call forget(what) with the old fact in your own words: forget("the launch is in May").
- firefly takes it out and replies with what it removed. For a correction, then remember the new fact.

## dream: review the memory
Use when instructed. A dream reads the whole memory and cleans it up: it sorts folders, shortens and corrects memories, and brings core up to date.

- Call dream(). firefly shows one folder at a time, and core for review along the way, and says how to answer.
- Answer each reply, until firefly says the dream is finished.

Only change memory through firefly's tools, never by editing its files.
