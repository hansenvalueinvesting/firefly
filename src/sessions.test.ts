import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { formatEvent, logHeader } from "./logline.js";
import { initMemory, legacyLogFile, linkMemory, listFiles, logFile, memoryRoot, writeMemory } from "./memory.js";
import { startServer, type RunningServer } from "./server.js";
import { Sessions, fromRow, toRow, type FireflyEvent } from "./sessions.js";

let home: string;
let root: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-test-"));
  root = memoryRoot(home);
  initMemory(home);
  writeMemory(root, "peripheral/auth-system.md", "# Auth\n", "login");
  writeMemory(root, "peripheral/project-alpha.md", "# Alpha\n\nUses [[auth-system]].\n", "main app");
  writeMemory(root, "peripheral/events/2026-launch.md", "Launched [[project-alpha]].", "launch");
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const until = async (check: () => boolean, ms = 4000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 25));
  }
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("trail inference", () => {
  let sessions: Sessions;
  beforeEach(() => {
    sessions = new Sessions(logFile(home), root);
  });

  it("starts at the root with no origin, then follows the hierarchy down", () => {
    expect(sessions.enlighten("a", "CORE.md").from).toBeUndefined();
    expect(sessions.enlighten("a", "peripheral/peripheral.md").from).toBe("CORE.md");
    expect(sessions.enlighten("a", "peripheral/auth-system.md").from).toBe("peripheral/peripheral.md");
  });

  it("prefers the most recently lit node that leads to the target", () => {
    sessions.enlighten("a", "INDEX.md");
    sessions.enlighten("a", "peripheral/peripheral.md");
    sessions.enlighten("a", "peripheral/project-alpha.md");
    // Both the folder INDEX and project-alpha lead to auth-system; alpha is more recent.
    expect(sessions.enlighten("a", "peripheral/auth-system.md").from).toBe("peripheral/project-alpha.md");
  });

  it("follows a [[link]] across folders", () => {
    sessions.enlighten("a", "INDEX.md");
    sessions.enlighten("a", "peripheral/events/2026-launch.md");
    expect(sessions.enlighten("a", "peripheral/project-alpha.md").from).toBe(
      "peripheral/events/2026-launch.md",
    );
  });

  it("falls back to core when nothing lit leads there", () => {
    expect(sessions.enlighten("a", "peripheral/events/2026-launch.md").from).toBe("CORE.md");
  });

  it("sees links added during the session", () => {
    sessions.enlighten("a", "CORE.md");
    linkMemory(root, "CORE.md", "peripheral/auth-system.md");
    expect(sessions.enlighten("a", "peripheral/auth-system.md").from).toBe("CORE.md");
  });
});

