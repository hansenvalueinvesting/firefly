import fs from "node:fs";
import path from "node:path";
import { listFiles } from "./memory.js";

/**
 * The last few changes made to a memory, kept so each can be taken back.
 *
 * Every change made through firefly (by an agent's tool or from the map) gets
 * one folder in <home>/rewind/, named for when it happened. Inside is
 * change.json, which says who did what, and before/, which holds each file the
 * change touched as it was just before. Rewinding puts those files back,
 * newest change first. Only the most recent KEPT changes are held.
 */

/** How many changes can be rewound. */
export const KEPT = 5;

/** Past versions live here, beside the memory folder. */
export function rewindDir(home: string): string {
  return path.join(home, "rewind");
}

export interface ChangedFile {
  path: string;
  /** What the change did to this file. */
  was: "created" | "changed" | "removed";
}

export interface Change {
  /** The name of the change's folder in rewind/. */
  id: string;
  ts: string;
  /** Who made it: an agent session's label, or "you (on the map)". */
  by: string;
  /** In a few words, e.g. "modify peripheral/example_memory.md". */
  what: string;
  files: ChangedFile[];
}

export interface RewindResult {
  /** The changes taken back, newest first. */
  undone: Change[];
  /** Files put back as they were. */
  restored: string[];
  /** Files that did not exist before and so were taken away again. */
  removed: string[];
}

export class RewindError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "RewindError";
  }
}

type Snapshot = Map<string, string>;

export class Rewind {
  /**
   * @param dir    <home>/rewind
   * @param root   the memory folder
   * @param trash  where a file that a rewind takes away is moved, so even that loses nothing
   */
  constructor(
    private readonly dir: string,
    private readonly root: string,
    private readonly trash: string,
  ) {}

  private abs(rel: string): string {
    const abs = path.resolve(this.root, ...rel.split("/"));
    if (!abs.startsWith(path.resolve(this.root) + path.sep) || !rel.endsWith(".md")) {
      throw new RewindError(`"${rel}" is not a memory file.`);
    }
    return abs;
  }

  private snapshot(): Snapshot {
    const all: Snapshot = new Map();
    for (const rel of listFiles(this.root)) all.set(rel, fs.readFileSync(this.abs(rel), "utf8"));
    return all;
  }

  /**
   * Make a change to the memory and keep what it replaced. `what` describes the
   * change from its result. A change that fails, or changes nothing, keeps nothing.
   */
  keep<T>(by: string, run: () => T, what: (result: T) => string): T {
    const before = this.snapshot();
    const result = run();
    try {
      this.record(before, by, what(result));
    } catch {
      // The change itself went through. Not being able to rewind it must not fail it.
    }
    return result;
  }

  /**
   * Keep one change: every file that differs from `before`, a copy of the whole memory taken earlier.
   * For a change made over many calls, such as a dream.
   */
  record(before: Map<string, string>, by: string, what: string): void {
    const after = this.snapshot();
    const files: ChangedFile[] = [];
    for (const [rel, content] of before) {
      if (!after.has(rel)) files.push({ path: rel, was: "removed" });
      else if (after.get(rel) !== content) files.push({ path: rel, was: "changed" });
    }
    for (const rel of after.keys()) if (!before.has(rel)) files.push({ path: rel, was: "created" });
    if (files.length === 0) return;

    const ts = new Date().toISOString();
    const stamp = ts.replace(/[:.]/g, "-");
    let id = stamp;
    for (let n = 2; fs.existsSync(path.join(this.dir, id)); n++) id = `${stamp}_${n}`;
    const folder = path.join(this.dir, id);
    for (const file of files) {
      if (file.was === "created") continue;
      const to = path.join(folder, "before", ...file.path.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, before.get(file.path)!);
    }
    fs.mkdirSync(folder, { recursive: true });
    const change: Change = { id, ts, by, what, files };
    fs.writeFileSync(path.join(folder, "change.json"), `${JSON.stringify(change, null, 2)}\n`);

    // Only the most recent few are kept.
    for (const old of this.ids().slice(KEPT)) fs.rmSync(path.join(this.dir, old), { recursive: true, force: true });
  }

  /** Folder names, newest first. */
  private ids(): string[] {
    try {
      return fs
        .readdirSync(this.dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(this.dir, entry.name, "change.json")))
        .map((entry) => entry.name)
        .sort()
        .reverse();
    } catch {
      return [];
    }
  }

  /** The changes that can be rewound, newest first. */
  list(): Change[] {
    const changes: Change[] = [];
    for (const id of this.ids()) {
      try {
        const read = JSON.parse(fs.readFileSync(path.join(this.dir, id, "change.json"), "utf8")) as Change;
        if (Array.isArray(read.files)) changes.push({ ...read, id });
      } catch {
        // Not a change firefly can read: leave it alone.
      }
    }
    return changes.slice(0, KEPT);
  }

  /** How many changes must be taken back to undo the one with this id (it and every newer one). */
  stepsTo(id: unknown): number {
    const at = this.list().findIndex((change) => change.id === id);
    if (at === -1) throw new RewindError("That change can no longer be rewound. Only the last few are kept.", 404);
    return at + 1;
  }

  /**
   * Take back the most recent `steps` changes, newest first, so the memory is
   * as it was before the oldest of them. `aboutToRemove` hears of each file
   * just before it is taken away.
   */
  undo(steps: unknown, aboutToRemove?: (rel: string) => void): RewindResult {
    const kept = this.list();
    if (kept.length === 0) throw new RewindError("There is nothing to rewind.");
    const count = steps === undefined ? 1 : Number(steps);
    if (!Number.isInteger(count) || count < 1) throw new RewindError("Steps must be a whole number, 1 or more.");
    if (count > kept.length) {
      throw new RewindError(
        `Only ${kept.length} ${kept.length === 1 ? "change" : "changes"} can be rewound, and ${count} were asked for.`,
      );
    }

    const undone = kept.slice(0, count);
    const restored = new Set<string>();
    const removed = new Set<string>();
    for (const change of undone) {
      const folder = path.join(this.dir, change.id);
      for (const file of change.files) {
        const abs = this.abs(file.path);
        if (file.was === "created") {
          if (fs.existsSync(abs)) {
            aboutToRemove?.(file.path);
            this.toTrash(file.path, abs);
          }
          restored.delete(file.path);
          removed.add(file.path);
        } else {
          const content = fs.readFileSync(path.join(folder, "before", ...file.path.split("/")), "utf8");
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, content);
          removed.delete(file.path);
          restored.add(file.path);
        }
      }
      fs.rmSync(folder, { recursive: true, force: true });
    }
    return { undone, restored: [...restored], removed: [...removed] };
  }

  /** Move a file out of the memory, then clear away any folder that is left empty. */
  private toTrash(rel: string, abs: string): void {
    fs.mkdirSync(this.trash, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    fs.renameSync(abs, path.join(this.trash, `${stamp}__rewound__${rel.split("/").join("__")}`));
    const top = path.resolve(this.root);
    for (let dir = path.dirname(abs); dir !== top && dir.startsWith(top); dir = path.dirname(dir)) {
      try {
        fs.rmdirSync(dir); // fails, and stops the climb, as soon as a folder holds something
      } catch {
        break;
      }
    }
  }
}
