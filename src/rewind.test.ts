import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { deleteMemory, initMemory, listFiles, memoryRoot, modifyMemory, moveMemory, trashDir, writeMemory } from "./memory.js";
import { KEPT, Rewind, RewindError, rewindDir } from "./rewind.js";
import { startServer, type RunningServer } from "./server.js";

let home: string;
let root: string;
let rewind: Rewind;
const read = (rel: string) => fs.readFileSync(path.join(root, ...rel.split("/")), "utf8");
const state = () => Object.fromEntries(listFiles(root).map((rel) => [rel, read(rel)]));

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-rewind-"));
  root = memoryRoot(home);
  initMemory(home);
  rewind = new Rewind(rewindDir(home), root, trashDir(home));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const write = (rel: string, content: string, summary?: string) =>
  rewind.keep("test", () => writeMemory(root, rel, content, summary), (r) => `write ${r.path}`);

describe("rewind", () => {
  it("puts an overwritten memory back as it was", () => {
    write("peripheral/a.md", "the long original", "a");
    write("peripheral/a.md", "cut down");
    const result = rewind.undo(1);
    expect(read("peripheral/a.md")).toBe("the long original");
    expect(result.restored).toEqual(["peripheral/a.md"]);
    expect(rewind.list()).toHaveLength(1);
  });

  it("takes a new memory away again, along with its link line and its new folder", () => {
    const before = state();
    write("peripheral/group/a.md", "x", "a");
    const result = rewind.undo(1);
    expect(state()).toEqual(before);
    expect(fs.existsSync(path.join(root, "peripheral", "group"))).toBe(false);
    expect(result.removed.sort()).toEqual(["peripheral/group/a.md", "peripheral/group/group.md"]);
    // Even that loses nothing: what a rewind takes away goes to the trash.
    expect(fs.readdirSync(trashDir(home)).some((name) => name.endsWith("__rewound__peripheral__group__a.md"))).toBe(true);
  });

  it("brings back a deleted memory and its index entry", () => {
    write("peripheral/a.md", "kept", "the a memory");
    const before = state();
    rewind.keep("test", () => deleteMemory(root, "peripheral/a.md", trashDir(home)), (r) => `delete ${r.path}`);
    expect(listFiles(root)).not.toContain("peripheral/a.md");
    rewind.undo(1);
    expect(state()).toEqual(before);
  });

  it("undoes a move, links and indexes included", () => {
    write("peripheral/a.md", "x", "a");
    write("peripheral/b.md", "see [[a]]", "b");
    const before = state();
    rewind.keep("test", () => moveMemory(root, "peripheral/a.md", "peripheral/group"), (r) => `move ${r.from}`);
    expect(listFiles(root)).toContain("peripheral/group/a.md");
    rewind.undo(1);
    expect(state()).toEqual(before);
  });

  it("takes back several changes at once, newest first, to the state before the oldest", () => {
    write("peripheral/a.md", "one", "a");
    const before = state();
    write("peripheral/a.md", "two");
    rewind.keep("test", () => modifyMemory(root, "peripheral/a.md", "three"), (r) => `modify ${r.path}`);
    write("peripheral/b.md", "new", "b");
    const result = rewind.undo(3);
    expect(result.undone.map((c) => c.what)).toEqual(["write peripheral/b.md", "modify peripheral/a.md", "write peripheral/a.md"]);
    expect(state()).toEqual(before);
  });

  it(`keeps only the last ${KEPT} changes`, () => {
    write("peripheral/a.md", "0", "a");
    for (let i = 1; i <= KEPT + 2; i++) write("peripheral/a.md", String(i));
    expect(rewind.list()).toHaveLength(KEPT);
    expect(fs.readdirSync(rewindDir(home))).toHaveLength(KEPT);
    rewind.undo(KEPT);
    expect(read("peripheral/a.md")).toBe("2");
    expect(() => rewind.undo(1)).toThrow(RewindError);
  });

  it("keeps nothing for a change that fails or changes nothing", () => {
    expect(() => write("../a.md", "x", "a")).toThrow(); // outside the memory
    write("peripheral/a.md", "x", "a");
    write("peripheral/a.md", "x");
    expect(rewind.list()).toHaveLength(1);
  });

  it("refuses more steps than it holds, and steps that are not a count", () => {
    write("peripheral/a.md", "x", "a");
    expect(() => rewind.undo(2)).toThrow(/Only 1 change/);
    expect(() => rewind.undo(0)).toThrow(RewindError);
    expect(() => rewind.stepsTo("nope")).toThrow(RewindError);
    expect(rewind.stepsTo(rewind.list()[0]!.id)).toBe(1);
  });
});

describe("rewind through the server", () => {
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
    return { text: (result.content as Array<{ text: string }>).map((c) => c.text).join("\n"), isError: Boolean(result.isError) };
  };

  it("lets an agent list its changes and take them back", async () => {
    expect((await call("rewind", {})).text).toContain("nothing to rewind");
    await call("write", { path: "peripheral/a.md", content: "the original", summary: "a" });
    await call("modify", { path: "peripheral/a.md", old_text: "the original", new_text: "a bad split" });
    await call("delete", { path: "peripheral/a.md" });

    const listed = (await call("rewind", {})).text;
    expect(listed).toMatch(/1\. .*test-agent .* delete peripheral\/a\.md/);
    expect(listed).toMatch(/2\. .*modify peripheral\/a\.md \(1 file: peripheral\/a\.md changed\)/);
    expect(listed).toMatch(/3\. .*write peripheral\/a\.md \(new\)/);

    const undone = await call("rewind", { steps: 2 });
    expect(undone.isError).toBe(false);
    expect(undone.text).toContain("Took back the last 2 changes");
    expect(read("peripheral/a.md")).toBe("the original");
    expect(read("peripheral/peripheral.md")).toContain("[[a]]");

    expect((await call("rewind", { steps: 4 })).isError).toBe(true);
    const events = server.sessions.events();
    expect(events.at(-1)).toMatchObject({ type: "rewind", steps: 2 });
    // The watcher knows these were firefly's own changes.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(server.sessions.events().some((e) => e.type === "external-edit")).toBe(false);
  });

  it("lets the map rewind to a change, and signs what the user changes", async () => {
    await call("write", { path: "peripheral/a.md", content: "one", summary: "a" });
    await fetch(`${server.url}/api/file`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "peripheral/a.md", content: "two" }),
    });
    await fetch(`${server.url}/api/file?path=peripheral/a.md`, { method: "DELETE" });

    const { kept, changes } = (await (await fetch(`${server.url}/api/rewind`)).json()) as any;
    expect(kept).toBe(KEPT);
    expect(changes.map((c: any) => [c.by, c.what])).toEqual([
      ["you (on the map)", "delete peripheral/a.md"],
      ["you (on the map)", "modify peripheral/a.md"],
      [expect.stringContaining("test-agent"), "write peripheral/a.md (new)"],
    ]);

    const res = await fetch(`${server.url}/api/rewind`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: changes[1].id }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).undone).toBe(2);
    expect(read("peripheral/a.md")).toBe("one");
    expect(server.sessions.events().at(-1)).toMatchObject({ type: "rewind", actor: "user", steps: 2 });

    const gone = await fetch(`${server.url}/api/rewind`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: changes[0].id }),
    });
    expect(gone.status).toBe(404);
  });
});
