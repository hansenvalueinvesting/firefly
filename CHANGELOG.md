# Change Log

Every version of firefly, newest first. To move to the latest, run `npm run update` in the `firefly` folder and restart firefly.

**0.3.0** — 3 December 2026.

This version changes how agents use firefly. See "Updating from before 0.3.0" in the documentation.

- A firefly is now described as what it is: an independent memory carrier. One firefly can serve many agents at once, or carry one agent's memory from session to session.
- On connecting, an agent is sent core and nothing else. After that firefly only answers. Agents no longer load anything before each reply, and firefly no longer adds reminders to its replies.
- Core has two parts. The first is firefly's own block: what firefly is, how to find a memory and how to save one. It is the same in every firefly and is not stored in the memory folder. The second is the firefly's own standing rules and facts, kept in `CORE.md`.
- There is no `INDEX.md` at the top of a memory. An agent starts from the list in `peripheral`. When firefly starts, it moves an older memory's top-level `INDEX.md` to the trash. Everything else is kept.
- A folder's list shows each line as the full path to read next. A folder's path ends in `/` and a memory's in `.md`, so an agent copies a path and never builds one.
- `write` only makes new memories. A path that already holds one is refused, and firefly points to `modify`. A path outside `peripheral` is placed inside it.
- `modify` changes a memory in any way: it takes the memory's full new text. It works on core too. Its reply gives the size before and after.
- Agents have eight tools: `enlighten`, `write`, `modify`, `delete`, `move`, `search`, `review` and `rewind`. `link`, `list_fireflies`, `add_firefly` and `delete_firefly` are gone. Fireflies are added, renamed and deleted on the map or with a command.
- On the map, core is where the memory begins, with `peripheral` below it.
- The README now points to the documentation, which holds everything.

**0.2.16** — 2 December 2026.

- Agents walk the indexes to a memory instead of searching for it. In tests with a small local model on memories three and four folders deep, searches fell from 2.8 a question to 0.1, tool calls from 9.5 to 6.8, and failed calls from 1.7 to none.
- `enlighten` reads a memory whose path is not quite right. An agent that leaves off `.md`, or the folders above a name, still gets its memory when only one goes by that name, and firefly says where it really is. A name that fits several is not guessed at: firefly lists them.
- A new memory's first `INDEX.md` says how to find a memory, in four steps. Memories made before this version keep the index they have.
- When a search finds nothing, firefly points the agent to the indexes. Before, it said to try other words, and agents searched again and again.

**0.2.15** — 2 December 2026.

- The rules firefly gives an agent on connecting are rewritten: shorter, and plain enough for a small model to follow. They open with the two that matter most: load `INDEX.md` and `CORE.md` before every reply, and use firefly for everything to do with remembering or recalling.
- Agents load memory before every reply, not only the first of a session. The rules, the `enlighten` tool and firefly's reminders all say so.
- What to save is spelled out. firefly no longer asks agents to save anything "lasting". It names what to save: what the user asks to be remembered, facts about them and their work, how they want the agent to work, decisions and corrections.
- The rules name four tools, each with when to use it: `enlighten`, `search`, `write` and `modify`. The other tools say when to use them in their own descriptions.

**0.2.14** — 2 December 2026.

- firefly reminds agents that it is their only memory, further into a session. Every tool's description now opens with the rule, and every read and search reply closes with it, so an agent sees it each time it uses firefly and not only when it connects.

**0.2.13** — 1 December 2026.

- Memories and folders can be moved from the map. A memory's tab has a new arrow button, between the pencil and the bin, that moves or renames it. On a folder's tab it moves or renames the folder with everything in it. Indexes and links follow the move.
- A whole folder can be deleted from the map. On a folder's tab the bin now deletes the folder with everything in it, after asking. The folder goes to the trash as it is, and the delete can be rewound.
- Agents work as before: their `delete` still takes a folder only once it is empty, and their `move` moves one memory at a time.

**0.2.12** — 1 December 2026.

- Agents can search. A twelfth tool, `search`, finds memories by the words in them, for when the indexes do not lead to the one a task needs. It returns the memories that match, best first, each with its matching line, and the agent reads the one it needs. Each search shows in the activity log.

**0.2.11** — 30 November 2026.

- The map counts what it holds. The bottom right corner shows how many indexes, memories and paths the firefly you are looking at has. A path is any line between two nodes, solid or dotted.

**0.2.10** — 30 November 2026.

- The activity log says when a split is triggered. When a write or an edit leaves a memory over 400 words and firefly asks the agent to split it, a `split` line follows, on the map, in the terminal and in `activity-log.md`.
- Starting firefly while it is already running now says the port is in use and stops. Before, the second one could hang without a word and record the agent's changes as edits made outside firefly.

**0.2.9** — 30 November 2026.

- firefly asks for tidying only when memory changes. When an agent writes, edits or moves a memory and that leaves a memory or an index too long, or a link leading nowhere, firefly asks the agent to put it right in that turn.
- Reading never asks for anything. Loading memory at the start of a session, or reading a long memory, no longer brings a list of things to tidy, so a question is just answered.
- When a review is due, firefly says so each time a new memory is saved, until the agent has reviewed.

**0.2.8** — 30 November 2026.

