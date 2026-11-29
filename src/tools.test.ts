import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { buildGraph } from "./graph.js";
import {
  MemoryInputError,
  MemoryNotFoundError,
  MemoryPathError,
  initMemory,
  linkMemory,
  listFiles,
  memoryRoot,
  readMemory,
  writeMemory,
} from "./memory.js";
import { startServer, type RunningServer } from "./server.js";

let home: string;
let root: string;
const read = (rel: string) => fs.readFileSync(path.join(root, ...rel.split("/")), "utf8");

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-test-"));
  root = memoryRoot(home);
  initMemory(home);
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("enlighten (read)", () => {
  it("reads a file, and a folder as its INDEX.md", () => {
    expect(readMemory(root, "CORE.md").content).toContain("# Core");
    expect(readMemory(root, "peripheral")).toMatchObject({ path: "peripheral/INDEX.md" });
    expect(readMemory(root, "").path).toBe("INDEX.md");
  });

  it("lists the nearest valid paths when the file does not exist", () => {
    writeMemory(root, "peripheral/auth-system.md", "x", "login");
    try {
      readMemory(root, "peripheral/auth-sytem.md");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(MemoryNotFoundError);
      expect((err as MemoryNotFoundError).suggestions[0]).toBe("peripheral/auth-system.md");
      expect((err as Error).message).toContain("Nearest paths");
    }
  });
});

describe("write", () => {
  it("creates a file and adds its summary to the parent INDEX", () => {
    const result = writeMemory(root, "peripheral/auth-system.md", "# Auth\n", "How login works");
    expect(result.created).toBe(true);
    expect(result.indexLines).toEqual([
      { index: "peripheral/INDEX.md", line: "- [[auth-system]] — How login works" },
    ]);
    expect(read("peripheral/INDEX.md")).toBe("# Peripheral\n\n- [[auth-system]] — How login works\n");
  });

  it("requires a summary for a new file but not for an update", () => {
    expect(() => writeMemory(root, "peripheral/x.md", "x")).toThrow(MemoryInputError);
    expect(() => writeMemory(root, "peripheral/x.md", "x", "   ")).toThrow(MemoryInputError);
    expect(listFiles(root)).not.toContain("peripheral/x.md");

    writeMemory(root, "peripheral/x.md", "one", "A thing");
    const update = writeMemory(root, "peripheral/x.md", "two");
    expect(update).toMatchObject({ created: false, indexLines: [], content: "two" });
    expect(read("peripheral/INDEX.md").match(/\[\[x\]\]/g)).toHaveLength(1);
  });

  it("does not add a second index line when the INDEX already links the file", () => {
    fs.writeFileSync(path.join(root, "peripheral/INDEX.md"), "# Peripheral\n\n- [[notes]] — mine\n");
    const result = writeMemory(root, "peripheral/notes.md", "n", "Some notes");
    expect(result.indexLines).toEqual([]);
  });

  it("creates missing folders with an INDEX.md and links them from the parent", () => {
    const result = writeMemory(root, "peripheral/events/2026-launch.md", "Launched.", "The 2026 launch");
    expect(read("peripheral/events/INDEX.md")).toBe("# Events\n\n- [[2026-launch]] — The 2026 launch\n");
    expect(read("peripheral/INDEX.md")).toContain("- [[events]] — The 2026 launch (folder)");
    expect(result.indexLines.map((l) => l.index)).toEqual(["peripheral/INDEX.md", "peripheral/events/INDEX.md"]);

    const graph = buildGraph(root);
    expect(graph.broken).toEqual([]);
    expect(graph.nodes.some((n) => n.missing)).toBe(false);
  });

  it("uses a path in the index line when the file name is not unique", () => {
    writeMemory(root, "peripheral/events/launch.md", "a", "Launch event");
    const result = writeMemory(root, "peripheral/archive/launch.md", "b", "Old launch");
    expect(result.indexLines.at(-1)).toEqual({
      index: "peripheral/archive/INDEX.md",
      line: "- [[archive/launch]] — Old launch",
    });
  });

  it("overwrites CORE.md without touching the index", () => {
    const result = writeMemory(root, "CORE.md", "# Core\n\n- Hansen prefers TypeScript\n");
    expect(result).toMatchObject({ created: false, indexLines: [] });
  });

  it("rejects unsafe and non-markdown paths", () => {
    expect(() => writeMemory(root, "../evil.md", "x", "s")).toThrow(MemoryPathError);
    expect(() => writeMemory(root, "peripheral/x.txt", "x", "s")).toThrow(MemoryPathError);
    expect(() => writeMemory(root, "peripheral", "x", "s")).toThrow(MemoryPathError);
  });
});

