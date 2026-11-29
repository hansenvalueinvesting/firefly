# firefly

**lighting the path onwards.**

firefly is a memory for your AI agent. The agent keeps what it learns in firefly, and at the start of each conversation it loads only the memories that the task in front of it needs. A live map shows every memory as a dot and lights each one up as the agent loads it, so you can see what your agent knows and what it is using right now.

![The firefly map during a session: the memories the agent loaded glow amber, joined by the path it took](docs/screenshots/map-trail.jpg)

- **Works with any agent that speaks MCP**, including Claude Code. Connecting takes one pasted line.
- **Everything stays on your computer.** There are no accounts, no cloud and no API keys. Your memory is a folder of plain text files.
- **Nothing is hidden.** Every read and every write shows on the map and in the activity log.

## Install

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone https://github.com/hansenvalueinvesting/firefly.git
cd firefly
npm install
```

`npm install` also builds firefly, so this can take a minute.

## Start firefly

From the `firefly` folder:

```bash
npm start
```

firefly starts, creates its memory folder the first time, and opens the map in your browser at <http://localhost:7077>. Leave this terminal window open: firefly has to be running for your agent to reach its memory. Press Ctrl+C to stop it.

## Connect your agent

The steps are the same for every agent: add firefly to the agent as an MCP server of type HTTP, at this address:

```
http://localhost:7077/mcp
```

The button at the top right of the map (it reads **Disconnected** until an agent connects) opens a panel with this address and a ready-made config block to copy. Then start a new session in your agent.

For example, in Claude Code the whole step is one command:

```bash
claude mcp add --scope user --transport http firefly http://localhost:7077/mcp
```

That is all the setup there is. When an agent connects, firefly tells it how to use its memory, and to use firefly for all of its memory and nothing else.

Once an agent is connected, the button turns to **Connected** with a pulsing green dot, and its panel lists the sessions connected right now.

## Using it

Talk to your agent as usual. At the start of a session it loads its index and its core memory, then follows pointers to whatever the task needs. When it learns something worth keeping, it saves it; when a fact changes it updates the memory, and it can delete one that is wrong or no longer needed. You can also just ask: "remember that we deploy every Friday", or "forget the old deploy schedule."

### What the map shows

| On the map | Meaning |
|---|---|
| Dim dot | A memory the agent has not loaded in this session |
| Amber glow | A memory the agent has loaded in this session |
| Pulsing rings | The memory it loaded most recently |
| Glowing line | The path the agent took from one memory to the next |
| Green flash | A memory that was just written, changed or linked |
| Rounded square | A folder |
| Circle | A single memory |
| Dashed grey line | A link from one memory to another |

Zoom with the scroll wheel, drag the background to pan, and drag a dot to move it. Click a dot to open that memory in its own tab.

### The floating tabs

- **Activity** lists everything that has happened across all sessions, newest first, and each entry names the session that acted. Click an entry to find it on the map and open it. Use the menu at the top to see one session alone; that also keeps the map on that session. With "All sessions" the map follows whichever agent acted most recently.
- **Memory tabs.** No memory is open when firefly starts. Clicking a dot opens that memory in a tab of its own, and you can have several open at once. Links between memories are clickable and open the linked memory. In the tab's header:
  - the **pencil** lets you edit the memory, then Save or Cancel;
  - the **bin** deletes it, after asking once;
  - the **✕** closes the tab.

  `INDEX.md`, `CORE.md` and the `peripheral` folder can be edited but not deleted, so their bin is greyed out.

Drag a tab by its header and resize it from the bottom-right corner. firefly remembers where you put the Activity tab.

## Where your memory lives

firefly keeps one folder, `~/.firefly` by default (on Windows, `.firefly` in your user folder):

```
.firefly/
├── memory/
│   ├── INDEX.md          the map of what is where; loaded first
│   ├── CORE.md           the few facts needed in almost every session; loaded second
│   └── peripheral/       everything else, one topic per file
│       ├── INDEX.md
│       └── ...
├── activity-log.md       everything that has happened, as a readable table
└── trash/                deleted memories, kept in case one was deleted by mistake
```

Every memory is a markdown file, so you can read it, back it up or put it in version control. Each folder has an `INDEX.md` listing what is inside it, and memories point to each other with `[[name]]` links.

`activity-log.md` is firefly's own record, kept beside the memory rather than in it: one row per action, with the time, the session, the agent and the memory involved. You can open it in any text editor. firefly reads it when it starts, so leave the table's shape as it is.

When a memory is deleted, by an agent or by you, its file is moved to `trash/` with the date in its name rather than destroyed. To bring one back, move the file back into `memory/` under its old name. firefly never empties the trash; clear it yourself when you like.

Agents change memory only through firefly, which is how the map sees everything. If you edit a file by hand, that works too, and firefly notes it in the activity log as an outside edit.

To keep the folder somewhere else, for example one memory per project:

```bash
npm start -- --dir /path/to/folder
```

## Commands

| Command | What it does |
|---|---|
| `npm start` | Start firefly and open the map |
| `npm start -- --port 8080` | Use a different port. Reconnect your agent afterwards: the address changes with the port |
| `npm start -- --dir <path>` | Use a different folder |
| `npm start -- --no-open` | Start without opening the browser |
| `npm start -- --help` | Show all options |

Options go after the `--`.

## If something goes wrong

**"Port 7077 is already in use."** firefly is probably already running in another window. If something else is using the port, start firefly on another one with `--port`.

**The agent does not seem to have firefly.** Check that firefly is running, then start a new agent session: agents pick up new connections when a session starts. In Claude Code, `/mcp` lists `firefly` when it is connected.

**The agent's memory tools fail.** firefly is not running. Start it again; nothing is lost, and the agent reconnects by itself.

**The button says "Disconnected" but my agent is open.** Either no session has used firefly since it started, or firefly was stopped. Check that firefly is running, then start a new session in your agent.

## Privacy

firefly listens only on your own computer and refuses requests from other websites. It sends nothing anywhere. What your agent does with a memory after loading it is up to the agent and its provider.

## For developers

```bash
npm test          # run the tests
npm run build     # build the server and the map
npm run dev:ui    # work on the map with hot reload (needs firefly running on 7077)
```

The server is in `src/` (the five tools `enlighten`, `write`, `modify`, `delete` and `link`; sessions; the event log; the file watcher) and the map is a React app in `ui/`. The instructions agents receive are in `src/skill/SKILL.md`.

## Licence

MIT. See [LICENSE](LICENSE).