describe("session state", () => {
  it("keeps lit nodes and trails separate per session", () => {
    const sessions = new Sessions(logFile(home), root);
    sessions.start("a", "claude-code");
    sessions.enlighten("a", "CORE.md");
    sessions.enlighten("a", "peripheral/peripheral.md");
    sessions.start("b", "other-agent");

    expect(sessions.state("a")).toMatchObject({
      client: "claude-code",
      lit: ["CORE.md", "peripheral/peripheral.md"],
      latest: "peripheral/peripheral.md",
      trail: [{ from: "CORE.md", to: "peripheral/peripheral.md" }],
    });
    // A new session starts with everything dim.
    expect(sessions.state("b")).toMatchObject({ lit: [], latest: null, trail: [] });
    expect(sessions.latest()?.id).toBe("b");
  });

  it("moves a re-enlightened node to the end and records writes without lighting them", () => {
    const sessions = new Sessions(logFile(home), root);
    sessions.enlighten("a", "INDEX.md");
    sessions.enlighten("a", "CORE.md");
    sessions.enlighten("a", "INDEX.md");
    sessions.write("a", "peripheral/new.md", true, ["peripheral/peripheral.md"]);
    sessions.link("a", "CORE.md", "peripheral/auth-system.md");

    expect(sessions.state("a")?.lit).toEqual(["CORE.md", "INDEX.md"]);
    expect(sessions.events("a").map((e) => e.type)).toEqual(["enlighten", "enlighten", "enlighten", "write", "link"]);
  });

  it("keeps how a search found its answer, across a restart", () => {
    const first = new Sessions(logFile(home), root);
    first.start("a", "claude-code");
    const thinking = {
      steps: [
        {
          folder: "peripheral/",
          options: [{ path: "peripheral/people/people.md", folder: true, score: 1.5 }],
          own: 0,
          picked: "peripheral/people/people.md",
          outcome: "in" as const,
          clear: true,
        },
        {
          folder: "peripheral/people/",
          options: [
            { path: "peripheral/people/ellis.md", folder: false, score: 1.5 },
            { path: "peripheral/people/sam.md", folder: false, score: 0.4 },
          ],
          own: 0.2,
          picked: "peripheral/people/ellis.md",
          outcome: "landed" as const,
          clear: true,
        },
      ],
      found: "peripheral/people/ellis.md",
      folder: false,
      unknown: ["dating|now"],
    };
    first.search("a", "who is he dating", thinking);
    first.search("a", "zebra", { steps: [] });
    const second = new Sessions(logFile(home), root);
    const searches = second.events("a").filter((e) => e.type === "search");
    expect(searches.map((e) => e.thinking)).toEqual([thinking, { steps: [] }]);
    expect(searches[0]?.query).toBe("who is he dating");
  });

  it("adds the Details column to a log from before it, keeping every row", () => {
    const file = logFile(home);
    fs.writeFileSync(
      file,
      "# firefly activity log\n\nNotes.\n\n| Time | Session | Agent | Action | Memory | Came from | Links to | Note | Indexes updated |\n|---|---|---|---|---|---|---|---|---|\n| 2026-12-01T10:00:00.000Z | a | claude-code | session-start |  |  |  |  |  |\n| 2026-12-01T10:00:01.000Z | a |  | search |  |  |  | old words |  |\n",
    );
    const sessions = new Sessions(file, root);
    expect(sessions.events().map((e) => e.type)).toEqual(["session-start", "search"]);
    expect(sessions.events()[1]?.thinking).toBeUndefined();
    const text = fs.readFileSync(file, "utf8");
    expect(text).toContain("| Indexes updated | Details |\n|---|---|---|---|---|---|---|---|---|---|\n| 2026-12-01T10:00:00.000Z");
  });

  it("persists to a markdown log beside the memory folder and survives a restart", () => {
    const first = new Sessions(logFile(home), root);
    first.start("a", "claude-code");
    first.enlighten("a", "CORE.md");
    first.enlighten("a", "peripheral/peripheral.md");
    first.write("a", "peripheral/x.md", true, ["peripheral/peripheral.md"]);
    first.link("a", "CORE.md", "peripheral/x.md");
    first.externalEdit("CORE.md", "change");

    const file = path.join(home, "activity-log.md");
    expect(logFile(home)).toBe(file);
    const text = fs.readFileSync(file, "utf8");
    expect(text.startsWith("# firefly activity log")).toBe(true);
    expect(text).toContain("| Time | Session | Agent | Action | Memory | Came from | Links to | Note | Indexes updated | Details |");
    const rows = text.trim().split("\n").slice(-6);
    expect(rows[2]).toMatch(/^\| \S+ \| a \| claude-code \| enlighten \| peripheral\/peripheral\.md \| CORE\.md \|  \|  \|  \|  \|$/);
    expect(rows[3]).toContain("| write | peripheral/x.md |  |  | new | peripheral/peripheral.md |");
    expect(rows[5]).toContain("| outside firefly |  | external-edit | CORE.md |  |  | changed |");

    // The log is the app's own file: it is not memory and never shows on the map.
    expect(listFiles(root).some((f) => f.includes("activity-log"))).toBe(false);

    // A person may add notes or leave a damaged line; neither breaks loading.
    fs.appendFileSync(file, "\nA note someone typed.\n| not | a | real | row |");
    const second = new Sessions(logFile(home), root);
    expect(second.state("a")).toEqual(first.state("a"));
    expect(second.events()).toEqual(first.events());
    expect(second.events("a").at(-1)?.type).toBe("external-edit");

    // New rows still land on their own line after a hand edit with no final newline.
    second.enlighten("a", "CORE.md");
    expect(new Sessions(logFile(home), root).events()).toHaveLength(7);
  });

  it("writes rows that read back exactly, even with awkward names", () => {
    const events: FireflyEvent[] = [
      { ts: "2026-11-29T05:00:00.000Z", session: "s1", type: "session-start", client: "my|agent" },
      { ts: "2026-11-29T05:00:01.000Z", session: "s1", type: "enlighten", path: "peripheral/a|b.md", from: "INDEX.md" },
      { ts: "2026-11-29T05:00:02.000Z", session: "s1", type: "write", path: "peripheral/c\\d.md", created: false },
      { ts: "2026-11-29T05:00:03.000Z", session: "s1", type: "write", path: "x/y.md", created: true, indexes: ["x/x.md", "INDEX.md"] },
      { ts: "2026-11-29T05:00:04.000Z", session: "s1", type: "link", path: "CORE.md", to: "x/y.md" },
      { ts: "2026-11-29T05:00:05.000Z", session: null, type: "external-edit", path: "CORE.md", change: "remove" },
      { ts: "2026-11-29T05:00:06.000Z", session: "s1", type: "modify", path: "CORE.md" },
      { ts: "2026-11-29T05:00:07.000Z", session: "s1", type: "delete", path: "x/y.md", indexes: ["x/x.md"] },
      { ts: "2026-11-29T05:00:07.500Z", session: "s1", type: "move", path: "x/y.md", from: "y.md", indexes: ["x/x.md", "INDEX.md"] },
      { ts: "2026-11-29T05:00:07.800Z", session: "s1", type: "review" },
      { ts: "2026-11-29T05:00:07.900Z", session: "s1", type: "search", query: "deploy | schedule" },
      { ts: "2026-11-29T05:00:08.000Z", session: null, actor: "user", type: "modify", path: "CORE.md" },
      { ts: "2026-11-29T05:00:09.000Z", session: null, actor: "user", type: "delete", path: "x/z.md" },
    ];
    for (const event of events) {
      expect(fromRow(toRow(event, event.client ?? "my|agent"))).toEqual(event);
    }
    expect(fromRow("| Time | Session | Agent | Action | Memory | Came from | Links to | Note | Indexes updated |")).toBeUndefined();
    expect(fromRow("|---|---|---|---|---|---|---|---|---|")).toBeUndefined();
    expect(fromRow("# firefly activity log")).toBeUndefined();
  });

  it("carries an old events.jsonl over into the markdown log, once", () => {
    const legacy = legacyLogFile(home);
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(
      legacy,
      [
        JSON.stringify({ ts: "2026-11-29T05:00:00.000Z", session: "old", type: "session-start", client: "claude-code" }),
        JSON.stringify({ ts: "2026-11-29T05:00:01.000Z", session: "old", type: "enlighten", path: "INDEX.md" }),
        "{ damaged",
        JSON.stringify({ ts: "2026-11-29T05:00:02.000Z", session: "old", type: "enlighten", path: "CORE.md", from: "INDEX.md" }),
      ].join("\n"),
    );

    const sessions = new Sessions(logFile(home), root, legacy);
    expect(sessions.state("old")).toMatchObject({
      client: "claude-code",
      lit: ["INDEX.md", "CORE.md"],
      trail: [{ from: "INDEX.md", to: "CORE.md" }],
    });
    expect(fs.existsSync(legacy)).toBe(false);
    expect(fs.existsSync(path.dirname(legacy))).toBe(false);
    expect(fs.readFileSync(logFile(home), "utf8")).toContain("| old | claude-code | enlighten | CORE.md | INDEX.md |");
    expect(new Sessions(logFile(home), root, legacy).events()).toHaveLength(3);
  });
});

