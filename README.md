# firefly

**lighting the path onwards.**

Current version: **0.2.4**

![memories enlightened, worldwide](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fuhnvmozjjjgpgaltsbwz.supabase.co%2Frest%2Fv1%2Frpc%2Fglobal_stats%3Fapikey%3Dsb_publishable_0GmClbONuhRyEoH588ArXQ__IxXW3YS&query=%24.enlightened&label=memories%20enlightened&color=FFB347&labelColor=0B0B0F&cacheSeconds=300)

## Overview

firefly is a memory infrastructure built for AI agents. Instead of loading everything it knows, the agent finds its way through its memory: it reads a short index, follows the one branch that fits the task, and stops at the memory it needs. Memory can grow as large and detailed as you like, and each task still reads only a few short files. A live map shows every memory as a dot and lights the path as the agent walks it, so you can see what your agent knows and what it is using right now.

![The firefly map during a session: the memories the agent loaded glow amber, joined by the path it took, with the activity log beside it](docs/screenshots/map.png)

- **Navigates memory instead of loading it.** Detail costs nothing to keep: it stays off the path until a task needs it.
- **Works with any agent that speaks MCP, and they all share one memory.** Connecting takes one pasted line. Claude Code, Codex and any other agent on your computer can be connected at once, so what one saves, the others can find.
- **Your memory stays on your computer.** There are no accounts and no API keys. Your memory is a folder of plain text files, and firefly listens only on your own computer and refuses requests from other websites. firefly only keeps a count of how many memories were enlightened to a global counter, as a measure of how much it is used, nothing else leaves your device. 
- **Nothing is hidden.** Every read and every change shows on the map and in the activity log.
- **You stay in control, from one page.** Everything is controlled from the map at <http://localhost:7077>: read, edit and delete any memory, see what every agent is doing, connect agents, and add, open and delete fireflies. The terminal can do the same for fireflies, but you never need it beyond starting firefly.

firefly is released under the MIT licence; see [LICENSE](LICENSE).

## Install

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone https://github.com/hansenvalueinvesting/firefly.git
cd firefly
npm install
```

`npm install` also builds firefly, so this can take a minute. Then start it from the `firefly` folder:

```bash
npm start
```

firefly starts, creates its memory folder the first time, and opens the map in your browser at <http://localhost:7077>. That page is where you control firefly from then on. Leave this terminal window open: firefly has to be running for your agent to reach its memory. The terminal also shows the activity log as it happens. Press Ctrl+C to stop.

Options go after a `--`:

| Command | What it does |
|---|---|
| `npm start` | Start firefly and open the map |
| `npm start -- --port 8080` | Use a different port. Reconnect your agent afterwards: the address changes with the port |
| `npm start -- --dir <path>` | Keep firefly's folder somewhere else, for example one memory per project |
| `npm start -- --no-open` | Start without opening the browser |
| `npm start -- --no-stats` | Do not add to the global count of memories enlightened. Setting `FIREFLY_NO_STATS=1` does the same |
| `npm start -- add <name>` | Add another firefly: a separate memory with its own address. See [Connecting Agents](#connecting-agents) |
| `npm start -- rename <name> <new name>` | Rename a firefly. Its address changes with its name |
| `npm start -- delete <name>` | Delete a firefly and everything in it. Its folder goes to the trash |
| `npm start -- list` | List the fireflies on this device and their addresses |
| `npm start -- --help` | Show all options |

If you see "Port 7077 is already in use", firefly is probably already running in another window. If something else is using the port, start firefly on another one with `--port`.

**Updating.** To move to the latest version, run this in the `firefly` folder, then restart firefly (Ctrl+C, then `npm start`):

```bash
npm run update
```

It downloads the newest version, rebuilds it, and tells you which version you are now on. The current version is shown at the top of this page. Your memories are kept in a separate folder (`~/.firefly`) and an update never touches them. When a new version stores something in that folder differently, firefly converts what is there the first time it starts. The version you are running is shown in the terminal when firefly starts and in the bottom-left corner of the map.

To work on firefly itself: `npm test` runs the tests, `npm run build` rebuilds the server and the map, and `npm run dev:ui` serves the map with hot reload against a running firefly.

## Connecting Agents

The steps are the same for every agent: add firefly to the agent as an MCP server of type HTTP, at this address:

```
http://localhost:7077/mcp/firefly
```

Then start a new session in your agent. The button at the top right of the map opens a panel with this address and a ready-made config block to copy.

Where that setting lives differs from agent to agent; look for "MCP servers" in your agent's settings or documentation.

An agent connected before 0.2.1 at `http://localhost:7077/mcp` keeps working: that address still leads to the same firefly.

That is all the setup there is. When an agent connects, firefly tells it how to use its memory: load it at the start of every session without being asked, and use firefly for all of its memory and nothing else. If a session skips that opening step, firefly reminds the agent in the reply to whichever memory tool it uses next.

