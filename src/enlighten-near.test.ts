import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { initMemory, memoryRoot, writeMemory } from "./memory.js";
import { MOST_SHOWN, nearOf, type Embedder } from "./search.js";
import { startServer, type RunningServer } from "./server.js";

const hit = (name: string, score: number) => ({ path: `peripheral/${name}.md`, score, piece: `${name}\nAbout ${name}.` });

describe("nearOf", () => {
  it("keeps memories at least half as close as the closest, without the one found", () => {
    const hits = [hit("a", 0.8), hit("b", 0.5), hit("c", 0.4), hit("d", 0.39)];
    expect(nearOf(hits, "peripheral/a.md")).toEqual([
      { path: "peripheral/b.md", piece: "About b." },
      { path: "peripheral/c.md", piece: "About c." },
    ]);
    // Measured from the closest in meaning, also when words found another.
    expect(nearOf(hits, "peripheral/c.md").map((n) => n.path)).toEqual(["peripheral/a.md", "peripheral/b.md"]);
  });
  it("shows no more than MOST_SHOWN with the one found, and never core or a folder's own memory", () => {
    const many = Array.from({ length: 20 }, (_, i) => hit(`m${i}`, 0.6));
    expect(nearOf(many, "peripheral/m0.md")).toHaveLength(MOST_SHOWN - 1);
    expect(nearOf([{ ...hit("x", 0.9), path: "CORE.md" }, { ...hit("home", 0.8), path: "peripheral/home/home.md" }, hit("a", 0.3)], "peripheral/z.md").map((n) => n.path)).toEqual(["peripheral/a.md"]);
    expect(nearOf([], "peripheral/a.md")).toEqual([]);
  });
});

// Meaning by word groups: texts sharing a group are close.
const GROUPS = [["kitchen", "toaster", "espresso"], ["sushi", "food"]];
const fake: Embedder = {
  model: "fake",
  async embed(texts: string[]) {
    return texts.map((text) => {
      const v = new Float32Array(GROUPS.length + 1);
      for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) {
        const at = GROUPS.findIndex((g) => g.includes(w));
        if (at !== -1) v[at] += 1;
      }
      v[GROUPS.length] = 0.1;
      const n = Math.hypot(...v);
      return v.map((x) => x / n);
    });
  },
} as Embedder;

describe("enlighten: others that came close", () => {
  let home: string;
  let server: RunningServer;
  let client: Client;
  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-near-"));
    initMemory(home);
    const root = memoryRoot(home);
    const filler = Array.from({ length: 90 }, (_, i) => `word${i}`).join(" ");
    writeMemory(root, "peripheral/kitchen.md", "# Kitchen\n\nThe kitchen toaster was fixed.\n", "kitchen");
    writeMemory(root, "peripheral/machine.md", `# Machine\n\nBought in May.\n\n${filler}.\n\nThe espresso one was replaced.\n`, "machine");
    writeMemory(root, "peripheral/lunch.md", "# Lunch\n\nSushi is the usual food.\n", "lunch");
    server = await startServer({ home, port: 0, semantic: async () => fake });
    client = new Client({ name: "t", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
  });
  afterEach(async () => {
    await client.close();
    await server.close();
    fs.rmSync(home, { recursive: true, force: true });
  });
  it("shows how a close memory opens and the piece that matched, and leaves out what is not close", async () => {
    const r = await client.callTool({ name: "enlighten", arguments: { path: "kitchen things replaced or fixed" } });
    const text = (r.content as Array<{ text: string }>).map((c) => c.text).join("\n");
    expect(text).toContain("Memory: peripheral/kitchen.md");
    const near = text.split("Also close, in part.")[1]!;
    expect(near).toContain("peripheral/machine.md");
    expect(near).toContain("Bought in May.");
    expect(near).toContain("The espresso one was replaced.");
    expect(near).not.toContain("word5 ");
    expect(near).not.toContain("lunch");
  });
});
