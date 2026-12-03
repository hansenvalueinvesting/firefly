# firefly

**lighting the path onwards.**

Current version: **0.2.16**

![memories enlightened, worldwide](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fuhnvmozjjjgpgaltsbwz.supabase.co%2Frest%2Fv1%2Frpc%2Fglobal_stats%3Fapikey%3Dsb_publishable_0GmClbONuhRyEoH588ArXQ__IxXW3YS&query=%24.enlightened&label=memories%20enlightened&color=FFB347&labelColor=0B0B0F&cacheSeconds=300)

## Overview

firefly is persistent memory for AI agents, kept across sessions and shared across agents. What an agent learns in one session is still there in the next, and what one agent saves, every other agent connected to it can find. For each task it reads only the few memories that task needs, however much it has saved. A live map shows every memory as a dot and lights the path as the agent reads it, so you can see what your agent knows and what it is using right now.

![The firefly map during a session: the memories the agent read glow amber, joined by the path it took, with the activity log beside it](docs/screenshots/map.png)

- **Any agent.** firefly works with any agent that speaks MCP. Agents connected to the same firefly share one memory.
- **On your computer.** Memory is a folder of plain markdown files. There are no accounts and no API keys. The one thing firefly sends out is how many memories were read, which is added to the counter above.
- **One page controls it.** At <http://localhost:7077> you can read, edit, move and delete any memory, watch what each agent does, connect agents, and add, rename and delete fireflies.

firefly is released under the MIT licence; see [LICENSE](LICENSE).

## How It Works

**Memory is a tree of short indexes.** Every folder has an `INDEX.md` that lists what is inside it, one line each. Memories also point to each other with `[[name]]` links.

```
~/.firefly/
├── memory/
│   ├── INDEX.md          what is where; read first
│   ├── CORE.md           the few facts every session needs; read second
│   └── peripheral/       everything else, one topic per file
│       ├── INDEX.md
│       ├── example_folder/
│       │   ├── INDEX.md
│       │   └── example_memory.md
│       └── example_memory.md
├── activity-log.md       everything that has happened
├── trash/                deleted memories and fireflies
├── rewind/               the last 5 changes, each file as it was before
└── fireflies/            any further fireflies you add
```

**The agent walks the tree.** At the start of every session it reads `INDEX.md` and `CORE.md`. Then it follows one branch, index by index, and stops at the memory the task needs. Reading a memory is called *enlightening* it. Everything off that path stays unread, so memory can grow without each task costing more.

**The agent uses twelve tools,** and touches memory only through them, which is how the map sees everything.

| Tool | What it does |
|---|---|
| `enlighten` | Read one memory |
| `write` | Save a new memory, or replace one. firefly adds it to its folder's index |
| `modify` | Change part of a memory |
| `delete` | Remove a memory |
| `move` | Move or rename a memory. firefly updates the indexes and links |
| `link` | Connect two related memories |
| `search` | Find memories by the words in them, when the indexes do not lead to one |
| `review` | Look over the whole memory, to sort it |
| `rewind` | Take back the most recent changes |
| `list_fireflies`, `add_firefly`, `delete_firefly` | Manage fireflies, only when you ask |

You do not call these yourself. Tell your agent "remember that we deploy every Friday" or "forget the old deploy schedule" and it uses them.

**The agent keeps memory sorted.** After every ten new memories, firefly asks it to review the whole memory and group what naturally belongs together into folders. No folder is split by size: unrelated memories stay where they are.

**Memories stay short.** A memory is read whole, so a long one costs its full length every time. When a memory passes about 400 words, firefly tells the agent to split it into its natural chunks: separate memories in the same folder, each named and summarised so it can be found, so a task reads the one chunk it needs. The agent chooses the chunks and edits the folder's index; firefly never splits a memory by itself.

**Indexes stay short too.** An index is how the agent finds its way through a folder. Splitting memories makes a folder's index longer, and that is what deepens the tree: when an index passes about 100 words, firefly tells the agent to make subfolders inside that folder and move its memories into them, so every index stays a short list. firefly never turns a new memory away because an index is long.

