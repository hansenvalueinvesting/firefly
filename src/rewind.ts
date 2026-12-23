import fs from "node:fs";
import path from "node:path";
import { carry, onlyLinks } from "./merge.js";
import { REWIND_DAYS, isFolderMemory, listFiles, rewindCutoff, stampOf, stampedAt } from "./memory.js";

/**
 * Every change made to a memory in the last REWIND_DAYS days, kept so each can be taken back.
 *
 * Every change made through firefly (by an agent's tool or from the map) gets
 * one folder in <home>/rewind/, named for when it happened. Inside is
 * change.json, which says who did what, and before/ and after/, which hold each
 * file the change touched as it was on either side of it. Undoing a change
 * reverses that one alone: later changes stay, and when one of them changed the
 * same lines again, firefly says so and undoes nothing. An undo is itself kept
 * as a change, so it can be undone too. This is the only copy of a deleted
 * memory: there is no trash.
 */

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
  /** What was done, as the activity log names it, e.g. "remember peripheral/example_memory.md (added to)". */
  what: string;
  /** What a remember saved or a forget took out, shortened. */
  text?: string;
  files: ChangedFile[];
  /** For an undo: the change it undid. */
  undoOf?: string;
}

/** A change as the map lists it. */
export interface Listed extends Change {
  /** Set while the change is undone: the undo to undo to have it back. */
  undoneBy?: string;
}