describe("terminal activity log", () => {
  const at = "2026-11-29T05:00:00.000Z";
  const line = (event: FireflyEvent) => formatEvent(event, "claude-code", false).replace(/^\s+\d\d\/\d\d\/\d\d \d\d:\d\d:\d\d\s+/, "");

  it("shows who acted, what they did and where, like the Activity tab", () => {
    // Every line opens with a full timestamp: the date and the time, never the time alone.
    expect(formatEvent({ ts: at, session: "bea0c10d-1", type: "session-end" }, "claude-code", false)).toMatch(/^\s+\d\d\/\d\d\/26 \d\d:00:00  /);
    expect(line({ ts: at, session: "bea0c10d-1", type: "session-start", client: "claude-code" })).toBe(
      "claude-code bea0    ◌ session-start  connected",
    );
    expect(line({ ts: at, session: "bea0c10d-1", type: "enlighten", path: "CORE.md", from: "INDEX.md" })).toBe(
      "claude-code bea0    ✦ enlighten      CORE.md  ← INDEX.md",
    );
    // A change is named for the call that made it: remember or forget.
    expect(line({ ts: at, session: "bea0c10d-1", type: "write", path: "peripheral/x.md", created: true, tool: "remember", query: "the x" })).toBe(
      'claude-code bea0    ⊕ remember       "the x" → peripheral/x.md (new)',
    );
    expect(line({ ts: at, session: "bea0c10d-1", type: "modify", path: "peripheral/x.md", tool: "forget", text: "old" })).toBe(
      "claude-code bea0    ⊘ forget         peripheral/x.md (one part)",
    );
    expect(line({ ts: at, session: null, actor: "user", type: "modify", path: "peripheral/x.md" })).toBe(
      "you (on the map)    ✐ edit           peripheral/x.md (changed)",
    );
    expect(line({ ts: at, session: "bea0c10d-1", type: "link", path: "CORE.md", to: "peripheral/x.md" })).toBe(
      "claude-code bea0    ↔ link           CORE.md → peripheral/x.md",
    );
    expect(line({ ts: at, session: null, type: "external-edit", path: "CORE.md", change: "change" })).toBe(
      "outside firefly     ! external-edit  CORE.md (edited outside firefly)",
    );
  });

  it("uses colour only when asked", () => {
    const event: FireflyEvent = { ts: at, session: "bea0c10d-1", type: "enlighten", path: "INDEX.md" };
    expect(formatEvent(event, "claude-code", false)).not.toContain("\x1b[");
    expect(formatEvent(event, "claude-code", true)).toContain("\x1b[38;2;255;179;71m✦ enlighten");
    expect(logHeader(false)).toBe("Activity  (every session, as it happens)");
  });
});

