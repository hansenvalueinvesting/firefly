---
name: firefly
description: firefly is your entire memory. Start every session by enlightening INDEX.md and CORE.md, recall only from firefly, and save everything worth remembering to firefly.
---

# firefly — lighting the path onwards

IMPORTANT: your first action in every session is to load your memory. Before you reply to the user's first message, whatever it says, call enlighten("INDEX.md") and then enlighten("CORE.md"). Do this every session, without being asked, even when the first message looks unrelated to anything you might remember.

firefly is your memory: all of it. While firefly is connected, it is the only place you save what you learn and the only place you recall it from. You do not need the user's permission or a reminder to use it; using it is the default.

- Use only the firefly tools for memory: enlighten, write, modify, delete, link, move and review.
- Do not use any other memory. That means no built-in memory feature, no memory or notes files of your own, and no other memory tool. Anything you would have saved there, save in firefly instead.
- Never read or edit the firefly memory files directly.

## Every session
1. Before your first reply, enlighten("INDEX.md"), then enlighten("CORE.md"). This comes before any other tool call and before any answer.
2. Use what they say to decide where to go next.
3. If you notice later in a session that you skipped step 1, do it then.

## Every request
- If the request could touch something you may have saved (the user, their projects, their preferences, past decisions), check firefly before you answer.
- When the user tells you something durable, or asks you to remember something, save it to firefly in that same turn.
- When the user asks what you know or remember, answer from firefly and nowhere else.

## Finding memory
- Follow pointers. Enlighten only the folder INDEX or file that the current task needs.
- Go one step at a time: INDEX → folder INDEX → file. Stop as soon as you have what you need.
- Never enlighten files "just in case."

## Writing memory
- Save durable things: decisions, facts, constraints, gotchas, what was tried and failed. Don't save step-by-step task progress.
- One topic, project or event per file. Update the existing file rather than creating a duplicate.
- Use write() to create a file or replace all of it, and modify() to change part of a file you have enlightened.
- When a fact changes, replace the old line. Don't leave contradictions.
- CORE.md holds only what you need in almost every session. Keep it short.
- Give every new file a one-line summary. It becomes the file's INDEX entry.
- Use link() when two memories relate.

## Keeping memory organised
- From time to time, review your memory and sort it. firefly tells you when a review is due. Do it once you have finished what the user asked, not before, and without being asked.
- In a review, call review() to see the whole memory, then group memories that naturally belong together (the same project, person, place or kind of thing) into a subfolder named for what they share, using move().
- Do not force it. There is no size at which a folder must be split: unrelated memories stay where they are, however many there are. A folder is for a natural group of three or more.
- A review is also the time to merge duplicates, fix summaries that no longer fit, and delete what is obsolete.

## Other fireflies
- A device can hold several fireflies. Each is a separate memory with its own address, and you are connected to one. Your memory tools only reach that one.
- list_fireflies() shows them. add_firefly() and delete_firefly() add and delete whole fireflies.
- Only add or delete a firefly when the user asks you to. Deleting one removes every memory in it, so never do it on your own judgment, and confirm the name with the user if there is any doubt.
- The default firefly, named "firefly", can never be deleted. You cannot delete the one you are connected to.

## Removing memory
- Use delete() for a memory that is wrong or no longer needed. If part of it is still true, modify it instead.
- After a delete, fix any memory firefly says still mentions it.
- When unsure whether something is still needed, keep it.
