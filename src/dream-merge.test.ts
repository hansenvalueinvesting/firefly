import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Dream } from "./dream.js";
import { initMemory, listFiles, memoryRoot, writeMemory } from "./memory.js";
import type { Rewind } from "./rewind.js";

let home: string;
let root: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-merge-"));
  root = memoryRoot(home);
  initMemory(home);
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const rewind = { record: () => {} } as unknown as Rewind;
const reaches = async () => true;
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

describe("dream: merge", () => {
  it("makes one memory at the first path, across folders, and points links there", async () => {
    writeMemory(root, "peripheral/jinx/dreamer.md", "# Jinx's dreamer\n\nBuilt on 2026-12-17 in dreaming-agent/.\n", "dreamer");
    writeMemory(root, "peripheral/agents/dreamer-schedule.md", "# Dreamer schedule\n\nDreams 20 minutes before each 5-hour reset.\n", "schedule");
    writeMemory(root, "peripheral/notes.md", "# Notes\n\nSee [[dreamer-schedule]] for when it runs.\n", "notes");
    const dream = new Dream(home, root, rewind);
    await dream.call(undefined, "t", () => {}, reaches);
    const reply = await dream.call(
      [{ do: "merge", paths: ["peripheral/jinx/dreamer.md", "peripheral/agents/dreamer-schedule.md"], content: "# Jinx's dreamer\n\nBuilt on 2026-12-17 in dreaming-agent/. Dreams 20 minutes before each 5-hour reset." }],
      "t",
      () => {},
      reaches,
    );
    expect(reply.text).not.toContain("Not done");
    expect(read("peripheral/jinx/dreamer.md")).toContain("Dreams 20 minutes before each 5-hour reset.");
    expect(listFiles(root)).not.toContain("peripheral/agents/dreamer-schedule.md");
    expect(read("peripheral/notes.md")).toContain("See [[dreamer]] for when it runs.");
    expect(read("peripheral/agents/agents.md")).not.toContain("dreamer-schedule");
    expect(fs.readdirSync(path.join(home, "trash")).some((f) => f.includes("dreamer-schedule"))).toBe(true);
  });

  it("refuses a merge that loses a detail", async () => {
    writeMemory(root, "peripheral/a.md", "# A\n\nRuns at 03:30.\n", "a");
    writeMemory(root, "peripheral/b.md", "# B\n\nUses opus.\n", "b");
    const dream = new Dream(home, root, rewind);
    await dream.call(undefined, "t", () => {}, reaches);
    const reply = await dream.call([{ do: "merge", paths: ["peripheral/a.md", "peripheral/b.md"], content: "# A\n\nUses opus." }], "t", () => {}, reaches);
    expect(reply.text).toContain("Not done");
    expect(listFiles(root)).toContain("peripheral/b.md");
  });
});
