import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { initMemory, linkMemory, memoryRoot, stateDir, writeMemory } from "./memory.js";
import { startServer, type RunningServer } from "./server.js";
import { Sessions, type FireflyEvent } from "./sessions.js";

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
    sessions = new Sessions(stateDir(home), root);
  });

  it("starts at the root with no origin, then follows the hierarchy down", () => {
    expect(sessions.enlighten("a", "INDEX.md").from).toBeUndefined();
    expect(sessions.enlighten("a", "CORE.md").from).toBe("INDEX.md");
    expect(sessions.enlighten("a", "peripheral/INDEX.md").from).toBe("INDEX.md");
    expect(sessions.enlighten("a", "peripheral/auth-system.md").from).toBe("peripheral/INDEX.md");
  });

  it("prefers the most recently lit node that leads to the target", () => {
    sessions.enlighten("a", "INDEX.md");
    sessions.enlighten("a", "peripheral/INDEX.md");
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

  it("falls back to the root INDEX when nothing lit leads there", () => {
    expect(sessions.enlighten("a", "peripheral/events/2026-launch.md").from).toBe("INDEX.md");
  });

  it("sees links added during the session", () => {
    sessions.enlighten("a", "CORE.md");
    linkMemory(root, "CORE.md", "peripheral/auth-system.md");
    expect(sessions.enlighten("a", "peripheral/auth-system.md").from).toBe("CORE.md");
  });
});

describe("session state", () => {
  it("keeps lit nodes and trails separate per session", () => {
    const sessions = new Sessions(stateDir(home), root);
    sessions.start("a", "claude-code");
    sessions.enlighten("a", "INDEX.md");
    sessions.enlighten("a", "CORE.md");
    sessions.start("b", "other-agent");

    expect(sessions.state("a")).toMatchObject({
      client: "claude-code",
      lit: ["INDEX.md", "CORE.md"],
      latest: "CORE.md",
      trail: [{ from: "INDEX.md", to: "CORE.md" }],
    });
    // A new session starts with everything dim.
    expect(sessions.state("b")).toMatchObject({ lit: [], latest: null, trail: [] });
    expect(sessions.latest()?.id).toBe("b");
  });

  it("moves a re-enlightened node to the end and records writes without lighting them", () => {
    const sessions = new Sessions(stateDir(home), root);
    sessions.enlighten("a", "INDEX.md");
    sessions.enlighten("a", "CORE.md");
    sessions.enlighten("a", "INDEX.md");
    sessions.write("a", "peripheral/new.md", true, ["peripheral/INDEX.md"]);
    sessions.link("a", "CORE.md", "peripheral/auth-system.md");

    expect(sessions.state("a")?.lit).toEqual(["CORE.md", "INDEX.md"]);
    expect(sessions.events("a").map((e) => e.type)).toEqual(["enlighten", "enlighten", "enlighten", "write", "link"]);
  });

  it("persists to events.jsonl and survives a restart", () => {
    const first = new Sessions(stateDir(home), root);
    first.start("a", "claude-code");
    first.enlighten("a", "INDEX.md");
    first.enlighten("a", "peripheral/INDEX.md");
    first.write("a", "peripheral/x.md", true, ["peripheral/INDEX.md"]);
    first.externalEdit("CORE.md", "change");

    const file = path.join(stateDir(home), "events.jsonl");
    const lines = fs.readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as FireflyEvent);
    expect(lines).toHaveLength(5);
    expect(lines[2]).toMatchObject({ session: "a", type: "enlighten", path: "peripheral/INDEX.md", from: "INDEX.md" });
    expect(lines[4]).toMatchObject({ session: null, type: "external-edit", path: "CORE.md", change: "change" });
    expect(Number.isNaN(Date.parse(lines[0]!.ts))).toBe(false);

    fs.appendFileSync(file, "{ this line is damaged\n");
    const second = new Sessions(stateDir(home), root);
    expect(second.state("a")).toEqual(first.state("a"));
    expect(second.events()).toHaveLength(5);
    // Outside edits show in every session's log.
    expect(second.events("a").at(-1)?.type).toBe("external-edit");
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
    await one.callTool({ name: "enlighten", arguments: { path: "INDEX.md" } });
    await one.callTool({ name: "enlighten", arguments: { path: "peripheral" } });
    await two.callTool({ name: "enlighten", arguments: { path: "CORE.md" } });
    await one.callTool({ name: "write", arguments: { path: "peripheral/notes.md", content: "n", summary: "notes" } });
    await one.callTool({ name: "link", arguments: { from: "peripheral/notes.md", to: "CORE.md" } });
    // Failed calls leave no trace.
    await one.callTool({ name: "enlighten", arguments: { path: "peripheral/nope.md" } });

    const { latest, sessions } = await get("/api/sessions");
    expect(sessions.map((s: any) => s.client).sort()).toEqual(["agent-one", "agent-two"]);
    const idOne = sessions.find((s: any) => s.client === "agent-one").id;
    const idTwo = sessions.find((s: any) => s.client === "agent-two").id;
    expect(latest).toBe(idOne);

    const stateOne = await get(`/api/sessions/${idOne}`);
    expect(stateOne.lit).toEqual(["INDEX.md", "peripheral/INDEX.md"]);
    expect(stateOne.trail).toEqual([{ from: "INDEX.md", to: "peripheral/INDEX.md" }]);
    expect(stateOne.log.map((e: any) => e.type)).toEqual(["session-start", "enlighten", "enlighten", "write", "link"]);
    expect(stateOne.log[3]).toMatchObject({ path: "peripheral/notes.md", created: true, indexes: ["peripheral/INDEX.md"] });
    expect(stateOne.log[4]).toMatchObject({ path: "peripheral/notes.md", to: "CORE.md" });

    const stateTwo = await get(`/api/sessions/${idTwo}`);
    expect(stateTwo.lit).toEqual(["CORE.md"]);
    expect(stateTwo.trail).toEqual([{ from: "INDEX.md", to: "CORE.md" }]);

    expect((await get("/api/graph")).nodes.some((n: any) => n.id === "peripheral/notes.md")).toBe(true);
    expect((await fetch(`${server.url}/api/sessions/nope`)).status).toBe(404);

    await one.close();
    await two.close();
  });

  it("streams events to the map over WebSocket, to local pages only", async () => {
    const wsUrl = `${server.url.replace("http", "ws")}/ws`;
    const received: FireflyEvent[] = [];
    const socket = new WebSocket(wsUrl, { origin: server.url });
    socket.on("message", (data) => received.push(JSON.parse(String(data)).event));
    await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));

    const agent = await connect("agent");
    await agent.callTool({ name: "enlighten", arguments: { path: "INDEX.md" } });
    await agent.callTool({ name: "enlighten", arguments: { path: "CORE.md" } });
    await until(() => received.length >= 3);
    expect(received.map((e) => e.type)).toEqual(["session-start", "enlighten", "enlighten"]);
    expect(received[2]).toMatchObject({ path: "CORE.md", from: "INDEX.md" });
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
    expect(await page.text()).toContain("Firefly");
  });

  it("logs a direct edit as external-edit, but not Firefly's own writes", async () => {
    const agent = await connect("agent");
    await agent.callTool({ name: "write", arguments: { path: "peripheral/tool-made.md", content: "t", summary: "by tool" } });
    await agent.callTool({ name: "link", arguments: { from: "peripheral/tool-made.md", to: "CORE.md" } });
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
