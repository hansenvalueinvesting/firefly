import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initMemory, memoryRoot, writeMemory } from "./memory.js";
import { MOST_LISTED, searchList } from "./search.js";
import { startServer, type RunningServer } from "./server.js";

let home: string;
let root: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-list-"));
  initMemory(home);
  root = memoryRoot(home);
  writeMemory(root, "peripheral/garden/greenhouse-roof-plan.md", "# Greenhouse roof plan\n\nWhich panes go where.\n");
  writeMemory(root, "peripheral/garden/opening-notes.md", "# Opening notes\n\nThe greenhouse opened in May.\n");
  writeMemory(root, "peripheral/home/wifi.md", "The password is on the fridge.\n");
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const paths = async (query: string) => (await searchList(root, query)).map((r) => r.path);

describe("searchList", () => {
  it("gives each memory's name and path, a name that matches first", async () => {
    const found = await searchList(root, "greenhouse");
    expect(found[0]).toEqual({ path: "peripheral/garden/greenhouse-roof-plan.md", title: "Greenhouse roof plan" });
    expect(found.map((r) => r.path)).toContain("peripheral/garden/opening-notes.md");
    expect(found.map((r) => r.path)).not.toContain("peripheral/home/wifi.md");
  });
  it("finds a name from half a word", async () => {
    expect(await paths("gre")).toContain("peripheral/garden/greenhouse-roof-plan.md");
    expect((await paths("roof gre"))[0]).toBe("peripheral/garden/greenhouse-roof-plan.md");
  });
  it("uses the file name when there is no heading, and finds core", async () => {
    expect(await searchList(root, "wifi")).toContainEqual({ path: "peripheral/home/wifi.md", title: "wifi" });
    expect(await paths("core")).toContain("CORE.md");
  });
  it("gives nothing for no words or no match, and never more than the most", async () => {
    expect(await searchList(root, "  ?! ")).toEqual([]);
    expect(await searchList(root, "zebra")).toEqual([]);
    for (let i = 0; i < MOST_LISTED + 5; i++) writeMemory(root, `peripheral/many/note-${i}.md`, `# Note ${i}\n`);
    expect(await searchList(root, "note")).toHaveLength(MOST_LISTED);
  });
});

describe("GET /api/search", () => {
  let server: RunningServer;
  beforeEach(async () => {
    server = await startServer({ home, port: 0 });
  });
  afterEach(() => server.close());
  const get = async (url: string) => (await (await fetch(`${server.url}${url}`)).json()) as any;

  it("answers without adding to the activity log", async () => {
    const before = (await get("/api/events")).events.length;
    expect((await get("/api/search?q=gre")).results[0].title).toBe("Greenhouse roof plan");
    expect((await get("/api/search")).results).toEqual([]);
    expect((await get("/api/events")).events).toHaveLength(before);
  });
});