describe("link", () => {
  beforeEach(() => {
    writeMemory(root, "peripheral/auth-system.md", "# Auth\n\nLogin details.\n", "login");
    writeMemory(root, "peripheral/project-alpha.md", "# Alpha\n", "main app");
    writeMemory(root, "peripheral/events/2026-launch.md", "Launched.", "launch");
  });

  it("creates a Related heading and adds the link", () => {
    const result = linkMemory(root, "peripheral/auth-system.md", "peripheral/project-alpha.md");
    expect(result.added).toBe(true);
    expect(read("peripheral/auth-system.md")).toBe(
      "# Auth\n\nLogin details.\n\n## Related\n\n- [[project-alpha]]\n",
    );
  });

  it("adds to an existing Related section and skips duplicates", () => {
    linkMemory(root, "peripheral/auth-system.md", "peripheral/project-alpha.md");
    linkMemory(root, "peripheral/auth-system.md", "peripheral/events/2026-launch.md");
    const again = linkMemory(root, "peripheral/auth-system.md", "peripheral/project-alpha.md");
    expect(again.added).toBe(false);
    expect(read("peripheral/auth-system.md")).toBe(
      "# Auth\n\nLogin details.\n\n## Related\n\n- [[project-alpha]]\n- [[2026-launch]]\n",
    );
  });

  it("keeps sections that come after Related", () => {
    fs.writeFileSync(
      path.join(root, "peripheral/project-alpha.md"),
      "# Alpha\n\n## Related\n\n- [[auth-system]]\n\n## Notes\n\nText.\n",
    );
    linkMemory(root, "peripheral/project-alpha.md", "peripheral/events");
    expect(read("peripheral/project-alpha.md")).toBe(
      "# Alpha\n\n## Related\n\n- [[auth-system]]\n- [[events]]\n\n## Notes\n\nText.\n",
    );
  });

  it("shows up as a reference edge on the graph", () => {
    linkMemory(root, "peripheral/auth-system.md", "peripheral/project-alpha.md");
    expect(buildGraph(root).edges).toContainEqual({
      source: "peripheral/auth-system.md",
      target: "peripheral/project-alpha.md",
      type: "reference",
    });
  });

  it("rejects missing files and self links", () => {
    expect(() => linkMemory(root, "peripheral/auth-system.md", "peripheral/nope.md")).toThrow(MemoryNotFoundError);
    expect(() => linkMemory(root, "CORE.md", "CORE.md")).toThrow(MemoryInputError);
  });
});

describe("MCP server", () => {
  let server: RunningServer;
  let client: Client;

  beforeEach(async () => {
    server = await startServer({ home, port: 0 });
    client = new Client({ name: "test-agent", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
  });
  afterEach(async () => {
    await client.close();
    await server.close();
  });

  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as Array<{ type: string; text: string }>;
    return { text: content.map((c) => c.text).join("\n"), isError: Boolean(result.isError) };
  };

  it("sends the protocol as instructions and exposes exactly three tools", async () => {
    expect(client.getInstructions()).toContain('enlighten("INDEX.md"), then enlighten("CORE.md")');
    expect(client.getInstructions()).not.toContain("name: firefly");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["enlighten", "link", "write"]);
  });

  it("runs a full session: enlighten, write, link, enlighten", async () => {
    expect((await call("enlighten", { path: "INDEX.md" })).text).toContain("[[peripheral]]");
    expect((await call("enlighten", { path: "CORE.md" })).text).toContain("# Core");

    const written = await call("write", {
      path: "peripheral/auth-system.md",
      content: "# Auth\n\nSessions expire after 24h.\n",
      summary: "How login works",
    });
    expect(written.isError).toBe(false);
    expect(written.text).toContain("Added to peripheral/INDEX.md: - [[auth-system]] — How login works");

    expect((await call("link", { from: "CORE.md", to: "peripheral/auth-system.md" })).text).toContain("Linked");
    expect((await call("enlighten", { path: "peripheral" })).text).toContain("[[auth-system]]");
    expect((await call("enlighten", { path: "CORE.md" })).text).toContain("## Related\n\n- [[auth-system]]");
  });

  it("returns tool errors, not crashes, for bad input", async () => {
    const escape = await call("enlighten", { path: "../../etc/passwd" });
    expect(escape.isError).toBe(true);
    expect(escape.text).toContain("inside the memory folder");

    const missing = await call("enlighten", { path: "peripheral/nope.md" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("Nearest paths");

    const noSummary = await call("write", { path: "peripheral/new.md", content: "x" });
    expect(noSummary.isError).toBe(true);
    expect(noSummary.text).toContain("one-line summary");
  });

  it("serves a memory to the reader with its links resolved, without lighting it", async () => {
    await call("write", { path: "peripheral/a.md", content: "See [[CORE]] and [[ghost]].", summary: "a" });
    const res = await fetch(`${server.url}/api/file?path=${encodeURIComponent("peripheral/a.md")}`);
    expect(await res.json()).toEqual({
      path: "peripheral/a.md",
      content: "See [[CORE]] and [[ghost]].",
      links: { CORE: "CORE.md", ghost: null },
    });
    expect(server.sessions.events().some((e) => e.type === "enlighten")).toBe(false);

    expect((await fetch(`${server.url}/api/file?path=${encodeURIComponent("../../etc/passwd")}`)).status).toBe(404);
    expect((await fetch(`${server.url}/api/file?path=peripheral/nope.md`)).status).toBe(404);
  });

  it("describes how to connect an agent", async () => {
    const info = (await (await fetch(`${server.url}/api/connect`)).json()) as any;
    expect(info.mcpUrl).toBe(server.mcpUrl);
    expect(info.claudeCode.command).toBe(`claude mcp add --scope user --transport http firefly ${server.mcpUrl}`);
    expect(JSON.parse(info.json).mcpServers.firefly).toEqual({ type: "http", url: server.mcpUrl });
  });

  it("refuses requests from other websites and unknown sessions", async () => {
    const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x", version: "1" } } };
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };

    const foreign = await fetch(server.mcpUrl, { method: "POST", headers: { ...headers, origin: "https://evil.example" }, body: JSON.stringify(init) });
    expect(foreign.status).toBe(403);

    const stale = await fetch(server.mcpUrl, { method: "POST", headers: { ...headers, "mcp-session-id": "gone" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) });
    expect(stale.status).toBe(404);
  });
});
