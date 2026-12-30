import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { initMemory, memoryRoot, writeMemory } from "./memory.js";
import type { Embedder } from "./search.js";
import { startServer, type RunningServer } from "./server.js";

// Meaning by word groups: texts sharing a group are close.
const GROUPS = [["deploy", "deploys", "release"], ["dreamer", "dream"], ["sushi", "food"], ["may"]];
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

let home: string;
let root: string;
let server: RunningServer;
let client: Client;
beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-close-"));
  initMemory(home);
  root = memoryRoot(home);
  writeMemory(root, "peripheral/deploys.md", "# Deploys\n\nDeploys go out on Tuesdays (Sam, 2026-01-05).\n", "deploys");
  server = await startServer({ home, port: 0, semantic: async () => fake });
  client = new Client({ name: "t", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl)));
});
afterEach(async () => {
  await client.close();
  await server.close();
  fs.rmSync(home, { recursive: true, force: true });
});
const call = async (args: Record<string, unknown>) => {
  const r = await client.callTool({ name: "remember", arguments: args });
  return { text: (r.content as Array<{ text: string }>).map((c) => c.text).join("\n"), isError: Boolean(r.isError) };
};
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

describe("remember: close memories first", () => {
  it("shows close memories and saves nothing until the agent chooses", async () => {
    const r = await call({ topic: "deploy day", content: "From March deploys move to Thursdays (Sam, 2026-02-20)." });
    expect(r.text).toContain("Not saved yet. Here is a currently saved memory that may be relevant:");
    expect(r.text).toContain("=== peripheral/deploys.md\n# Deploys\n\nDeploys go out on Tuesdays");
    expect(r.text).toContain('"replace", with "to"');
    expect(read("peripheral/deploys.md")).not.toContain("Thursdays");
  });

  it("replace keeps the heading and puts the new text in place", async () => {
    const r = await call({ topic: "deploy day", content: "Deploys go out on Thursdays from March (Sam, 2026-02-20).", choice: "replace", to: "peripheral/deploys.md" });
    expect(r.text).toBe("remembered at peripheral/deploys.md, in place of what it said before");
    expect(read("peripheral/deploys.md")).toBe("# Deploys\n\nDeploys go out on Thursdays from March (Sam, 2026-02-20).\n");
  });

  it("add, repeat and new", async () => {
    expect((await call({ topic: "deploy day", content: "Hotfixes can deploy any day.", choice: "add", to: "peripheral/deploys.md" })).text).toBe("remembered at peripheral/deploys.md");
    expect(read("peripheral/deploys.md")).toContain("Hotfixes can deploy any day.");
    expect((await call({ topic: "deploy day", content: "Deploys go out on Tuesdays.", choice: "repeat" })).text).toBe("Already saved, so nothing was saved.");
    const made = await call({ topic: "deploy freeze", content: "No deploys from 20 December to 2 January.", choice: "new" });
    expect(made.text).toBe("remembered at peripheral/deploy-freeze.md");
    expect(read("peripheral/deploy-freeze.md")).toBe("# Deploy freeze\n\nNo deploys from 20 December to 2 January.\n");
    expect((await call({ topic: "x", content: "y", choice: "add" })).isError).toBe(true);
  });

  it("does not add to a memory that only holds the topic's words", async () => {
    writeMemory(root, "peripheral/outings/dinner.md", "# Dinner\n\nSushi dinner with Greta before her birthday.\n", "dinner");
    const r = await call({ topic: "Greta birthday", content: "It is on 3 May." });
    // A memory of its own, beside the one the words led to.
    expect(r.text).toBe("remembered at peripheral/outings/greta-birthday.md");
    expect(read("peripheral/outings/dinner.md")).not.toContain("3 May");
  });

  it("adds to a memory named for the topic, wherever it is", async () => {
    writeMemory(root, "peripheral/people/greta-birthday.md", "# Greta birthday\n\nShe would like sushi.\n", "birthday");
    const r = await call({ topic: "greta birthday", content: "It is on 3 May." });
    expect(r.text).toBe("remembered at peripheral/people/greta-birthday.md");
    expect(read("peripheral/people/greta-birthday.md")).toContain("It is on 3 May.");
  });

  it("saves straight away when nothing saved is close", async () => {
    const r = await call({ topic: "favourite food", content: "Sushi, salmon nigiri above all." });
    expect(r.text).toBe("remembered at peripheral/favourite-food.md");
  });
});