describe("server: sessions and the file watcher", () => {
  let server: RunningServer;
  let seen: FireflyEvent[];

  const connect = async (name: string) => {
    const client = new Client({ name, version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
    return client;
  };
  const get = async (route: string) => (await fetch(`${server.url}${route}`)).json() as Promise<any>;

  beforeEach(async () => {
    server = await startServer({ home, port: 0 });
    seen = [];
    server.sessions.on("event", (e) => seen.push(e));
  });
  afterEach(async () => {
    await server.close();
  });

  it("records each agent's tool calls under its own session", async () => {
    const one = await connect("agent-one");
    const two = await connect("agent-two");
    await one.callTool({ name: "enlighten", arguments: { path: "CORE.md" } });
    await one.callTool({ name: "enlighten", arguments: { path: "peripheral" } });
    await two.callTool({ name: "enlighten", arguments: { path: "CORE.md" } });
    await one.callTool({ name: "remember", arguments: { topic: "peripheral/notes.md", content: "n", summary: "notes" } });
    await one.callTool({ name: "remember", arguments: { topic: "peripheral/notes.md", content: "and more" } });
    // Failed calls leave no trace.
    await one.callTool({ name: "enlighten", arguments: { path: "peripheral/nope.md" } });

    const { latest, sessions } = await get("/api/sessions");
    expect(sessions.map((s: any) => s.client).sort()).toEqual(["agent-one", "agent-two"]);
    const idOne = sessions.find((s: any) => s.client === "agent-one").id;
    const idTwo = sessions.find((s: any) => s.client === "agent-two").id;
    expect(latest).toBe(idOne);

    const stateOne = await get(`/api/sessions/${idOne}`);
    expect(stateOne.lit).toEqual(["CORE.md", "peripheral/peripheral.md"]);
    expect(stateOne.trail).toEqual([{ from: "CORE.md", to: "peripheral/peripheral.md" }]);
    expect(stateOne.log.map((e: any) => e.type)).toEqual(["session-start", "enlighten", "enlighten", "write", "modify"]);
    expect(stateOne.log[3]).toMatchObject({ path: "peripheral/notes.md", created: true, indexes: ["peripheral/peripheral.md"] });
    expect(stateOne.log[4]).toMatchObject({ path: "peripheral/notes.md" });

    const stateTwo = await get(`/api/sessions/${idTwo}`);
    expect(stateTwo.lit).toEqual(["CORE.md"]);
    expect(stateTwo.trail).toEqual([]);

    expect((await get("/api/graph")).nodes.some((n: any) => n.id === "peripheral/notes.md")).toBe(true);
    expect((await fetch(`${server.url}/api/sessions/nope`)).status).toBe(404);

    // The aggregate log has every session's events, in order, each naming its session.
    const all = (await get("/api/events")).events;
    expect(all.map((e: any) => e.type)).toEqual([
      "session-start", "session-start", "enlighten", "enlighten", "enlighten", "write", "modify",
    ]);
    expect(all.filter((e: any) => e.session === idTwo).map((e: any) => e.path)).toEqual([undefined, "CORE.md"]);
    expect((await get("/api/events?limit=2")).events.map((e: any) => e.type)).toEqual(["write", "modify"]);

    await one.close();
    await two.close();
  });

  it("knows which sessions are connected, and notices when an agent leaves", async () => {
    await server.close();
    server = await startServer({ home, port: 0, disconnectGraceMs: 60 });
    seen = [];
    server.sessions.on("event", (e) => seen.push(e));
    const connectedIds = async () =>
      (await get("/api/sessions")).sessions.filter((s: any) => s.connected).map((s: any) => s.client).sort();

    const stays = await connect("stays");
    const leaves = await connect("leaves");
    const goodbye = await connect("says-goodbye");
    await stays.callTool({ name: "enlighten", arguments: { path: "peripheral/peripheral.md" } });
    expect(await connectedIds()).toEqual(["leaves", "says-goodbye", "stays"]);

    // One agent ends its session properly; another just drops its connection.
    await (goodbye.transport as StreamableHTTPClientTransport).terminateSession();
    await goodbye.close();
    await leaves.close();
    await until(() => seen.filter((e) => e.type === "session-end").length === 2);
    expect(await connectedIds()).toEqual(["stays"]);

    // The session that left keeps its history; it is only no longer live.
    const gone = (await get("/api/sessions")).sessions.find((s: any) => s.client === "leaves");
    expect(gone.connected).toBe(false);
    expect((await get(`/api/sessions/${gone.id}`)).log.map((e: any) => e.type)).toEqual(["session-start", "session-end"]);

    // An agent that is still using its memory is never counted as gone.
    await pause(150);
    await stays.callTool({ name: "enlighten", arguments: { path: "CORE.md" } });
    expect(await connectedIds()).toEqual(["stays"]);

    // An agent whose connection only blipped carries on in the same session, lit nodes intact.
    const id = (stays.transport as StreamableHTTPClientTransport).sessionId!;
    await stays.close();
    await until(() => seen.filter((e) => e.type === "session-end").length === 3);
    expect(await connectedIds()).toEqual([]);
    const back = new Client({ name: "stays", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(server.mcpUrl), { sessionId: id });
    await back.connect(transport);
    await back.callTool({ name: "enlighten", arguments: { path: "peripheral" } });
    expect(await connectedIds()).toEqual(["stays"]);
    expect((await get(`/api/sessions/${id}`)).lit).toEqual(["CORE.md", "peripheral/peripheral.md"]);
    await back.close();
  });

  it("streams events to the map over WebSocket, to local pages only", async () => {
    const wsUrl = `${server.url.replace("http", "ws")}/ws`;
    const received: FireflyEvent[] = [];
    const socket = new WebSocket(wsUrl, { origin: server.url });
    socket.on("message", (data) => received.push(JSON.parse(String(data)).event));
    await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));

    const agent = await connect("agent");
    await agent.callTool({ name: "enlighten", arguments: { path: "CORE.md" } });
    await agent.callTool({ name: "enlighten", arguments: { path: "peripheral" } });
    await until(() => received.length >= 3);
    expect(received.map((e) => e.type)).toEqual(["session-start", "enlighten", "enlighten"]);
    expect(received[2]).toMatchObject({ path: "peripheral/peripheral.md", from: "CORE.md" });
    socket.close();
    await agent.close();

    const refused = await new Promise<string>((resolve) => {
      const foreign = new WebSocket(wsUrl, { origin: "https://evil.example" });
      foreign.once("open", () => resolve("open")).once("error", () => resolve("refused"));
    });
    expect(refused).toBe("refused");
  });

  it("serves the map page", async () => {
    const page = await fetch(server.url);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("firefly");
  });

  it("logs a direct edit as external-edit, but not firefly's own writes", async () => {
    const agent = await connect("agent");
    await agent.callTool({ name: "remember", arguments: { topic: "peripheral/tool-made.md", content: "t", summary: "by tool" } });
    await agent.callTool({ name: "remember", arguments: { topic: "peripheral/tool-made.md", content: "changed by a tool" } });
    await pause(600);
    expect(seen.filter((e) => e.type === "external-edit")).toEqual([]);

    fs.writeFileSync(path.join(root, "CORE.md"), "# Core\n\nEdited by hand.\n");
    await until(() => seen.some((e) => e.type === "external-edit" && e.path === "CORE.md"));

    fs.writeFileSync(path.join(root, "peripheral", "by-hand.md"), "new");
    await until(() => seen.some((e) => e.path === "peripheral/by-hand.md" && e.change === "add"));

    fs.rmSync(path.join(root, "peripheral", "by-hand.md"));
    await until(() => seen.some((e) => e.path === "peripheral/by-hand.md" && e.change === "remove"));

    const external = seen.filter((e) => e.type === "external-edit");
    expect(external.every((e) => e.session === null)).toBe(true);
    expect(external.filter((e) => e.path === "CORE.md")).toHaveLength(1);
    await agent.close();
  });
});