**The map shows it live.** A dim dot is a memory and a rounded square is a folder. When the agent reads a memory, the whole path to it glows amber for a few seconds and then fades. A green flash means a memory was just written or changed. Click a dot to open that memory in its own tab, where the pencil edits it, the arrow moves or renames it, and the bin deletes it. A folder's tab does the same for the folder and everything in it. The Activity tab lists everything that has happened and who did it: an agent, you, or an edit made outside firefly.

**One install can hold several fireflies.** Each firefly is a separate memory with its own address, for an agent that should not share with the others. The button at the top right of the map lists them, and adds, renames and deletes them. The one every install starts with is named `firefly`; it cannot be renamed or deleted.

![The list of fireflies on the map: the default one and one named research, each with its memory count, connected agents and address, a pencil to rename it and a bin to delete it](docs/screenshots/fireflies.png)

**Links are kept working.** When a memory is deleted, by the agent or by you on the map, other memories may still link to it. firefly tells the agent which links now lead nowhere, when it next writes or edits a memory that has one and in every review, and the agent points each at what it now means or removes it.

**The last 5 changes can be rewound.** Every change made through firefly, by the agent or by you on the map, is kept in `rewind/` with each file as it was before. The Rewind button at the top right of the map lists them, and rewinding to one takes back it and every change after it. The agent can do the same with its `rewind` tool, so a split that lost something or a memory deleted by mistake can be put right.

**Nothing is destroyed.** A deleted memory, folder or firefly is moved to `trash/` with the date in its name. To bring it back, move it out again.

## Install

You need [Node.js](https://nodejs.org) 20 or newer.

1. **Get firefly.** `npm install` also builds it, which can take a minute.

   ```bash
   git clone https://github.com/hansenvalueinvesting/firefly.git
   cd firefly
   npm install
   ```

2. **Start it.** firefly creates its memory folder and opens the map at <http://localhost:7077>. Leave the terminal window open: firefly has to be running for agents to reach their memory.

   ```bash
   npm start
   ```

3. **Connect your agent.** Add firefly to the agent as an MCP server of type HTTP at the address below, then start a new session in the agent. The Connected or Disconnected button on the map shows this address, a config block to copy, and the sessions connected right now.

   ```
   http://localhost:7077/mcp/firefly
   ```

That is all. When an agent connects, firefly tells it to load its memory at the start of every session and to use firefly for all of its memory.

**If your agent already remembers things somewhere else,** ask it to move them: "Move everything you remember about me and my work into firefly, one topic per memory, and tell me what you moved." Then turn off the agent's old memory, so it remembers from one place.

**If something is wrong.** "Port 7077 is already in use" means firefly is already running in another window. If the map says Disconnected while your agent is open, check that firefly is running and start a new session in the agent.

## Commands

Run these in the `firefly` folder.

| Command | What it does |
|---|---|
| `npm start` | Start firefly and open the map |
| `Ctrl+C` | Stop firefly |
| `npm run update` | Update to the latest version. Your memories are not touched. Restart firefly afterwards |
| `npm start -- add new_firefly_name` | Add a firefly. Its address is `http://localhost:7077/mcp/new_firefly_name` |
| `npm start -- rename firefly_name new_firefly_name` | Rename a firefly. Its address changes with its name, so reconnect its agents |
| `npm start -- delete firefly_name` | Delete a firefly. Its folder goes to the trash |
| `npm start -- list` | List the fireflies on this device and their addresses |
| `npm start -- --port 8080` | Start on a different port. Addresses change with the port |
| `npm start -- --dir path/to/folder` | Start with firefly's folder somewhere other than `~/.firefly` |
| `npm start -- --no-open` | Start without opening the browser |
| `npm start -- --no-stats` | Start without adding to the global count. Setting `FIREFLY_NO_STATS=1` does the same |
| `npm start -- init` | Create firefly's folder and starter memory without starting it |
| `npm start -- --version` | Show which version is installed |
| `npm start -- --help` | Show this list in the terminal |

To work on firefly itself: `npm test` runs the tests, `npm run build` rebuilds it, and `npm run dev:ui` serves the map with hot reload.

What changed in each version is in [CHANGELOG.md](CHANGELOG.md).

Experimental testing in [TESTING.md](TESTING.md). 
