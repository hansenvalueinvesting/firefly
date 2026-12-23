import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebSocket } from "ws";
import { FireflyNameError, fireflyHome, fireflyName, listFireflies, memoryRoot, renameFirefly, deleteFirefly } from "./memory.js";
import { startServer, type RunningServer } from "./server.js";

let home: string;
let server: RunningServer;
const clients: Client[] = [];

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-many-"));
  server = await startServer({ home, port: 0 });
});
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => {});
  await server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const connect = async (url: string, name = "test-agent") => {
  const client = new Client({ name, version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  clients.push(client);
  return client;
};
const call = async (client: Client, name: string, args: Record<string, unknown>) => {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as Array<{ type: string; text: string }>;
  return { text: content.map((c) => c.text).join("\n"), isError: Boolean(result.isError) };
};
const get = async (route: string) => (await fetch(`${server.url}${route}`)).json() as Promise<any>;
const create = (name: unknown) =>
  fetch(`${server.url}/api/fireflies`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });

describe("firefly names", () => {
  it("accepts plain names and tidies case and spaces", () => {
    expect(fireflyName("claude")).toBe("claude");
    expect(fireflyName("  Claude Code ")).toBe("claude-code");
  });

  it("refuses anything that could leave the fireflies folder", () => {
    for (const bad of ["", "..", "../x", "a/b", "-x", "x".repeat(33), 7, null]) {
      expect(() => fireflyName(bad)).toThrow(FireflyNameError);
    }
  });

  it("keeps the main firefly where it always was", () => {
    expect(fireflyHome(home, "firefly")).toBe(home);
    expect(fireflyHome(home, "claude")).toBe(path.join(home, "fireflies", "claude"));
  });
});

describe("several fireflies in one firefly", () => {
  it("starts with only the main one", async () => {
    const { fireflies } = await get("/api/fireflies");
    expect(fireflies).toEqual([
      { name: "firefly", main: true, mcpUrl: `${server.url}/mcp/firefly`, memories: 1, connected: 0 },
    ]);
  });

  it("starts a new one with its own folder and address", async () => {
    const res = await create("Claude");
    expect(res.status).toBe(201);
    const made = (await res.json()) as any;
    expect(made).toMatchObject({ name: "claude", main: false, mcpUrl: `${server.url}/mcp/claude`, memories: 1 });
    expect(fs.existsSync(path.join(home, "fireflies", "claude", "memory", "CORE.md"))).toBe(true);
    expect(listFireflies(home)).toEqual(["firefly", "claude"]);
    expect((await get("/api/connect?firefly=claude")).mcpUrl).toBe(`${server.url}/mcp/claude`);
    expect((await get("/api/connect")).mcpUrl).toBe(server.mcpUrl);
  });

  it("refuses a bad name, a taken name, and the default one's name", async () => {
    expect((await create("../escape")).status).toBe(400);
    expect((await create("firefly")).status).toBe(409);
    expect((await create("claude")).status).toBe(201);
    expect((await create("claude")).status).toBe(409);
    expect(fs.readdirSync(path.join(home, "fireflies"))).toEqual(["claude"]);
  });

  it("keeps each firefly's memory, log and sessions apart", async () => {
    await create("claude");
    const scout = await connect(server.mcpUrl, "scout");
    const claude = await connect(`${server.url}/mcp/claude`, "claude-code");

    await call(scout, "remember", { topic: "peripheral/scout-only.md", content: "# Scout\n", summary: "Only Scout knows" });
    await call(claude, "remember", { topic: "peripheral/claude-only.md", content: "# Claude\n", summary: "Only Claude knows" });

    // Neither can read what the other saved.
    expect((await call(claude, "enlighten", { path: "peripheral/scout-only.md" })).text).not.toContain("# Scout");
    expect((await call(scout, "enlighten", { path: "what only Claude knows" })).text).not.toContain("# Claude");
    expect((await call(claude, "enlighten", { path: "only Scout" })).text).not.toContain("# Scout");
    expect((await call(claude, "enlighten", { path: "peripheral" })).text).not.toContain("scout-only");
    expect((await call(claude, "review", {})).text).not.toContain("scout-only");

    // On disk, each is in its own folder.
    expect(fs.existsSync(path.join(memoryRoot(home), "peripheral", "scout-only.md"))).toBe(true);
    expect(fs.existsSync(path.join(memoryRoot(home), "peripheral", "claude-only.md"))).toBe(false);
    expect(fs.existsSync(path.join(home, "fireflies", "claude", "memory", "peripheral", "claude-only.md"))).toBe(true);

    // The map's data is per firefly too.
    const ids = (g: any) => g.nodes.map((n: any) => n.id);
    expect(ids(await get("/api/graph"))).toContain("peripheral/scout-only.md");
    expect(ids(await get("/api/graph"))).not.toContain("peripheral/claude-only.md");
    expect(ids(await get("/api/graph?firefly=claude"))).toContain("peripheral/claude-only.md");
    expect((await get("/api/sessions")).sessions.map((s: any) => s.client)).toEqual(["scout"]);
    expect((await get("/api/sessions?firefly=claude")).sessions.map((s: any) => s.client)).toEqual(["claude-code"]);
    const paths = (e: any) => e.events.map((x: any) => x.path).filter(Boolean);
    expect(paths(await get("/api/events"))).not.toContain("peripheral/claude-only.md");
    expect(paths(await get("/api/events?firefly=claude"))).not.toContain("peripheral/scout-only.md");
    expect(fs.readFileSync(path.join(home, "activity-log.md"), "utf8")).not.toContain("claude-only");
    expect(fs.readFileSync(path.join(home, "fireflies", "claude", "activity-log.md"), "utf8")).toContain("claude-only");

    const { fireflies } = await get("/api/fireflies");
    expect(fireflies.map((f: any) => [f.name, f.memories, f.connected])).toEqual([
      ["firefly", 2, 1],
      ["claude", 2, 1],
    ]);
  });

  it("edits and deletes from the map in the firefly on screen only", async () => {
    await create("claude");
    const put = await fetch(`${server.url}/api/file?firefly=claude`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "CORE.md", content: "# Core\n\nClaude's own.\n" }),
    });
    expect(put.status).toBe(200);
    expect((await get("/api/file?path=CORE.md&firefly=claude")).content).toContain("Claude's own.");
    expect((await get("/api/file?path=CORE.md")).content).not.toContain("Claude's own.");
  });

  it("serves the default firefly at /mcp/firefly, and still at plain /mcp", async () => {
    expect(server.mcpUrl).toBe(`${server.url}/mcp/firefly`);
    const named = await connect(server.mcpUrl, "new-agent");
    const plain = await connect(`${server.url}/mcp`, "old-agent");
    await call(named, "remember", { topic: "peripheral/shared.md", content: "shared\n", summary: "Shared" });
    expect((await call(plain, "enlighten", { path: "peripheral/shared.md" })).text).toContain("shared");
    expect((await get("/api/sessions?firefly=firefly")).sessions.map((s: any) => s.client).sort()).toEqual([
      "new-agent",
      "old-agent",
    ]);
  });

  it("answers 404 for a firefly that is not there", async () => {
    expect((await fetch(`${server.url}/api/graph?firefly=nobody`)).status).toBe(404);
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } };
    const res = await fetch(`${server.url}/mcp/nobody`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify(init),
    });
    expect(res.status).toBe(404);
    expect(fs.existsSync(path.join(home, "fireflies", "nobody"))).toBe(false);
  });

  it("labels live events with their firefly, and tells every listener", async () => {
    await create("claude");
    const heard: string[] = [];
    server.onEvent((event, firefly, agent) => heard.push(`${firefly} ${agent} ${event.type}`));
    const socket = new WebSocket(`${server.url.replace("http", "ws")}/ws`);
    const live: any[] = [];
    socket.on("message", (data) => live.push(JSON.parse(String(data))));
    await new Promise((resolve) => socket.once("open", resolve));

    const claude = await connect(`${server.url}/mcp/claude`, "claude-code");
    await call(claude, "enlighten", { path: "peripheral" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    socket.close();

    expect(heard).toContain("claude claude-code enlighten");
    expect(live.filter((m) => m.event.type === "enlighten").map((m) => m.firefly)).toEqual(["claude"]);
  });

  const remove = (name: string) => fetch(`${server.url}/api/fireflies/${name}`, { method: "DELETE" });

  it("deletes a firefly, lets its agents go, and can bring it back", async () => {
    await create("claude");
    const claude = await connect(`${server.url}/mcp/claude`, "claude-code");
    await call(claude, "remember", { topic: "peripheral/kept.md", content: "kept\n", summary: "Kept" });
    const changes: string[] = [];
    server.onFireflies((change, name, by) => changes.push(`${change} ${name} by ${by}`));

    const res = await remove("claude");
    expect(res.status).toBe(200);
    const { keptIn } = (await res.json()) as any;

    expect(changes).toEqual(["deleted claude by the terminal"]);
    expect(fs.existsSync(path.join(home, "fireflies", "claude"))).toBe(false);
    // Nothing is destroyed yet: the whole folder is kept in rewind.
    expect(keptIn.startsWith(path.join(home, "rewind", "fireflies"))).toBe(true);
    expect(fs.readFileSync(path.join(keptIn, "memory", "peripheral", "kept.md"), "utf8")).toBe("kept\n");
    expect((await get("/api/fireflies")).fireflies.map((f: any) => f.name)).toEqual(["firefly"]);
    expect((await fetch(`${server.url}/api/graph?firefly=claude`)).status).toBe(404);
    // Its agent can no longer reach it.
    await expect(call(claude, "enlighten", { path: "peripheral" })).rejects.toThrow();
    // The name is free again, and the new one starts empty.
    expect((await create("claude")).status).toBe(201);
    expect(fs.existsSync(path.join(home, "fireflies", "claude", "memory", "peripheral", "kept.md"))).toBe(false);

    const { deleted } = await get("/api/fireflies");
    expect(deleted.map((d: any) => d.name)).toEqual(["claude"]);
    const restore = (id: string) =>
      fetch(`${server.url}/api/fireflies/restore`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
    // Not over the one that has its name now, and not from anywhere but the list.
    expect((await restore(deleted[0].id)).status).toBe(409);
    expect((await restore("../../memory")).status).toBe(404);
    expect((await rename("claude", "other")).status).toBe(200);
    expect((await restore(deleted[0].id)).status).toBe(200);
    expect(fs.readFileSync(path.join(home, "fireflies", "claude", "memory", "peripheral", "kept.md"), "utf8")).toBe("kept\n");
    const again = await connect(`${server.url}/mcp/claude`, "claude-code");
    expect((await call(again, "enlighten", { path: "peripheral/kept.md" }))).toBeTruthy();
    expect((await get("/api/fireflies")).deleted).toEqual([]);
  });

  const rename = (from: string, to: unknown) =>
    fetch(`${server.url}/api/fireflies/${from}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: to }),
    });

  it("renames a firefly, keeping its memories and moving its address", async () => {
    await create("claude");
    await create("other");
    const agent = await connect(`${server.url}/mcp/claude`, "claude-code");
    await call(agent, "remember", { topic: "peripheral/kept.md", content: "kept\n", summary: "Kept" });
    const changes: string[] = [];
    server.onFireflies((change, name, by, to) => changes.push(`${change} ${name} -> ${to} by ${by}`));

    const res = await rename("claude", "Papers");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: "papers", mcpUrl: `${server.url}/mcp/papers`, memories: 2 });
    expect(changes).toEqual(["renamed claude -> papers by the terminal"]);
    expect(server.fireflies().map((f) => f.name).sort()).toEqual(["firefly", "other", "papers"]);
    expect(fs.existsSync(path.join(home, "fireflies", "claude"))).toBe(false);
    expect(fs.existsSync(path.join(home, "fireflies", "papers", "memory", "peripheral", "kept.md"))).toBe(true);

    // The old address is gone, the agent connected there was let go, and the new one has everything.
    expect((await fetch(`${server.url}/api/graph?firefly=claude`)).status).toBe(404);
    await expect(call(agent, "enlighten", { path: "peripheral" })).rejects.toThrow();
    const again = await connect(`${server.url}/mcp/papers`, "claude-code");
    expect((await call(again, "enlighten", { path: "peripheral/kept.md" })).text).toContain("kept");
    // Its history came with it.
    expect((await get("/api/events?firefly=papers")).events.some((e: any) => e.path === "peripheral/kept.md")).toBe(true);
  });

  it("refuses to rename the default, onto a taken name, or to a bad one", async () => {
    await create("claude");
    await create("other");
    expect((await rename("firefly", "mine")).status).toBe(400);
    expect((await rename("claude", "other")).status).toBe(409);
    expect((await rename("claude", "firefly")).status).toBe(409);
    expect((await rename("claude", "../x")).status).toBe(400);
    expect((await rename("claude", "claude")).status).toBe(400);
    expect((await rename("nobody", "somebody")).status).toBe(404);
    expect(() => renameFirefly(home, "firefly", "mine")).toThrow(FireflyNameError);
    // Nothing moved, and the one that was refused is still served.
    expect(server.fireflies().map((f) => f.name).sort()).toEqual(["claude", "firefly", "other"]);
    expect((await fetch(`${server.url}/api/graph?firefly=claude`)).status).toBe(200);
    expect(fs.existsSync(path.join(home, "memory", "CORE.md"))).toBe(true);
  });

  it("never deletes the default firefly", async () => {
    const agent = await connect(server.mcpUrl);
    await call(agent, "remember", { topic: "peripheral/safe.md", content: "safe\n", summary: "Safe" });

    const res = await remove("firefly");
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toContain("cannot be deleted");
    expect(() => deleteFirefly(home, "firefly")).toThrow(FireflyNameError);

    expect((await call(agent, "enlighten", { path: "peripheral/safe.md" })).text).toContain("safe");
    expect((await remove("nobody")).status).toBe(404);
    expect((await remove("..")).status).not.toBe(200);
    expect(fs.existsSync(path.join(home, "memory", "CORE.md"))).toBe(true);
  });

  it("disconnects a session from the map, and the agent can connect again", async () => {
    await create("work");
    const agent = await connect(`${server.url}/mcp/work`, "long-task");
    const [session] = (await get("/api/sessions?firefly=work")).sessions;
    expect(session.connected).toBe(true);

    // Only from the firefly it is in.
    expect((await fetch(`${server.url}/api/sessions/${session.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await fetch(`${server.url}/api/sessions/${session.id}?firefly=work`, { method: "DELETE" })).status).toBe(200);
    const after = (await get("/api/sessions?firefly=work")).sessions;
    expect(after.map((s: any) => s.connected)).toEqual([false]);
    expect((await fetch(`${server.url}/api/sessions/${session.id}?firefly=work`, { method: "DELETE" })).status).toBe(404);

    await expect(agent.callTool({ name: "enlighten", arguments: { path: "CORE.md" } })).rejects.toThrow();
    const again = await connect(`${server.url}/mcp/work`, "long-task");
    expect((await call(again, "enlighten", { path: "CORE.md" })).isError).toBe(false);
    expect((await get("/api/sessions?firefly=work")).sessions.filter((s: any) => s.connected)).toHaveLength(1);
  });

  it("gives an agent no tools for managing fireflies: those belong to the person, on the map", async () => {
    const agent = await connect(server.mcpUrl, "scout");
    const names = (await agent.listTools()).tools.map((t) => t.name);
    expect(names.some((n) => n.includes("firefly") || n.includes("fireflies"))).toBe(false);
  });

  it("serves them all again after a restart", async () => {
    await create("claude");
    const claude = await connect(`${server.url}/mcp/claude`);
    await call(claude, "remember", { topic: "peripheral/kept.md", content: "kept\n", summary: "Kept" });
    await claude.close();
    clients.length = 0;
    await server.close();

    server = await startServer({ home, port: 0 });
    expect(server.fireflies().map((f) => f.name)).toEqual(["firefly", "claude"]);
    const again = await connect(`${server.url}/mcp/claude`);
    expect((await call(again, "enlighten", { path: "peripheral/kept.md" })).text).toContain("kept");
  });
});