export interface RewindResult {
  undone: Change;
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

/** How much of what was saved or taken out is kept to show beside a change. */
const SHOWN = 200;

const LINK_LINE = /^\s*[-*+]\s*\[\[([^\]|#]+)/;
/** How a folder's memory names a file in it, or a folder by the folder's own memory. */
const nameIn = (rel: string) => rel.split("/").at(-1)!.replace(/\.md$/, "");
/** The name a line of a folder's list points at, if it is one. */
const entryOf = (line: string): string | undefined => {
  const link = LINK_LINE.exec(line)?.[1]?.trim();
  return link && nameIn(link);
};
/** A folder's memory without its entries for the memories named. */
const withoutEntries = (text: string, names: string[]) =>
  text
    .split("\n")
    .filter((line) => !names.includes(entryOf(line) ?? ""))
    .join("\n");
/** A folder's memory with each entry of its list there once, the first one kept. */
const listedOnce = (text: string) => {
  const seen = new Set<string>();
  return text
    .split("\n")
    .filter((line) => {
      const entry = entryOf(line);
      if (!entry) return true;
      if (seen.has(entry)) return false;
      seen.add(entry);
      return true;
    })
    .join("\n");
};
const linksRemoved = (text: string) => text.split("\n").filter((line) => !LINK_LINE.test(line)).join("\n");

export class Rewind {
  /** What each change.json said. A change is never rewritten, so each is read once. */
  private readonly read = new Map<string, Change | undefined>();

  /**
   * @param dir    <home>/rewind
   * @param root   the memory folder
   */
  constructor(
    private readonly dir: string,
    private readonly root: string,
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
   * A change that took a memory away and could not be kept is put right again,
   * since nothing else would have a copy.
   */
  keep<T>(by: string, run: () => T, what: (result: T) => string, text?: string): T {
    const before = this.snapshot();
    const result = run();
    try {
      this.record(before, by, what(result), undefined, { text });
    } catch (err) {
      const now = this.snapshot();
      if ([...before.keys()].some((rel) => !now.has(rel))) {
        for (const rel of now.keys()) if (!before.has(rel)) this.takeAway(rel);
        for (const [rel, content] of before) if (now.get(rel) !== content) this.putBack(rel, content);
        const why = err instanceof Error ? err.message : String(err);
        throw new RewindError(`Nothing was changed, because Rewind could not keep a copy: ${why}`, 500);
      }
      // Nothing was taken away and the change went through. Not being able to rewind it must not fail it.
    }
    return result;
  }

  /**
   * Keep one change: every file that differs from `before`, a copy of the whole memory taken earlier.
   * For a change made over many calls, such as a dream.
   */
  record(
    before: Map<string, string>,
    by: string,
    what: string,
    after: Map<string, string> = this.snapshot(),
    also: { text?: string | undefined; undoOf?: string } = {},
  ): void {
    const files: ChangedFile[] = [];
    for (const [rel, content] of before) {
      if (!after.has(rel)) files.push({ path: rel, was: "removed" });
      else if (after.get(rel) !== content) files.push({ path: rel, was: "changed" });
    }
    for (const rel of after.keys()) if (!before.has(rel)) files.push({ path: rel, was: "created" });
    if (files.length === 0) return;

    const at = new Date();
    const stamp = stampOf(at);
    let id = stamp;
    for (let n = 2; fs.existsSync(path.join(this.dir, id)); n++) id = `${stamp}_${n}`;
    const folder = path.join(this.dir, id);
    for (const [side, held] of [["before", before], ["after", after]] as const) {
      for (const file of files) {
        const content = held.get(file.path);
        if (content === undefined) continue;
        const to = path.join(folder, side, ...file.path.split("/"));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(to, content);
      }
    }
    fs.mkdirSync(folder, { recursive: true });
    const change: Change = { id, ts: at.toISOString(), by, what, files };
    if (also.text) change.text = also.text.length > SHOWN ? `${also.text.slice(0, SHOWN)}…` : also.text;
    if (also.undoOf) change.undoOf = also.undoOf;
    fs.writeFileSync(path.join(folder, "change.json"), `${JSON.stringify(change, null, 2)}\n`);
  }

  /** The names of the changes recent enough to take back, newest first. */
  private ids(): string[] {
    const cutoff = rewindCutoff();
    try {
      return fs
        .readdirSync(this.dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && (stampedAt(entry.name) ?? 0) >= cutoff)
        .map((entry) => entry.name)
        .sort()
        .reverse();
    } catch {
      return [];
    }
  }

  /** Every change that is kept, undos included, newest first. */
  private all(): Change[] {
    const ids = this.ids();
    const current = new Set(ids);
    for (const id of this.read.keys()) if (!current.has(id)) this.read.delete(id);
    return ids.flatMap((id) => {
      if (!this.read.has(id)) this.read.set(id, this.load(id));
      return this.read.get(id) ?? [];
    });
  }

  private load(id: string): Change | undefined {
    try {
      const read = JSON.parse(fs.readFileSync(path.join(this.dir, id, "change.json"), "utf8")) as Change;
      return Array.isArray(read.files) ? { ...read, id } : undefined;
    } catch {
      return undefined; // Not a change firefly can read: leave it alone.
    }
  }

  /** The undo now in force for each change that is undone, by the change's id. */
  private undoneBy(all: Change[]): Map<string, string> {
    const found = new Map<string, string>();
    // Newest first, so whether an undo was itself undone is known by the time it is reached.
    for (const change of all) {
      if (change.undoOf && !found.has(change.id)) found.set(change.undoOf, change.id);
    }
    return found;
  }

  /**
   * The changes that can be undone, newest first. An undo is not listed beside
   * the change it undid; it shows there, as that change being undone.
   */
  list(): Listed[] {
    const all = this.all();
    const undone = this.undoneBy(all);
    const byId = new Map(all.map((change) => [change.id, change]));
    const shownElsewhere = (change: Change): boolean => change.undoOf !== undefined && byId.has(change.undoOf);
    return all
      .filter((change) => !shownElsewhere(change))
      .map((change) => ({ ...change, ...(undone.has(change.id) ? { undoneBy: undone.get(change.id)! } : {}) }));
  }

  /** A file as a change left it or found it. Undefined when it was not there. */
  private held(change: Change, side: "before" | "after", file: ChangedFile): string | undefined {
    if (file.was === (side === "before" ? "created" : "removed")) return undefined;
    const at = path.join(this.dir, change.id, side, ...file.path.split("/"));
    if (side === "before" || fs.existsSync(at)) return fs.readFileSync(at, "utf8");
    // Kept before 0.5.28, without after/: it is what the next change to the file found, or what is there now.
    const next = this.all()
      .reverse()
      .find((later) => later.id > change.id && later.files.some((f) => f.path === file.path));
    if (next) return this.held(next, "before", next.files.find((f) => f.path === file.path)!);
    return fs.existsSync(this.abs(file.path)) ? fs.readFileSync(this.abs(file.path), "utf8") : undefined;
  }

  /** Say why a change cannot be undone alone, naming the later change that is in the way. */
  private inTheWay(change: Change, rel: string, why: string): RewindError {
    const all = this.all();
    const undone = this.undoneBy(all);
    const later = all.find(
      (c) => c.id > change.id && !c.undoOf && !undone.has(c.id) && c.files.some((file) => file.path === rel),
    );
    return new RewindError(
      `${rel} ${why} since, so this cannot be undone by itself. ` +
        (later ? `Undo the later change first: "${later.what}".` : "Nothing was changed."),
      409,
    );
  }

  /**
   * Undo one change and leave every other as it is. The undo is kept as a
   * change of its own, made by `by`, so undoing that puts the change back.
   * When a later change stands in the way, nothing is done and the error names
   * it. `aboutToRemove` hears of each file just before it is taken away.
   */
  undo(id: unknown, by: string, aboutToRemove?: (rel: string) => void): RewindResult {
    const all = this.all();
    const change = all.find((each) => each.id === id);
    if (!change) throw new RewindError(`That change can no longer be undone. Changes are kept for ${REWIND_DAYS} days.`, 404);
    if (this.undoneBy(all).has(change.id)) throw new RewindError("That change is already undone.", 409);

    // Work out the whole result first, so nothing moves unless all of it can.
    const now = this.snapshot();
    const then: Snapshot = new Map(now);
    const parent = (rel: string) => rel.slice(0, rel.lastIndexOf("/") + 1);
    const kept = (rel: string) => [...then.keys()].some((other) => other !== rel && other.startsWith(parent(rel)));
    // A folder's own memory comes last, the deepest first, once it is known what is left in the folder.
    const depth = (rel: string) => (isFolderMemory(rel) ? 1000 - rel.split("/").length : 0);
    for (const file of [...change.files].sort((a, b) => depth(a.path) - depth(b.path))) {
      const rel = file.path;
      this.abs(rel); // refuses a path outside the memory
      const was = this.held(change, "before", file);
      const left = this.held(change, "after", file);
      const current = now.get(rel);
      if (current === was) continue;
      if (was === undefined) {
        // It made this file. A folder's memory stays while the folder holds something else, without the entries it came with.
        if (current !== undefined && isFolderMemory(rel) && kept(rel)) {
          const gone = change.files.filter((f) => f.was === "created" && !then.has(f.path)).map((f) => nameIn(f.path));
          then.set(rel, withoutEntries(current, gone));
        } else if (current === left || (current !== undefined && isFolderMemory(rel) && onlyLinks(left!, current))) then.delete(rel);
        else throw this.inTheWay(change, rel, "was changed");
      } else if (left === undefined) {
        // It took this file away, and there is another there now. A folder begun again only needs its old entries back.
        const merged = current === undefined ? was : isFolderMemory(rel) ? carry(linksRemoved(was), was, current) : undefined;
        if (merged === undefined) throw this.inTheWay(change, rel, "was made again");
        then.set(rel, merged);
      } else if (current === undefined) {
        if (!onlyLinks(left, was)) throw this.inTheWay(change, rel, "was moved or deleted");
      } else {
        const merged = carry(left, was, current);
        if (merged === undefined) throw this.inTheWay(change, rel, "was changed");
        then.set(rel, merged);
      }
    }
    // Whatever comes back, or stays though this change first listed it, has its entry in the list of the folder it is in.
    for (const rel of then.keys()) {
      const above = rel.split("/").slice(0, isFolderMemory(rel) ? -2 : -1);
      const list = [...above, `${above.at(-1)}.md`].join("/");
      const text = then.get(list);
      const entryIn = (held: string | undefined) => held?.split("\n").find((line) => entryOf(line) === nameIn(rel));
      if (above.length === 0 || text === undefined || entryIn(text)) continue;
      const asListed = change.files.find((file) => file.path === list);
      const entry = entryIn(now.get(list)) ?? (now.has(rel) ? undefined : (asListed && entryIn(this.held(change, "before", asListed))) ?? `- [[${nameIn(rel)}]]`);
      if (entry) then.set(list, `${text.replace(/\n+$/, "")}\n${text.includes("[[") ? "" : "\n"}${entry}\n`);
    }
    // An entry a later change had already put back is not listed twice.
    for (const [rel, text] of then) {
      if (isFolderMemory(rel) && text !== now.get(rel)) then.set(rel, listedOnce(text));
    }
    // Nothing comes back into a folder that has gone since: it would be listed nowhere.
    for (const rel of then.keys()) {
      const above = rel.split("/").slice(0, isFolderMemory(rel) ? -2 : -1);
      if (now.has(rel) || above.length === 0) continue;
      const own = [...above, `${above.at(-1)}.md`].join("/");
      if (!then.has(own) && ![...now.keys()].some((other) => other.startsWith(`${above.join("/")}/`))) {
        throw this.inTheWay(change, own, "was moved or deleted");
      }
    }
    const removed = [...now.keys()].filter((rel) => !then.has(rel));
    const restored = [...then.keys()].filter((rel) => now.get(rel) !== then.get(rel));
    if (removed.length + restored.length === 0) {
      throw new RewindError("The memory is already as it was before this change, so there is nothing to undo.", 409);
    }

    // Kept before it is done: what an undo takes away is nowhere else.
    this.record(now, by, `${change.undoOf ? "redo" : "undo"}: ${change.what.replace(/^(undo|redo): /, "")}`, then, { undoOf: change.id });
    for (const rel of removed) {
      aboutToRemove?.(rel);
      this.takeAway(rel);
    }
    for (const rel of restored) this.putBack(rel, then.get(rel)!);
    return { undone: change, restored, removed };
  }

  /**
   * Bring a copy of the memory taken at `since` up to date with the changes
   * others made after it, so a dream that ran meanwhile is not taken for having
   * made them.
   */
  catchUp(before: Map<string, string>, since: string): void {
    for (const change of this.all().reverse()) {
      if (change.ts < since) continue;
      for (const file of change.files) {
        const was = this.held(change, "before", file);
        const left = this.held(change, "after", file);
        const mine = before.get(file.path);
        const next = mine === was ? left : mine !== undefined && was !== undefined && left !== undefined ? carry(was, left, mine) : mine;
        if (next !== undefined) before.set(file.path, next);
        else if (mine === was) before.delete(file.path);
      }
    }
  }

  private putBack(rel: string, content: string): void {
    const abs = this.abs(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }

  /** Remove a file from the memory, then clear away any folder that is left empty. */
  private takeAway(rel: string): void {
    const abs = this.abs(rel);
    fs.rmSync(abs, { force: true });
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
