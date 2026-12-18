import fs from "node:fs";
import path from "node:path";
import {
  CORE,
  LONG_WORDS,
  MemoryInputError,
  createMemory,
  deleteMemory,
  describe,
  folderMemoryOf,
  foldersOf,
  isFolderMemory,
  linkResolver,
  listFiles,
  modifyMemory,
  moveMemory,
  readMemory,
  trashDir,
  wordCount,
} from "./memory.js";
import type { Rewind } from "./rewind.js";

/**
 * Dreaming: the agent reads the whole memory, one folder at a time, deepest
 * folders first, and tidies as it goes. It keeps memories short (shorten,
 * split) and folders sorted (group, move, describe). The agent decides;
 * firefly shows each folder, checks each answer and does the filing.
 *
 * A dream can stop at any call and go on later, in another session: where it
 * is, and the memory as it was before it began, are kept beside the memory.
 * When it ends, the whole dream is one change that rewind can take back.
 */

/** About how many words of memories are shown in one step. A folder that holds more is read in parts. */
export const PAGE_WORDS = 2500;

export type Action =
  | { do: "shorten"; path: string; content: string; dropped?: boolean }
  | { do: "split"; path: string; parts: Array<{ name: string; content: string }>; dropped?: boolean }
  | { do: "group"; folder: string; about: string; paths: string[] }
  | { do: "move"; path: string; to: string }
  | { do: "describe"; about: string }
  | { do: "merge"; paths: string[]; content: string; dropped?: boolean };

/** What an action did, for the activity log and the map. */
export type Did =
  | { type: "modify"; path: string }
  | { type: "write"; path: string; touched: string[] }
  | { type: "move"; from: string; to: string; touched: string[] };

interface State {
  started: string;
  by: string;
  /** Every folder to visit, deepest first. */
  folders: string[];
  at: number;
  /** Memories of the folder at `at` that have been shown. */
  seen: string[];
  /** Memories shown in the last step: the ones the next answer is about. */
  shown: string[];
  counts: { shortened: number; split: number; grouped: number; moved: number; described: number; merged?: number };
  /** Memories the dream changed or made, checked at the end. */
  changed: string[];
}

const parentOf = (rel: string) => rel.split("/").slice(0, -1).join("/");
const kebab = (name: string) =>
  (name.toLowerCase().replace(/\.md$/, "").match(/[\p{L}\p{N}]+/gu) ?? []).join("-").slice(0, 60).replace(/-+$/, "");

/**
 * The details in a memory that must survive a rewrite: numbers, dates, prices
 * and codes, [[links]], and names (capitalised words that do not just open a
 * sentence). Lower-cased, so a change of case is not a loss.
 */