**Moving an existing memory onto firefly.** If your agent already remembers things somewhere else, such as a built-in memory feature, a notes file or project instructions it keeps for itself, move them across so that firefly holds everything. There is no import step: once the agent is connected, ask it to do the move. For example:

```
Move everything you remember about me and my work into firefly. Go through your existing memory, save each topic as its own memory in firefly, put the few things you need in every session in CORE.md, and tell me what you moved.
```

The agent reads what it has and saves it through firefly, so you can watch each memory appear on the map and open any of them to check or correct it. When you are happy that everything has arrived, turn off or clear the agent's old memory, so there is one place it remembers from and nothing left to contradict it.

![The connection panel: the address and config block to copy, and the two sessions connected right now](docs/screenshots/connection.png)

**Adding more fireflies.** Every install starts with one firefly, named `firefly`, and every agent you connect to it shares its memory. When an agent should have a memory of its own, for example two agents on one computer that should not read or change each other's memories, add another firefly. Each one is a separate memory with its own address, and all of them are served by the one `npm start`.

From the terminal, in the `firefly` folder:

```bash
npm start -- add new_firefly_name
```

This works whether firefly is running or not: if it is, the new firefly is ready at once; if not, it is ready the next time firefly starts. Or from the map: the button at the top right that shows a name (`firefly` to begin with) lists the fireflies on this device. Type a name there and press **Start** to add one, and click any of them to go into it.

A firefly's address ends in its name:

```
http://localhost:7077/mcp/firefly    the one every install starts with
http://localhost:7077/mcp/research   a firefly named "research"
```

Connect each agent to the address of the firefly it should use; each firefly's Connection panel shows its own. Each keeps its own memories, activity log, trash and review count. What separates them is the address alone: an agent uses whichever firefly it was connected to, so check the address when you connect one. `npm start -- list` prints them all.

![The list of fireflies on the map: the default one and one named research, each with its memory count, connected agents and address, with a pencil to rename it and a bin to delete it, and a field to start a new one](docs/screenshots/fireflies.png)

To rename a firefly, use the pencil beside it in that list on the map, or the terminal:

```bash
npm start -- rename firefly_name new_firefly_name
```

Its memories and activity log stay as they are, but its address changes with its name, so the agents connected to it are disconnected and need connecting again at the new address. The default firefly keeps its name.

To delete a firefly, use the bin beside it in that list on the map, which asks once, or the terminal:

```bash
npm start -- delete firefly_name
```

Deleting a firefly removes every memory in it and disconnects the agents using it. Its folder is moved to `trash/fireflies/` rather than destroyed. The firefly every install starts with, `firefly`, can never be deleted: its bin is greyed out, and the terminal and the agent tools refuse.

You can also ask an agent: "add a firefly called research", or "delete the research firefly". An agent adds or deletes a firefly only when you ask, and it cannot delete the one it is connected to.

The button shows the state of the connection. It reads **Disconnected**, with a grey dot, until an agent connects; then it reads **Connected**, with a pulsing green dot, and its panel lists the sessions connected right now. Several sessions can be connected to one firefly at once, and they all share its memory.

If the button says "Disconnected" while your agent is open, either no session has used firefly since it started, or firefly was stopped. Check that firefly is running, then start a new session in your agent: agents pick up new connections when a session starts. If the agent's memory tools fail, firefly is not running; start it again, nothing is lost, and the agent reconnects by itself.

## How It Works

**The memory is a folder of markdown files.** firefly keeps one folder, `~/.firefly` by default (on Windows, `.firefly` in your user folder):

```
.firefly/
├── memory/
│   ├── INDEX.md          the map of what is where; loaded first
│   ├── CORE.md           the few facts needed in almost every session; loaded second
│   └── peripheral/       everything else, one topic per file
│       ├── INDEX.md
│       └── ...
├── activity-log.md       everything that has happened, as a readable table
├── stats.json            how many enlightens are waiting to be added to the global count
├── review.json           when the memory was last reviewed
├── trash/                deleted memories, kept in case one was deleted by mistake
└── fireflies/            any further fireflies you start, one folder each
    └── research/         the same again: memory/, activity-log.md, review.json, trash/
```

Each folder has an `INDEX.md` listing what is inside it, and memories point to each other with `[[name]]` links. Because every memory is a plain file, you can read it, back it up or put it in version control.

**The agent navigates its memory instead of loading it.** Most agent memory is loaded: everything the agent knows goes into its context at the start, or a search pulls in whatever looks similar. That breaks down as memory grows: every fact you keep costs context in every session, and the agent reads hundreds of memories to use three. firefly works the other way. Memory is a tree of short indexes, and the agent pathfinds through it. At the start of a session it loads `INDEX.md` and `CORE.md`, then follows pointers one step at a time (index, then folder index, then file) and stops as soon as it has what the task needs. Loading a memory is called *enlightening* it.

For example, asked to fix a login bug in a project called Atlas, the agent walks:

