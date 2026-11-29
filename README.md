# Firefly

**Lighting the path onwards.**

Firefly is a memory for your AI agent. The agent keeps what it learns in Firefly, and at the start of each conversation it loads only the memories that the task in front of it needs. A live map shows every memory as a dot and lights each one up as the agent loads it, so you can see what your agent knows and what it is using right now.

![The Firefly map during a session: the memories the agent loaded glow amber, joined by the path it took](docs/screenshots/map-trail.jpg)

- **Works with any agent that speaks MCP**, including Claude Code. Connecting takes one click or one pasted line.
- **Everything stays on your computer.** There are no accounts, no cloud and no API keys. Your memory is a folder of plain text files.
- **Nothing is hidden.** Every read and every write shows on the map and in the activity log.

## Install

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone https://github.com/OWNER/firefly.git
cd firefly
npm install
```

`npm install` also builds Firefly, so this can take a minute.

## Start Firefly

From the `firefly` folder:

```bash
npm start
```

Firefly starts, creates its memory folder the first time, and opens the map in your browser at <http://localhost:7077>. Leave this terminal window open: Firefly has to be running for your agent to reach its memory. Press Ctrl+C to stop it.

## Connect your agent

Click **Connect** at the top right of the map.

**Claude Code:** click **Connect Claude Code**. Firefly registers itself with Claude Code for all your projects. Then start a new Claude Code session.

If you would rather do it by hand, run:

```bash
claude mcp add --scope user --transport http firefly http://localhost:7077/mcp
```

**Any other agent:** add an HTTP MCP server with the address `http://localhost:7077/mcp`. The Connect panel has a ready-made config block to copy.

That is all the setup there is. When an agent connects, Firefly tells it how to use its memory, so you do not need to write any instructions yourself.

## Using it

Talk to your agent as usual. At the start of a session it loads its index and its core memory, then follows pointers to whatever the task needs. When it learns something worth keeping, it saves it. You can also just ask: "remember that we deploy every Friday."

### What the map shows

| On the map | Meaning |
|---|---|
| Dim dot | A memory the agent has not loaded in this session |
| Amber glow | A memory the agent has loaded in this session |
| Pulsing rings | The memory it loaded most recently |
| Glowing line | The path the agent took from one memory to the next |
| Green flash | A memory that was just written or linked |
| Rounded square | A folder |
| Circle | A single memory |
| Dashed grey line | A link from one memory to another |

Zoom with the scroll wheel, drag the background to pan, and drag a dot to move it. Click a dot to read that memory.

### The floating tabs

- **Activity** lists everything that has happened, newest first. Click an entry to find it on the map and read it. The menu at the top switches between sessions; "Latest (follow)" stays with whichever agent was active most recently.
- **Reader** shows the memory you selected. Links between memories are clickable.

Drag a tab by its header, resize it from the bottom-right corner, and collapse it with the arrow. Firefly remembers where you put them.

## Where your memory lives

Firefly keeps one folder, `~/.firefly` by default (on Windows, `.firefly` in your user folder):

```
.firefly/
├── memory/
│   ├── INDEX.md          the map of what is where; loaded first
│   ├── CORE.md           the few facts needed in almost every session; loaded second
│   └── peripheral/       everything else, one topic per file
│       ├── INDEX.md
│       └── ...
└── state/
    └── events.jsonl      the activity log
```

Every memory is a markdown file, so you can read it, back it up or put it in version control. Each folder has an `INDEX.md` listing what is inside it, and memories point to each other with `[[name]]` links.

Agents change memory only through Firefly, which is how the map sees everything. If you edit a file by hand, that works too, and Firefly notes it in the activity log as an outside edit.

To keep the folder somewhere else, for example one memory per project:

```bash
npm start -- --dir /path/to/folder
```

## Commands

| Command | What it does |
|---|---|
| `npm start` | Start Firefly and open the map |
| `npm start -- --port 8080` | Use a different port. Reconnect your agent afterwards: the address changes with the port |
| `npm start -- --dir <path>` | Use a different folder |
| `npm start -- --no-open` | Start without opening the browser |
| `npm start -- --help` | Show all options |

Options go after the `--`.

## If something goes wrong

**"Port 7077 is already in use."** Firefly is probably already running in another window. If something else is using the port, start Firefly on another one with `--port`.

**The agent does not seem to have Firefly.** Check that Firefly is running, then start a new agent session: agents pick up new connections when a session starts. In Claude Code, `/mcp` lists `firefly` when it is connected.

**The agent's memory tools fail.** Firefly is not running. Start it again; nothing is lost, and the agent reconnects by itself.

**The map says "Reconnecting…".** The page has lost touch with Firefly, usually because it was stopped. Start it again and the map recovers without a reload.

## Privacy

Firefly listens only on your own computer and refuses requests from other websites. It sends nothing anywhere. What your agent does with a memory after loading it is up to the agent and its provider.

## For developers

```bash
npm test          # run the tests
npm run build     # build the server and the map
npm run dev:ui    # work on the map with hot reload (needs Firefly running on 7077)
```

The server is in `src/` (the three tools `enlighten`, `write` and `link`; sessions; the event log; the file watcher) and the map is a React app in `ui/`. The instructions agents receive are in `src/skill/SKILL.md`.

## Licence

MIT. See [LICENSE](LICENSE).