export function detailsOf(text: string): string[] {
  const found = new Set<string>();
  for (const link of text.match(/\[\[[^\[\]\n]+\]\]/g) ?? []) found.add(link.toLowerCase());
  const plain = text.replace(/\[\[[^\[\]\n]+\]\]/g, " ");
  for (const token of numbersIn(plain)) found.add(token);
  for (const line of plain.split(/\n+|(?<=[.!?:])\s+/)) {
    const sentence = line.replace(/^[\s#>*+-]+|^\d+[.)]\s+/g, "");
    const tokens = sentence.match(/[\p{L}][\p{L}'’-]*/gu) ?? [];
    // The word that opens a sentence is capitalised anyway: it is a name only when a name follows it directly ("Grace Lin").
    const opensWithName = /^\p{Lu}[\p{L}'’-]+ \p{Lu}\p{L}/u.test(sentence) && !OPENERS.has(tokens[0]!.toLowerCase());
    tokens.forEach((token, i) => {
      if (token.length > 1 && /^\p{Lu}/u.test(token) && (i > 0 || opensWithName)) found.add(token.toLowerCase());
    });
  }
  return [...found];
}

/** Words that often open a sentence before a name. */
const OPENERS = new Set("on in at the a an by from since for and but after before when if see as with to".split(" "));

/** Anything written with a digit: a number, date, price, time or code, without the punctuation after it. */
function numbersIn(text: string): string[] {
  return (text.match(/[\p{L}\p{N}£$€][\p{L}\p{N}£$€%.,:/-]*/gu) ?? [])
    .filter((token) => /\p{N}/u.test(token))
    .map((token) => token.replace(/[.,:/-]+$/, "").toLowerCase());
}

/** The details of `before` that `after` no longer has. */
export function missingDetails(before: string, after: string): string[] {
  const now = new Set<string>([
    ...(after.toLowerCase().match(/\[\[[^\[\]\n]+\]\]/g) ?? []),
    ...numbersIn(after),
    ...(after.toLowerCase().match(/[\p{L}][\p{L}'’-]*/gu) ?? []),
  ]);
  return detailsOf(before).filter((detail) => !now.has(detail));
}

const HOW =
  "How to dream: read what is shown, then call dream(actions). Each action is one of:\n" +
  '- {"do":"shorten","path":"...","content":"the memory rewritten shorter"}: for a memory that repeats itself or runs long. Keep every fact, name, number and date.\n' +
  `- {"do":"split","path":"...","parts":[{"name":"example-name","content":"# Title\\n\\n..."}]}: for a memory over ${LONG_WORDS} words, or about more than one thing. Each part is a memory of its own, in the same folder.\n` +
  '- {"do":"group","folder":"example-folder","about":"one line saying what it holds","paths":["...","..."]}: for three or more memories here about the same thing. They move into that new subfolder.\n' +
  '- {"do":"move","path":"...","to":"peripheral/example_folder"}: for a memory that belongs in another folder.\n' +
  '- {"do":"describe","about":"one line saying what this folder holds"}: for a folder with no line of its own.\n' +
  '- {"do":"merge","paths":["...","..."],"content":"# Title\\n\\n..."}: for two or more memories, in any folders, that are about the same thing. They become one memory, at the first path. Keep every fact, name, number and date.\n' +
  "Send an empty list when nothing here needs changing. Change only what makes a memory quicker to read or easier to find.";

export interface DreamReply {
  text: string;
  /** True when the dream has ended and its report is the text. */
  finished: boolean;
  did: Did[];
  /** What this call did, in plain lines, for the activity log. */
  log: string[];
}

/** One action as the activity log tells it. */
function told(action: Action, folder: string): string {
  switch (action.do) {
    case "shorten":
      return `Shortened ${action.path}.`;
    case "split":
      return `Split ${action.path} into ${action.parts.length} memories.`;
    case "group":
      return `Grouped ${action.paths.length} memories into a new folder, ${action.folder}.`;
    case "move":
      return `Moved ${action.path} to ${action.to}.`;
    case "merge":
      return `Merged ${action.paths.slice(1).join(", ")} into ${action.paths[0]}.`;
    default:
      return `Described ${folder || "the folder"}.`;
  }
}

export class Dream {
  private readonly dir: string;
  private readonly stateFile: string;
  private readonly beforeDir: string;

  /**
   * @param home    the firefly's folder: the dream keeps its place in <home>/dream
   * @param root    the memory folder
   * @param rewind  where the finished dream is kept as one change
   */
  constructor(
    private readonly home: string,
    private readonly root: string,
    private readonly rewind: Rewind,
  ) {
    this.dir = path.join(home, "dream");
    this.stateFile = path.join(this.dir, "state.json");
    this.beforeDir = path.join(this.dir, "before");
  }

  private load(): State | undefined {
    try {
      const state = JSON.parse(fs.readFileSync(this.stateFile, "utf8")) as State;
      return Array.isArray(state.folders) ? state : undefined;
    } catch {
      return undefined;
    }
  }

  private save(state: State): void {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.stateFile, `${JSON.stringify(state, null, 1)}\n`);
  }

  get running(): boolean {
    return this.load() !== undefined;
  }

  private abs(rel: string): string {
    return path.join(this.root, ...rel.split("/"));
  }

  /** Begin: keep the memory as it is now, and list the folders, deepest first. */
  private begin(by: string): State {
    fs.rmSync(this.dir, { recursive: true, force: true });
    const files = listFiles(this.root);
    for (const rel of files) {
      const to = path.join(this.beforeDir, ...rel.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(this.abs(rel), to);
    }
    const depth = (folder: string) => folder.split("/").length;
    const folders = foldersOf(files)
      .filter(Boolean)
      .sort((a, b) => depth(b) - depth(a) || a.localeCompare(b));
    const state: State = {
      started: new Date().toISOString(),
      by,
      folders,
      at: 0,
      seen: [],
      shown: [],
      counts: { shortened: 0, split: 0, grouped: 0, moved: 0, described: 0, merged: 0 },
      changed: [],
    };
    this.save(state);
    return state;
  }

  private memoriesIn(folder: string): string[] {
    return listFiles(this.root)
      .filter((rel) => parentOf(rel) === folder && !isFolderMemory(rel) && rel !== CORE)
      .sort();
  }

  /** The folder's own line: what its memory says under its heading, above the list of what is inside. */
  private ownLine(folder: string): string {
    try {
      const lines = fs.readFileSync(this.abs(folderMemoryOf(folder)), "utf8").split("\n");
      return lines
        .filter((line) => line.trim() && !/^\s*#/.test(line) && !/^\s*[-*+]\s*\[\[/.test(line))
        .join(" ")
        .trim();
    } catch {
      return "";
    }
  }

  /** The whole memory as folder names and memory titles: said once, at the start, so the agent knows what there is and where things could go. */
  private map(): string {
    const files = listFiles(this.root);
    const out: string[] = [];
    for (const folder of foldersOf(files).filter(Boolean).sort()) {
      const inside = files.filter((rel) => parentOf(rel) === folder && !isFolderMemory(rel));
      out.push(`${folder}/ (${inside.length})`);
      for (const rel of inside) out.push(`  ${rel.split("/").pop()} — ${describe(rel, fs.readFileSync(this.abs(rel), "utf8"))}`);
    }
    return out.join("\n");
  }

  /** Move on to the next folder that still exists and has something to read. */
  private settle(state: State): void {
    for (; state.at < state.folders.length; state.at++, state.seen = []) {
      const folder = state.folders[state.at]!;
      if (!fs.existsSync(this.abs(folder))) continue;
      if (this.memoriesIn(folder).some((rel) => !state.seen.includes(rel))) return;
      // A folder that holds only folders is still shown once, so it can be described.
      if (state.seen.length === 0 && this.memoriesIn(folder).length === 0 && !this.ownLine(folder) && folder !== "peripheral") return;
    }
  }

  /** What to read now: the next part of the folder the dream is in. */
  private show(state: State, opening: boolean): string {
    const folder = state.folders[state.at]!;
    const all = this.memoriesIn(folder);
    const unseen = all.filter((rel) => !state.seen.includes(rel));
    const page: string[] = [];
    let words = 0;
    for (const rel of unseen) {
      const n = wordCount(fs.readFileSync(this.abs(rel), "utf8"));
      if (page.length && words + n > PAGE_WORDS) break;
      page.push(rel);
      words += n;
    }
    const firstPart = state.seen.length === 0;
    state.shown = page;
    state.seen.push(...page);
    // A folder with nothing to read is shown once: this marks it as shown.
    if (page.length === 0) state.seen.push("");
    this.save(state);

    const subfolders = state.folders.filter((f) => parentOf(f) === folder && fs.existsSync(this.abs(f)));
    const out: string[] = [];
    if (opening) out.push(HOW, "", "The whole memory:", this.map(), "");
    out.push(`Dream, folder ${state.at + 1} of ${state.folders.length}: ${folder}/${firstPart ? "" : " (next part)"}`);
    out.push(`This folder's own line: ${this.ownLine(folder) || "(none)"}`);
    if (subfolders.length) out.push(`Subfolders: ${subfolders.map((f) => `${f.split("/").pop()}/`).join(", ")}`);
    if (firstPart || opening) {
      out.push(`Memories in it (${all.length}):`);
      for (const rel of all) out.push(`- ${rel} — ${describe(rel, fs.readFileSync(this.abs(rel), "utf8"))}`);
    }
    if (page.length) {
      out.push("", `To read now (${page.length} of ${all.length}):`);
      for (const rel of page) {
        const content = fs.readFileSync(this.abs(rel), "utf8").trim();
        const n = wordCount(content);
        out.push("", `=== ${rel} (${n} ${n === 1 ? "word" : "words"}${n > LONG_WORDS ? ", too long" : ""})`, content);
      }
    }
    out.push("", "Answer with dream(actions) for this folder, or an empty list if it is fine as it is.");
    return out.join("\n");
  }

  /**
   * One call of the dream tool. Without actions it starts a dream, or shows
   * again where a dream under way has got to. With actions it carries them
   * out and shows what comes next. `removing` hears of each file just before
   * it moves away; `reaches` says whether a search for a title finds its memory.
   */
  async call(
    actions: Action[] | undefined,
    by: string,
    removing: (rel: string) => void,
    reaches: (title: string, rel: string) => Promise<boolean>,
  ): Promise<DreamReply> {
    let state = this.load();
    const did: Did[] = [];
    let opening = false;
    const notes: string[] = [];
    const log: string[] = [];
    const count = (n: number) => `${n} ${n === 1 ? "folder" : "folders"}`;
    if (!state) {
      state = this.begin(by);
      opening = true;
      this.settle(state);
      log.push(`Started a dream: ${count(state.folders.length)} to read, deepest first.`);
    } else if (actions === undefined) {
      log.push("Picked the dream up where it was left.");
      // Shown again from the start of the part last shown, for an agent picking the dream up.
      state.seen = state.seen.filter((rel) => !state!.shown.includes(rel));
      opening = true;
    } else {
      const folder = state.folders[state.at];
      const refused: string[] = [];
      if (folder !== undefined) {
        for (const action of actions) {
          try {
            did.push(...this.apply(state, folder, action, removing));
            log.push(told(action, folder));
          } catch (err) {
            log.push(`Refused: ${action.do}${"path" in action ? ` ${action.path}` : ""}. ${err instanceof Error ? err.message : String(err)}`);
            refused.push(`- ${action.do}${"path" in action ? ` ${action.path}` : ""}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }
      this.save(state);
      if (refused.length) {
        // Nothing moves on until the answer is right: what was refused can be sent again, corrected.
        return {
          text: `Not done:\n${refused.join("\n")}\nSend those again, corrected, or dream(actions: []) to leave them and go on.`,
          finished: false,
          did,
          log: [`Read ${folder}.`, ...log],
        };
      }
      if (folder !== undefined) log.unshift(`Read ${folder}.`, ...(actions.length ? [] : ["Left it as it is."]));
      this.settle(state);
    }

    if (state.at >= state.folders.length) {
      const text = await this.finish(state, reaches);
      return { text, finished: true, did, log: [...log, `Finished: ${count(state.folders.length)} read. The whole dream is one change in Rewind.`] };
    }
    log.push(`Next: ${state.folders[state.at]} (folder ${state.at + 1} of ${state.folders.length}).`);
    return { text: [...notes, this.show(state, opening)].join("\n"), finished: false, did, log };
  }

  private inFolder(folder: string, rel: string): string {
    const found = readMemory(this.root, rel).path;
    if (parentOf(found) !== folder || isFolderMemory(found)) {
      throw new MemoryInputError(`"${found}" is not a memory in ${folder}/, the folder being dreamed now. Its own folder's turn comes.`);
    }
    return found;
  }

  private apply(state: State, folder: string, action: Action, removing: (rel: string) => void): Did[] {
    const lost = (before: string, after: string, dropped?: boolean) => {
      if (dropped) return;
      const missing = missingDetails(before, after);
      if (missing.length) {
        throw new MemoryInputError(
          `the new text leaves out ${missing.slice(0, 12).join(", ")}${missing.length > 12 ? `, and ${missing.length - 12} more` : ""}. ` +
            'Put them back, or send the action again with "dropped": true if they are meant to go.',
        );
      }
    };
    switch (action.do) {
      case "shorten": {
        const rel = this.inFolder(folder, action.path);
        const was = readMemory(this.root, rel).content;
        const next = `${action.content.trim()}\n`;
        if (wordCount(next) >= wordCount(was)) throw new MemoryInputError("the new text is not shorter than the memory.");
        lost(was, next, action.dropped);
        modifyMemory(this.root, rel, next);
        state.counts.shortened++;
        state.changed.push(rel);
        return [{ type: "modify", path: rel }];
      }
      case "split": {
        const rel = this.inFolder(folder, action.path);
        const was = readMemory(this.root, rel).content;
        const parts = action.parts.map((part) => ({ rel: `${folder}/${kebab(part.name)}.md`, content: `${part.content.trim()}\n` }));
        if (parts.length < 2) throw new MemoryInputError("a split needs two or more parts.");
        if (parts.some((part) => part.rel === `${folder}/.md` || !part.content.trim())) throw new MemoryInputError("every part needs a name and content.");
        if (new Set(parts.map((part) => part.rel)).size !== parts.length) throw new MemoryInputError("each part needs a name of its own.");
        const files = listFiles(this.root);
        const taken = parts.find((part) => part.rel !== rel && files.includes(part.rel));
        if (taken) throw new MemoryInputError(`there is already a memory at "${taken.rel}". Give that part another name.`);
        lost(was, parts.map((part) => part.content).join("\n"), action.dropped);
        const did: Did[] = [];
        // The first part takes the memory's place, so links to it still lead somewhere.
        const [first, ...rest] = parts as [(typeof parts)[number], ...typeof parts];
        let firstRel = rel;
        if (first.rel !== rel) {
          removing(rel);
          const moved = moveMemory(this.root, rel, first.rel);
          firstRel = moved.to;
          did.push({ type: "move", from: moved.from, to: moved.to, touched: moved.touched.filter((p) => p !== moved.to) });
        }
        modifyMemory(this.root, firstRel, first.content);
        did.push({ type: "modify", path: firstRel });
        for (const part of rest) {
          const made = createMemory(this.root, part.rel, part.content);
          did.push({ type: "write", path: made.path, touched: made.touched.filter((p) => p !== made.path) });
          state.seen.push(made.path);
        }
        state.seen.push(firstRel);
        state.counts.split++;
        state.changed.push(firstRel, ...rest.map((part) => part.rel));
        return did;
      }
      case "group": {
        const name = kebab(action.folder);
        if (!name) throw new MemoryInputError("give the new subfolder a name.");
        if (!action.about.trim()) throw new MemoryInputError('say what the subfolder holds, in "about".');
        const rels = [...new Set(action.paths.map((p) => this.inFolder(folder, p)))];
        if (rels.length < 2) throw new MemoryInputError("a group needs two or more memories from this folder.");
        const target = `${folder}/${name}`;
        const did: Did[] = [];
        for (const rel of rels) {
          removing(rel);
          const moved = moveMemory(this.root, rel, target);
          did.push({ type: "move", from: moved.from, to: moved.to, touched: moved.touched.filter((p) => p !== moved.to) });
          state.changed.push(moved.to);
        }
        this.setOwnLine(target, action.about);
        did.push({ type: "modify", path: folderMemoryOf(target) });
        state.counts.grouped++;
        return did;
      }
      case "move": {
        const rel = this.inFolder(folder, action.path);
        removing(rel);
        const moved = moveMemory(this.root, rel, action.to);
        state.counts.moved++;
        state.changed.push(moved.to);
        return [{ type: "move", from: moved.from, to: moved.to, touched: moved.touched.filter((p) => p !== moved.to) }];
      }
      case "merge": {
        // Memories about the same thing are often filed apart, so they may sit in any folder.
        const rels = [...new Set(action.paths.map((p) => readMemory(this.root, p).path))];
        if (rels.length < 2) throw new MemoryInputError("a merge needs two or more different memories.");
        if (rels.some((rel) => rel === CORE || isFolderMemory(rel))) throw new MemoryInputError("core and folders' own memories are not merged.");
        const next = `${action.content.trim()}\n`;
        if (!action.content.trim()) throw new MemoryInputError("give the merged memory's text in content.");
        lost(rels.map((rel) => readMemory(this.root, rel).content).join("\n"), next, action.dropped);
        const [kept, ...gone] = rels as [string, ...string[]];
        const keptName = kept.split("/").pop()!.replace(/\.md$/, "");
        modifyMemory(this.root, kept, next);
        // Links to the memories that go now lead to the one kept.
        const files = listFiles(this.root);
        const resolve = linkResolver(files);
        const did: Did[] = [{ type: "modify", path: kept }];
        for (const file of files) {
          if (gone.includes(file)) continue;
          const was = fs.readFileSync(this.abs(file), "utf8");
          const relink = (line: string) =>
            line.replace(/\[\[([^\[\]\n]+?)\]\]/g, (whole, inner: string) => {
              const [target = "", alias] = inner.split("|");
              const to = resolve(target.split("#")[0]!.trim());
              return to.ok && gone.includes(to.path) ? `[[${keptName}${alias ? `|${alias}` : ""}]]` : whole;
            });
          // A folder's list of what it holds is left for the delete below, which takes the entry out.
          let now = was
            .split("\n")
            .map((line) => (isFolderMemory(file) && /^\s*[-*+]\s*\[\[/.test(line) ? line : relink(line)))
            .join("\n");
          // In the memory kept, a line that only pointed to a part now points to itself: it goes.
          if (file === kept) now = now.split("\n").filter((line) => !/^\s*(More:\s*)?(\[\[[^\]]+\]\][,\s]*)+$/.test(line) || !line.includes(`[[${keptName}`)).join("\n");
          if (now !== was) {
            fs.writeFileSync(this.abs(file), now);
            if (file !== kept) did.push({ type: "modify", path: file });
          }
        }
        for (const rel of gone) {
          removing(rel);
          const result = deleteMemory(this.root, rel, trashDir(this.home));
          did.push(...result.touched.map((p) => ({ type: "modify" as const, path: p })));
        }
        state.counts.merged = (state.counts.merged ?? 0) + 1;
        state.changed.push(kept);
        return did;
      }
      case "describe": {
        if (!action.about.trim()) throw new MemoryInputError('say what the folder holds, in "about".');
        this.setOwnLine(folder, action.about);
        state.counts.described++;
        return [{ type: "modify", path: folderMemoryOf(folder) }];
      }
    }
  }

  /** Put a folder's own line under its heading, in place of any it had. */
  private setOwnLine(folder: string, about: string): void {
    const rel = folderMemoryOf(folder);
    const lines = fs.readFileSync(this.abs(rel), "utf8").split("\n");
    const heading = lines.findIndex((line) => /^\s*#/.test(line));
    const head = heading === -1 ? [] : lines.slice(0, heading + 1);
    const list = lines.slice(heading + 1).filter((line) => /^\s*[-*+]\s*\[\[/.test(line));
    const next = [...head, "", about.trim().replace(/\s+/g, " "), "", ...list, ""].join("\n").replace(/^\n+/, "");
    if (next !== lines.join("\n")) fs.writeFileSync(this.abs(rel), next);
  }

  /** End: keep the dream as one change, check each changed memory can still be found, and say what was done. */
  private async finish(state: State, reaches: (title: string, rel: string) => Promise<boolean>): Promise<string> {
    const before = new Map<string, string>();
    const walk = (dir: string, prefix: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) walk(path.join(dir, entry.name), `${prefix}${entry.name}/`);
        else if (entry.name.endsWith(".md")) before.set(prefix + entry.name, fs.readFileSync(path.join(dir, entry.name), "utf8"));
      }
    };
    walk(this.beforeDir, "");
    const c = state.counts;
    const total = c.shortened + c.split + c.grouped + c.moved + c.described + (c.merged ?? 0);
    try {
      this.rewind.record(before, state.by, `dream (${total} ${total === 1 ? "change" : "changes"})`);
    } catch {
      // The dream itself went through. Not being able to rewind it must not fail it.
    }
    const files = listFiles(this.root);
    const lostWay: string[] = [];
    for (const rel of [...new Set(state.changed)].filter((p) => files.includes(p))) {
      const title = describe(rel, fs.readFileSync(this.abs(rel), "utf8"));
      try {
        if (!(await reaches(title, rel))) lostWay.push(rel);
      } catch {
        // Search is not available: nothing to check with.
      }
    }
    fs.rmSync(this.dir, { recursive: true, force: true });
    const said = [
      `Dream finished: ${state.folders.length} ${state.folders.length === 1 ? "folder" : "folders"} read.`,
      total === 0
        ? "Nothing needed changing."
        : `Shortened ${c.shortened}, split ${c.split}, grouped ${c.grouped}, moved ${c.moved}, described ${c.described}, merged ${c.merged ?? 0}.`,
    ];
    if (lostWay.length) said.push(`A search for its own title does not reach: ${lostWay.join(", ")}. Tell the user.`);
    return said.join("\n");
  }
}
