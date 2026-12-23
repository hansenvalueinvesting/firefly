import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { buildGraph } from "./graph.js";
import { deleteFolder, deleteMemory, initMemory, listFiles, memoryRoot, modifyMemory, moveMemory, rewindDir, stampOf, writeMemory } from "./memory.js";
import { Rewind, RewindError } from "./rewind.js";
import { fromRow } from "./sessions.js";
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
  rewind = new Rewind(rewindDir(home), root);
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const write = (rel: string, content: string, summary?: string) =>
  rewind.keep("test", () => writeMemory(root, rel, content, summary), (r) => `write ${r.path}`);

/** Undo the change `back` places from the newest in the list. */
const undo = (back = 0) => rewind.undo(rewind.list()[back]!.id, "you");
const redo = (back = 0) => rewind.undo(rewind.list()[back]!.undoneBy, "you");
const remove = (rel: string) => rewind.keep("test", () => deleteMemory(root, rel), (r) => `delete ${r.path}`);

describe("rewind", () => {
  it("puts an overwritten memory back as it was, and redo brings the change back", () => {
    write("peripheral/a.md", "the long original", "a");
    write("peripheral/a.md", "cut down");
    expect(undo().restored).toEqual(["peripheral/a.md"]);
    expect(read("peripheral/a.md")).toBe("the long original");
    expect(rewind.list().map((c) => Boolean(c.undoneBy))).toEqual([true, false]);
    expect(() => undo()).toThrow(/already undone/);
    redo();
    expect(read("peripheral/a.md")).toBe("cut down");
    expect(rewind.list().map((c) => Boolean(c.undoneBy))).toEqual([false, false]);
    // And round again.
    undo();
    redo();
    undo();
    expect(read("peripheral/a.md")).toBe("the long original");
    expect(rewind.list()).toHaveLength(2);
  });

  it("takes a new memory away again, along with its link line and its new folder", () => {
    const before = state();
    write("peripheral/group/a.md", "x", "a");
    const after = state();
    expect(undo().removed.sort()).toEqual(["peripheral/group/a.md", "peripheral/group/group.md"]);
    expect(state()).toEqual(before);
    expect(fs.existsSync(path.join(root, "peripheral", "group"))).toBe(false);
    redo();
    expect(state()).toEqual(after);
  });

  it("undoes one change and leaves every later one alone", () => {
    write("peripheral/a.md", "about a", "a");
    write("peripheral/b.md", "about b", "b");
    remove("peripheral/a.md");
    write("peripheral/c.md", "about c", "c");
    write("peripheral/b.md", "about b, changed");
    undo(2); // the delete
    expect(read("peripheral/a.md")).toBe("about a");
    expect(read("peripheral/b.md")).toBe("about b, changed");
    expect(read("peripheral/c.md")).toBe("about c");
    for (const name of ["a", "b", "c"]) expect(read("peripheral/peripheral.md").split(`[[${name}]]`)).toHaveLength(2);
  });

  it("takes out what one change added to a memory and keeps what was added after it", () => {
    write("peripheral/a.md", "# A\n\nFirst.\n", "a");
    write("peripheral/a.md", "# A\n\nFirst.\n\nSecond.\n");
    write("peripheral/a.md", "# A\n\nFirst.\n\nSecond.\n\nThird.\n");
    undo(1);
    expect(read("peripheral/a.md")).toContain("First.");
    expect(read("peripheral/a.md")).not.toContain("Second.");
    expect(read("peripheral/a.md")).toContain("Third.");
  });

  it("does nothing, and names the later change, when the same words were changed again", () => {
    write("peripheral/a.md", "one", "a");
    write("peripheral/a.md", "two");
    rewind.keep("test", () => modifyMemory(root, "peripheral/a.md", "three"), (r) => `modify ${r.path}`);
    expect(() => undo(1)).toThrow(/Undo the later change first: "modify peripheral\/a\.md"/);
    expect(read("peripheral/a.md")).toBe("three");
    undo();
    undo(1);
    expect(read("peripheral/a.md")).toBe("one");
  });

  it("does not take away a memory that was added to since", () => {
    write("peripheral/a.md", "one", "a");
    write("peripheral/a.md", "one\ntwo");
    expect(() => undo(1)).toThrow(/was changed since/);
    expect(read("peripheral/a.md")).toBe("one\ntwo");
  });

  it("keeps a folder that holds something else by now", () => {
    write("peripheral/group/a.md", "x", "a");
    write("peripheral/group/b.md", "y", "b");
    undo(1);
    expect(listFiles(root)).toEqual(["CORE.md", "peripheral/group/b.md", "peripheral/group/group.md", "peripheral/peripheral.md"]);
    expect(read("peripheral/group/group.md")).not.toContain("[[a]]");
    expect(read("peripheral/group/group.md")).toContain("[[b]]");
    expect(read("peripheral/peripheral.md")).toContain("[[group]]");
    expect(buildGraph(root).broken).toEqual([]);
  });

  it("brings a deleted folder back beside one begun again under its name", () => {
    write("peripheral/group/a.md", "x", "a");
    rewind.keep("test", () => deleteFolder(root, "peripheral/group"), () => "delete folder");
    write("peripheral/group/b.md", "y", "b");
    undo(1);
    expect(read("peripheral/group/group.md")).toContain("[[a]]");
    expect(read("peripheral/group/group.md")).toContain("[[b]]");
    expect(read("peripheral/peripheral.md").match(/\[\[group\]\]/g)).toHaveLength(1);
  });

  it("lists a folder once when it was deleted and begun again", () => {
    write("peripheral/group/a.md", "x", "a");
    rewind.keep("test", () => deleteFolder(root, "peripheral/group"), () => "delete folder");
    write("peripheral/z.md", "z", "z");
    write("peripheral/group/b.md", "y", "b");
    undo(2);
    expect(read("peripheral/peripheral.md").match(/\[\[group\]\]/g)).toHaveLength(1);
  });

  it("does not bring a memory back into a folder that is gone", () => {
    write("peripheral/group/a.md", "x", "a");
    write("peripheral/group/b.md", "y", "b");
    remove("peripheral/group/a.md");
    rewind.keep("test", () => deleteFolder(root, "peripheral/group"), () => "delete folder peripheral/group");
    expect(() => undo(1)).toThrow(/delete folder peripheral\/group/);
    undo();
    undo(1);
    expect(read("peripheral/group/a.md")).toBe("x");
  });

  it("does not bring a folder back when the one above it is gone", () => {
    write("peripheral/group/a.md", "x", "a");
    write("peripheral/group/inner/b.md", "y", "b");
    rewind.keep("test", () => deleteFolder(root, "peripheral/group/inner"), () => "delete folder peripheral/group/inner");
    rewind.keep("test", () => deleteFolder(root, "peripheral/group"), () => "delete folder peripheral/group");
    expect(() => undo(1)).toThrow(/Undo the later change first: "delete folder peripheral\/group"/);
  });

  it("undoes a move, links and indexes included", () => {
    write("peripheral/a.md", "x", "a");
    write("peripheral/b.md", "see [[a]]", "b");
    const before = state();
    rewind.keep("test", () => moveMemory(root, "peripheral/a.md", "peripheral/group"), (r) => `move ${r.from}`);
    expect(listFiles(root)).toContain("peripheral/group/a.md");
    undo();
    expect(state()).toEqual(before);
  });

  it("undoes a change kept by an older version, without the copy from after it", () => {
    write("peripheral/a.md", "one\n\nx", "a");
    write("peripheral/a.md", "two\n\nx");
    write("peripheral/a.md", "two\n\ny");
    for (const c of rewind.list()) fs.rmSync(path.join(rewindDir(home), c.id, "after"), { recursive: true });
    undo(1);
    expect(read("peripheral/a.md")).toBe("one\n\ny");
  });

  it("keeps a change made during a dream out of the dream", () => {
    write("peripheral/a.md", "a", "a");
    const before = new Map(Object.entries(state()));
    const started = new Date().toISOString();
    write("peripheral/b.md", "b", "b");
    writeMemory(root, "peripheral/a.md", "a, dreamed");
    rewind.catchUp(before, started);
    rewind.record(before, "test", "dream (1 change)");
    expect(rewind.list()[0]!.files).toEqual([{ path: "peripheral/a.md", was: "changed" }]);
  });

  it("keeps every change of the last 14 days, however many, and none from before", () => {
    for (let i = 0; i <= 20; i++) write("peripheral/a.md", String(i), "a");
    expect(rewind.list()).toHaveLength(21);
    // The oldest two become 13 and 15 days old.
    const [first, second] = rewind.list().slice(-2).reverse();
    const age = (id: string, days: number) => {
      const to = stampOf(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
      fs.renameSync(path.join(rewindDir(home), id), path.join(rewindDir(home), to));
    };
    age(first!.id, 15);
    age(second!.id, 13);
    expect(rewind.list()).toHaveLength(20);
    expect(() => rewind.undo(first!.id, "you")).toThrow(/kept for 14 days/);
  });

  it("undoes a delete it could not keep a copy of", () => {
    write("peripheral/a.md", "kept", "the a memory");
    const before = state();
    fs.rmSync(rewindDir(home), { recursive: true });
    fs.writeFileSync(rewindDir(home), "in the way");
    expect(() => rewind.keep("test", () => deleteMemory(root, "peripheral/a.md"), () => "delete")).toThrow(/Nothing was changed/);
    expect(state()).toEqual(before);
  });

  it("keeps nothing for a change that fails or changes nothing", () => {
    expect(() => write("../a.md", "x", "a")).toThrow(); // outside the memory
    write("peripheral/a.md", "x", "a");
    write("peripheral/a.md", "x");
    expect(rewind.list()).toHaveLength(1);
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

  it("does not take a delete that is rewound at once, and the rewind undone, for edits made outside", async () => {
    // Enough files that word of the delete is still arriving when they are put back.
    await call("remember", { topic: "peripheral/group/m0.md", content: "text 0", summary: "m0" });
    for (let i = 1; i < 150; i++) fs.writeFileSync(path.join(root, "peripheral", "group", `m${i}.md`), `text ${i}`);
    await new Promise((r) => setTimeout(r, 600));
    const outside = () => server.sessions.events().filter((e) => e.type === "external-edit").length;
    const before = outside();
    await fetch(`${server.url}/api/folder?path=peripheral/group`, { method: "DELETE" });
    for (let i = 0; i < 3; i++) {
      const { changes } = (await (await fetch(`${server.url}/api/rewind`)).json()) as any;
      await fetch(`${server.url}/api/rewind`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: changes[0].undoneBy ?? changes[0].id }),
      });
    }
    expect(read("peripheral/group/m1.md")).toContain("text 1");
    await new Promise((r) => setTimeout(r, 900));
    expect(outside()).toBe(before);
  });

  it("undoes a remember and a forget, named as in the activity log", async () => {
    await call("remember", { topic: "peripheral/plan.md", content: "# Plan\n\n- The launch is in May.\n- The colour is green." });
    await call("remember", { topic: "peripheral/plan.md", content: "- The venue is the town hall." });
    await call("forget", { what: "the launch is in May" });
    const list = async () => ((await (await fetch(`${server.url}/api/rewind`)).json()) as any).changes;
    const post = (id: string) =>
      fetch(`${server.url}/api/rewind`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) });
    const changes = await list();
    expect(changes.map((c: any) => c.what)).toEqual([
      "forget peripheral/plan.md (one part)",
      "remember peripheral/plan.md (added to)",
      "remember peripheral/plan.md (new)",
    ]);
    expect(changes[0].text).toBe("- The launch is in May.");
    // The middle one alone: what was forgotten stays forgotten.
    expect((await post(changes[1].id)).status).toBe(200);
    expect(read("peripheral/plan.md")).toContain("green");
    expect(read("peripheral/plan.md")).not.toContain("town hall");
    expect(read("peripheral/plan.md")).not.toContain("May");
    await post(changes[0].id);
    expect(read("peripheral/plan.md")).toContain("May");
    expect(read("peripheral/plan.md")).not.toContain("town hall");
    await post((await list())[1].undoneBy);
    expect(read("peripheral/plan.md")).toContain("town hall");
    expect(server.sessions.events().at(-1)!.text).toBe("redo: remember peripheral/plan.md (added to)");
    // It reads the same after a restart.
    const log = fs.readFileSync(path.join(home, "activity-log.md"), "utf8").trim().split("\n").at(-1)!;
    expect(fromRow(log)).toMatchObject({ type: "rewind", steps: 1, text: "redo: remember peripheral/plan.md (added to)" });
  });

  it("lets the map undo a change, and signs what the user changes", async () => {
    await call("remember", { topic: "peripheral/a.md", content: "one", summary: "a" });
    await fetch(`${server.url}/api/file`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "peripheral/a.md", content: "two" }),
    });
    await fetch(`${server.url}/api/file?path=peripheral/a.md`, { method: "DELETE" });

    const { days, total, changes } = (await (await fetch(`${server.url}/api/rewind`)).json()) as any;
    expect([days, total]).toEqual([14, 3]);
    expect(((await (await fetch(`${server.url}/api/rewind?limit=1`)).json()) as any).changes).toHaveLength(1);
    expect(changes.map((c: any) => [c.by, c.what])).toEqual([
      ["you (on the map)", "delete peripheral/a.md"],
      ["you (on the map)", "edit peripheral/a.md"],
      [expect.stringContaining("test-agent"), "remember peripheral/a.md (new)"],
    ]);
    expect(changes[2].text).toBe("one");

    const res = await fetch(`${server.url}/api/rewind`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: changes[0].id }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).undone).toBe(changes[0].id);
    expect(read("peripheral/a.md")).toBe("two");
    expect(server.sessions.events().at(-1)).toMatchObject({ type: "rewind", actor: "user", steps: 1, text: "undo: delete peripheral/a.md" });

    const gone = await fetch(`${server.url}/api/rewind`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "2026-01-01T00-00-00-000Z" }),
    });
    expect(gone.status).toBe(404);
  });
});
