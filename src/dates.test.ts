import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Dates, dayOf } from "./dates.js";
import { initMemory, memoryRoot, moveFolder, moveMemory, writeMemory } from "./memory.js";
import type { FireflyEvent } from "./sessions.js";

let home: string;
let root: string;
let file: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "firefly-dates-"));
  root = memoryRoot(home);
  initMemory(home);
  file = path.join(home, "dates.json");
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const at = (ts: string, fields: Omit<FireflyEvent, "ts" | "session">): FireflyEvent => ({ ts, session: "s", ...fields });

describe("dates", () => {
  it("follows a memory from its first save through changes and moves", () => {
    const dates = new Dates(file, root);
    dates.start([]);
    writeMemory(root, "peripheral/a.md", "# A\n", "a");
    dates.apply(at("2026-01-05T10:00:00.000Z", { type: "write", path: "peripheral/a.md", created: true }));
    expect(dates.of("peripheral/a.md")).toEqual({ saved: "2026-01-05T10:00:00.000Z", changed: "2026-01-05T10:00:00.000Z" });

    dates.apply(at("2026-02-01T10:00:00.000Z", { type: "modify", path: "peripheral/a.md" }));
    expect(dates.of("peripheral/a.md")!.changed).toBe("2026-02-01T10:00:00.000Z");

    // A move writes the file anew, but the memory is as old as it was.
    moveMemory(root, "peripheral/a.md", "peripheral/things");
    dates.apply(at("2026-03-01T10:00:00.000Z", { type: "move", path: "peripheral/things/a.md", from: "peripheral/a.md" }));
    expect(dates.of("peripheral/a.md")).toBeUndefined();
    expect(dates.of("peripheral/things/a.md")).toEqual({ saved: "2026-01-05T10:00:00.000Z", changed: "2026-02-01T10:00:00.000Z" });

    // Reading and searching change nothing.
    dates.apply(at("2026-04-01T10:00:00.000Z", { type: "enlighten", path: "peripheral/things/a.md" }));
    expect(dates.of("peripheral/things/a.md")!.changed).toBe("2026-02-01T10:00:00.000Z");

    // The record outlives the server.
    expect(new Dates(file, root).of("peripheral/things/a.md")!.saved).toBe("2026-01-05T10:00:00.000Z");

    fs.rmSync(path.join(root, "peripheral", "things", "a.md"));
    dates.apply(at("2026-05-01T10:00:00.000Z", { type: "delete", path: "peripheral/things/a.md" }));
    expect(dates.of("peripheral/things/a.md")).toBeUndefined();
  });

  it("keeps every date when one call moves several folders before any move is told", () => {
    const old = "2026-01-05T10:00:00.000Z";
    const dates = new Dates(file, root);
    dates.start([]);
    for (const name of ["a", "b"]) {
      writeMemory(root, `peripheral/${name}/${name}1.md`, "# One\n", "one");
      dates.apply(at(old, { type: "write", path: `peripheral/${name}/${name}1.md`, created: true }));
    }
    writeMemory(root, "peripheral/all/all.md", "# All\n", "all");
    for (const name of ["a", "b"]) moveFolder(root, `peripheral/${name}`, `peripheral/all/${name}`);
    for (const name of ["a", "b"]) {
      dates.apply(at("2026-03-01T10:00:00.000Z", { type: "move", from: `peripheral/${name}/${name}.md`, path: `peripheral/all/${name}/${name}.md` }));
    }
    for (const name of ["a", "b"]) expect(dates.of(`peripheral/all/${name}/${name}1.md`)).toEqual({ saved: old, changed: old });
  });

  it("starts from the activity log, and from the files for anything older", () => {
    writeMemory(root, "peripheral/logged.md", "# Logged\n", "logged");
    writeMemory(root, "peripheral/older.md", "# Older\n", "older");
    const dates = new Dates(file, root);
    dates.start([at("2025-11-02T09:00:00.000Z", { type: "write", path: "peripheral/logged.md", created: true })]);
    expect(dayOf(dates.of("peripheral/logged.md")!.saved)).toBe(dayOf("2025-11-02T09:00:00.000Z"));
    // No history for this one: its file's own time, which is now.
    expect(dayOf(dates.of("peripheral/older.md")!.saved)).toBe(dayOf(new Date().toISOString()));
    // A memory in the log that is no longer there is not kept.
    const again = new Dates(path.join(home, "other.json"), root);
    again.start([at("2025-11-02T09:00:00.000Z", { type: "write", path: "peripheral/gone.md", created: true })]);
    expect(again.of("peripheral/gone.md")).toBeUndefined();
  });
});
