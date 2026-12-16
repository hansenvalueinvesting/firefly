import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findConnections, namesIn, whyOf } from "./connections.js";
import type { FireflyEvent } from "./sessions.js";

let root: string;
const put = (file: string, content: string) => {
  const abs = path.join(root, ...file.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
};
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-connections-"));
  put("CORE.md", "# Core\n");
  put("peripheral/peripheral.md", "# Peripheral\n");
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const kinds = (all: ReturnType<typeof findConnections>, a: string, b: string) => all.get(a)?.find((c) => c.path === b)?.kinds;

describe("connections", () => {
  it("finds names: codes, and capitals in the middle of a sentence", () => {
    expect([...namesIn("# Heading Words\nWe met Dana at Kirklees. Then the CW-900 shipped on 2026-12-01, version 0.5.9.")].sort()).toEqual([
      "cw-900",
      "dana",
      "kirklees",
    ]);
  });

  it("connects a written link, a mention and a shared name, both ways", () => {
    put("peripheral/office-move.md", "# Office move\nThe move is in March. See [[budget]].\n");
    put("peripheral/budget.md", "# Budget\nThe budget is set by Priya.\n");
    put("peripheral/weekly.md", "# Weekly, 2026-02-19\nWe talked about the office move. Later Priya raised parking.\n");
    put("peripheral/notes.md", "# Notes\nNothing here names anything.\n");
    const all = findConnections(root);
    expect(kinds(all, "peripheral/office-move.md", "peripheral/budget.md")).toEqual(["link"]);
    expect(kinds(all, "peripheral/budget.md", "peripheral/office-move.md")).toEqual(["link"]);
    // The weekly note names the office move's title.
    const mention = all.get("peripheral/weekly.md")!.find((c) => c.path === "peripheral/office-move.md")!;
    expect(mention.kinds).toEqual(["mention"]);
    expect(whyOf(mention)).toBe('names "office move"');
    // Priya is named in two memories and is the title of neither.
    const name = all.get("peripheral/weekly.md")!.find((c) => c.path === "peripheral/budget.md")!;
    expect(name.kinds).toEqual(["name"]);
    expect(whyOf(name)).toBe('both name "priya"');
    // A one-word title that is an ordinary word connects nothing.
    expect(all.get("peripheral/notes.md")).toBeUndefined();
  });

  it("sends a shared name to the memory that is about it, and drops a name held by many", () => {
    put("peripheral/kirklees.md", "# Kirklees pilot\nThe pilot runs to June.\n");
    put("peripheral/a.md", "# A\nWe sent probes to Kirklees and wrote to Acme.\n");
    put("peripheral/b.md", "# B\nThe invoice for Kirklees is late, and Acme knows.\n");
    for (const n of ["c", "d", "e", "f"]) put(`peripheral/${n}.md`, `# ${n.toUpperCase()}\nA note that names Acme too.\n`);
    const all = findConnections(root);
    expect(kinds(all, "peripheral/a.md", "peripheral/kirklees.md")).toEqual(["mention", "name"]);
    expect(kinds(all, "peripheral/b.md", "peripheral/kirklees.md")).toEqual(["mention", "name"]);
    // a and b both name Kirklees, but each connects to the memory about it, not to each other; Acme is in six.
    expect(kinds(all, "peripheral/a.md", "peripheral/b.md")).toBeUndefined();
  });

  it("connects what was saved together, and what is read together in three sessions", () => {
    for (const n of ["a", "b", "c", "old"]) put(`peripheral/${n}.md`, `# ${n}\nx\n`);
    fs.renameSync(path.join(root, "peripheral/old.md"), path.join(root, "peripheral/new.md"));
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
    const events: FireflyEvent[] = [
      { ts: at(0), session: "s1", type: "write", path: "peripheral/a.md" },
      { ts: at(5), session: "s1", type: "modify", path: "peripheral/old.md" },
      // Too long after, and another session: neither is together with a.
      { ts: at(50), session: "s1", type: "write", path: "peripheral/b.md" },
      { ts: at(1), session: "s2", type: "write", path: "peripheral/c.md" },
      { ts: at(60), session: null, type: "move", from: "peripheral/old.md", path: "peripheral/new.md" },
      ...["r1", "r2", "r3"].flatMap((session): FireflyEvent[] => [
        { ts: at(70), session, type: "enlighten", path: "peripheral/b.md" },
        { ts: at(71), session, type: "enlighten", path: "peripheral/c.md" },
      ]),
      { ts: at(80), session: "r4", type: "enlighten", path: "peripheral/a.md" },
      { ts: at(81), session: "r4", type: "enlighten", path: "peripheral/c.md" },
    ];
    const all = findConnections(root, events);
    // The memory that moved keeps what it was saved with.
    expect(kinds(all, "peripheral/a.md", "peripheral/new.md")).toEqual(["saved"]);
    expect(kinds(all, "peripheral/a.md", "peripheral/b.md")).toBeUndefined();
    expect(kinds(all, "peripheral/b.md", "peripheral/c.md")).toEqual(["read"]);
    // A bulk load connects nothing: twelve memories saved in one go are not one piece of work.
    for (let i = 0; i < 12; i++) put(`peripheral/bulk-${i}.md`, `# bulk ${i}\nx\n`);
    const bulk: FireflyEvent[] = Array.from({ length: 12 }, (_, i) => ({ ts: at(200 + i), session: "load", type: "write", path: `peripheral/bulk-${i}.md` }));
    expect(findConnections(root, bulk).get("peripheral/bulk-0.md")).toBeUndefined();
    // Read together once is chance.
    expect(kinds(all, "peripheral/a.md", "peripheral/c.md")).toBeUndefined();
  });
});