- Smaller models keep memory in order. Everything firefly says to an agent is now short and numbered, and firefly tells the agent that you set it up to keep your memory in order, so the agent does the tidying without asking you first.
- "Remember" goes to firefly. firefly tells the agent, on connecting and on the `write` tool itself, to save there and nowhere else, so an agent that has a memory of its own is told plainly which one to use.
- What is waiting is said at the start of a session. When the agent loads `CORE.md`, firefly lists the long memories, long indexes and broken links anywhere in memory, so an agent that skips one leaves it for the next.

**0.2.7** — 30 November 2026.

- The last 5 changes can be rewound. Every change made through firefly, by an agent or by you on the map, is kept in a new `rewind/` folder with each file as it was before. A Rewind button on the map lists them, and rewinding to one takes back it and every change after it.
- Agents can do the same with a new `rewind` tool, so a split that lost something or a memory deleted by mistake can be put right.
- A rewind cannot itself be rewound. A file it takes away goes to the trash. Changes made to the files outside firefly are not kept.

**0.2.6** — 30 November 2026.

- Broken links get fixed. When a memory links to one that no longer exists, for example after you delete a memory on the map, firefly tells the agent on reading or editing it, and reviews list every broken link, so the agent can point each at what it now means or remove it.

**0.2.5** — 30 November 2026.

- Long memories: when a memory passes about 400 words, firefly tells the agent to split it into its natural chunks, separate memories in the same folder, and to edit the folder's index so each chunk can be found. firefly never splits a memory by itself, and a split never makes a folder.
- Long indexes: when a folder's index passes about 100 words, firefly tells the agent to make subfolders inside that folder and move its memories into them. This is what deepens the tree. New memories are never refused.
- Reviews list the memories and indexes that have grown too long.
- After a write or an edit, firefly no longer sends the whole memory back to the agent. It confirms the change and gives the new length.
- Fixed: a move that was refused could later be logged as an edit made outside firefly.

**0.2.4** — 29 November 2026.

- A new memory folder no longer picks up hidden system files, such as the `.DS_Store` a Mac leaves in folders.

**0.2.3** — 29 November 2026.

- Fireflies can be renamed: from the map, with a pencil beside each one, or from the terminal with `npm start -- rename <name> <new name>`. A firefly's address changes with its name, so its agents need connecting again. The default firefly keeps its name.

**0.2.2** — 29 November 2026.

- Fireflies can be deleted: from the map, with a bin beside each one that asks once, or from the terminal with `npm start -- delete <name>`. The folder is moved to the trash, not destroyed. The default firefly, `firefly`, can never be deleted.
- Agents can add and delete fireflies when you ask them to, with three new tools: `list_fireflies`, `add_firefly` and `delete_firefly`. An agent cannot delete the firefly it is connected to.
- The terminal shows when a firefly is added or deleted, and by whom.
- After an update, restart firefly. If you do not, the map says so when you ask for something the running firefly is too old to do, instead of showing an error.

**0.2.1** — 29 November 2026.

- More than one firefly. Every install starts with one, named `firefly`, at `/mcp/firefly`, and you can add more, each a separate memory with its own address, `/mcp/<name>`. Add them from the terminal with `npm start -- add <name>` or from a new button on the map, which also lists them and switches between them. Agents already connected at `/mcp` keep working.
- On the map, reading a memory now lights the whole path to it, from INDEX down through each folder, and the path fades together. Before, a folder could be lit with nothing lit leading to it, and the start of a path went dark before the end.

**0.2.0** — 29 November 2026.

- The agent keeps its memory sorted. A new `review` tool shows the whole memory at a glance, and firefly suggests a review after ten new memories. The agent groups memories that naturally belong together and leaves unrelated ones alone; there is no fixed limit on how much a folder holds.
- A new `move` tool moves or renames a memory, updating both folders' indexes and any links to it.

**0.1.2** — 29 November 2026.

- firefly is firmer with agents about loading their memory at the start of every session: the instructions sent on connect put it first, and a session that skips it is reminded in the reply to its next memory tool call.
- On the map, a memory's light now goes off a few seconds after it is read, instead of staying on for the whole session. The activity log still keeps the full history.

**0.1.1** — 29 November 2026.

- The global count now includes memories enlightened before counting began. Each install adds them once, from its activity log, the first time this version starts.

**0.1.0** — 29 November 2026. The first prototype.

- A memory kept as a folder of markdown files: `INDEX.md`, `CORE.md` and a `peripheral` folder for everything else.
- Five tools for agents: `enlighten`, `write`, `modify`, `delete` and `link`. firefly tells every agent that connects to use it as its entire memory.
- A live map with per-session lit memories and trails, and a green flash for writes, changes and links.
- Memories open in their own tabs on the map, where you can edit and delete them. Deleted memories go to a trash folder. `INDEX.md`, `CORE.md` and the `peripheral` folder cannot be deleted.
- An activity log across all sessions that names who acted, shown on the map and in the terminal and saved as `activity-log.md`.
- A Connected or Disconnected button with the connection steps and the sessions connected right now.
- `npm run update` to move to the latest version without touching your memories.
- A global count of memories enlightened: one anonymous number, which `--no-stats` turns off.
