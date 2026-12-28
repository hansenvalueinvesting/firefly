import fs from "node:fs";
import path from "node:path";
import { isFolderMemory, listFiles } from "./memory.js";
import type { FireflyEvent } from "./sessions.js";

/** When a memory was first saved and when its text last changed, as ISO times. */
export interface Stamp {
  saved: string;
  changed: string;
}

/** A time as the day it fell on, where the firefly runs: 2026-01-31. */
export function dayOf(iso: string): string {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/**
 * When each memory was saved and last changed.
 *
 * A file's own times cannot say: a move writes the memory anew, and a move of
 * another memory rewrites the links in this one. So firefly keeps its own
 * record, in its own folder (not in the memory), and follows every change.
 * Memories from before the record began get the times their files have.
 */
export class Dates {
  private stamps: Record<string, Stamp> = {};

  constructor(
    private readonly file: string,
    private readonly root: string,
  ) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Stamp>;
      if (saved && typeof saved === "object") this.stamps = saved;
    } catch {
      // No record yet, or a damaged one: start() fills it in again.
    }
  }

  /** Call once when the firefly opens. On the first run the activity log's history is read first. */
  start(history: FireflyEvent[]): void {
    if (!fs.existsSync(this.file)) for (const event of history) this.note(event);
    const files = new Set(listFiles(this.root));
    for (const key of Object.keys(this.stamps)) if (!files.has(key)) delete this.stamps[key];
    this.fill();
    this.save();
  }

  /** Follow one change as it happens. */
  apply(event: FireflyEvent): void {
    if (!this.note(event)) return;
    // What is gone is not cleared here: when one call moved many memories, the others' moves are still to be told.
    this.fill();
    this.save();
  }

  of(memory: string): Stamp | undefined {
    return this.stamps[memory];
  }

  /** True when the event was a change to memory. */
  private note(event: FireflyEvent): boolean {
    const at = event.ts;
    const target = event.path;
    const touch = (p: string) => {
      const stamp = this.stamps[p];
      if (stamp) stamp.changed = at;
    };
    switch (event.type) {
      case "write":
        if (target) {
          if (event.created || !this.stamps[target]) this.stamps[target] = { saved: at, changed: at };
          else touch(target);
        }
        return true;
      case "modify":
        if (target) touch(target);
        return true;
      case "move": {
        // A folder's move is told by its own memory, "a/a.md": all of "a/" went with it.
        const inside = (rel: string) => (isFolderMemory(rel) ? rel.slice(0, rel.lastIndexOf("/")) : rel);
        const from = event.from;
        if (from && target) {
          // A memory keeps its dates in its new place; so does everything in a folder that moved.
          for (const key of Object.keys(this.stamps)) {
            const to = key === from ? target : key.startsWith(`${inside(from)}/`) ? `${inside(target)}${key.slice(inside(from).length)}` : undefined;
            if (!to) continue;
            this.stamps[to] = this.stamps[key]!;
            delete this.stamps[key];
          }
        }
        return true;
      }
      case "delete":
        if (target) delete this.stamps[target];
        return true;
      case "rewind":
        for (const p of event.indexes ?? []) touch(p);
        return true;
      case "external-edit":
        if (target && event.change === "remove") delete this.stamps[target];
        else if (target && event.change === "add") this.stamps[target] = { saved: at, changed: at };
        else if (target) touch(target);
        return true;
      default:
        return false;
    }
  }

  /** Every memory has dates. */
  private fill(): void {
    for (const file of listFiles(this.root)) {
      if (this.stamps[file]) continue;
      try {
        const stat = fs.statSync(path.join(this.root, file));
        const born = stat.birthtimeMs > 0 && stat.birthtimeMs <= stat.mtimeMs ? stat.birthtimeMs : stat.mtimeMs;
        this.stamps[file] = { saved: new Date(born).toISOString(), changed: new Date(stat.mtimeMs).toISOString() };
      } catch {
        // Gone between the listing and the look: nothing to date.
      }
    }
  }

  private save(): void {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.stamps));
    } catch {
      // A record that cannot be saved now is rebuilt from the files next time.
    }
  }
}