| Read | What it gives the agent |
|---|---|
| `INDEX.md` | Read at the start of every session. `peripheral — everything else, one topic per file` |
| `CORE.md` | The few facts every session needs. `Atlas is the main project this year.` |
| `peripheral/INDEX.md` | One line per topic. `projects — one folder per project` |
| `peripheral/projects/INDEX.md` | One line per memory. `atlas-auth — how login and token refresh work` |
| `peripheral/projects/atlas-auth.md` | The memory the task needs. The agent stops here |

Everything else in memory, such as the team, clients, pricing and past decisions, stays unread. Three things keep the paths short as memory grows:

- **Every index stays short.** Each memory has a one-line summary, and that line is its entry in its folder's index, so the agent picks its next step from one line each.
- **The agent groups memories into folders.** Reviews, described below, keep a short list to read and a branch to follow.
- **Links let it step sideways.** Memories point to related memories with `[[name]]` links, so the agent can follow one directly instead of starting again from the top.

**The agent has ten tools.** Seven are for its memory. It touches memory only through them, which is how the map sees everything:

| Tool | What it does |
|---|---|
| `enlighten` | Load one memory |
| `write` | Create a memory, or replace all of one. firefly adds a new memory to its folder's index |
| `modify` | Change part of a memory |
| `delete` | Remove a memory. firefly takes it out of its folder's index and tells the agent what else still mentions it |
| `move` | Move a memory to another folder, or rename it. firefly updates both indexes and any links to it |
| `review` | Look over the whole memory in one go, to sort it |
| `link` | Connect two related memories |

The other three are for fireflies as a whole, and the agent uses them only when you ask:

| Tool | What it does |
|---|---|
| `list_fireflies` | List the fireflies on this device and their addresses |
| `add_firefly` | Add a new, empty firefly |
| `delete_firefly` | Delete a firefly other than its own and the default one. The folder goes to the trash |

You can also just ask your agent: "remember that we deploy every Friday", or "forget the old deploy schedule."

**The agent keeps its memory sorted.** From time to time it reviews the whole memory and groups memories that naturally belong together, such as everything about one project or one person, into a folder named for what they share. There is no size at which a folder must be split: unrelated memories stay where they are, however many there are. firefly suggests a review after ten new memories have been saved, and the agent does it once it has finished what you asked. You can also ask for one: "review your memory and tidy it."

**The map shows it live.**

| On the map | Meaning |
|---|---|
| Dim dot | A memory nobody is reading right now |
| Amber glow | A memory the agent is reading, and every folder on the way to it from INDEX. The whole path stays bright for a few seconds, then fades back to dim together |
| Pulsing rings | The memory it read most recently, while it is still lit |
| Glowing line | The path to the memory being read. It fades with the memories along it |
| Green flash | A memory that was just written, changed or linked |
| Rounded square | A folder |
| Circle | A single memory |
| Dashed grey line | A link from one memory to another |

Zoom with the scroll wheel, drag the background to pan, and drag a dot to move it. Each agent session has its own lit dots and path, and the map follows whichever session acted most recently.

![An agent has just saved a new memory and linked it: the new memory, its folder and the linked memory flash green](docs/screenshots/write-flash.png)

**Clicking a dot opens that memory in its own tab.** No memory is open when firefly starts, and you can have several open at once. Links between memories are clickable. In the tab's header, the **pencil** lets you edit the memory, the **bin** deletes it after asking once, and the **✕** closes the tab. `INDEX.md`, `CORE.md` and the `peripheral` folder can be edited but not deleted, so their bin is greyed out.

![Two memories open in their own tabs, each with pencil, bin and close in its header](docs/screenshots/memory-tabs.png)

![Editing a memory from its tab, with Save and Cancel](docs/screenshots/edit-memory.png)

**The Activity tab lists everything that has happened,** across all sessions, newest first, and each entry names who acted: an agent session, you, or an edit made outside firefly. Click an entry to find it on the map and open it. The menu at the top shows one session alone and keeps the map on that session. The same log appears live in the terminal and is saved to `activity-log.md`, which firefly reads when it starts, so leave that table's shape as it is.

**Deleting is undoable by hand.** When a memory is deleted, by an agent or by you, its file is moved to `trash/` with the date in its name rather than destroyed. To bring one back, move the file back into `memory/` under its old name. A deleted firefly is kept the same way, as a whole folder in `trash/fireflies/`; to bring it back, stop firefly and move the folder into `fireflies/` under its old name. firefly never empties the trash; clear it yourself when you like.

**The global count is a single number.** Every few minutes, and when it stops, firefly sends the number of memories enlightened since its last report, and that number is added to one shared total. The first time it runs, it also adds the memories enlightened earlier, from the activity log, so nothing from before is left out. If you are offline the number waits in `stats.json` until firefly can send it. Start firefly with `--no-stats` and it sends nothing at all.

**Edits made outside firefly still work.** If you change a memory file directly, firefly notices and records it in the activity log as an outside edit.

## Change Log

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
