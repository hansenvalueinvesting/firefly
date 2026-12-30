import fs from "node:fs";
import path from "node:path";
import { dayOf } from "./dates.js";
import {
  CORE,
  LONG_CORE_WORDS,
  LONG_WORDS,
  MemoryInputError,
  createMemory,
  deleteMemory,
  describe,
  editMemory,
  folderMemoryOf,
  foldersOf,
  isFolderMemory,
  linkResolver,
  listFiles,
  modifyMemory,
  moveFolder,
  moveMemory,
  normalizePath,
  ownCore,
  readMemory,
  wordCount,
  writeMemory,
} from "./memory.js";
import type { Rewind } from "./rewind.js";

/**
 * Dreaming: a review of the whole memory. The agent reads it one folder at a
 * time, one branch after another, the deepest folders of each branch first,
 * and cleans up as it goes. It keeps folders sorted (split, group, move) and
 * memories short and true (edit). Each time a branch has been read, and at
 * the end, core is reviewed while what was read is still fresh: core must
 * stay an accurate picture of what matters most.
 * The agent decides; firefly shows each step, checks each answer and does
 * the filing.
 *
 * A dream can stop at any call and go on later, in another session: where it
 * is, and the memory as it was before it began, are kept beside the memory.
 * When it ends, the whole dream is one change that rewind can take back.
 */

/** About how many words of memories are shown in one step. A folder that holds more is read in parts. */
export const PAGE_WORDS = 2500;

export type Action =
  | { do: "split"; path: string; parts: Array<{ name: string; content: string }>; about?: string; dropped?: boolean }
  | { do: "group"; folder: string; about: string; paths: string[] }
  | { do: "move"; path: string; to: string; about?: string }
  | { do: "merge"; path: string; into: string; about?: string }
  | { do: "rename"; path: string; name: string }
  | ({ do: "edit"; path: string; merge?: string[]; dropped?: boolean } & Change)
  | ({ do: "core"; dropped?: boolean } & Change);

/** New text for a memory: either its whole text, or one part of it and what goes in that part's place. */
export interface Change {
  content?: string;
  old_text?: string;
  new_text?: string;
}

/** When a memory was saved and last changed, if firefly knows. */
export type When = (rel: string) => { saved: string; changed: string } | undefined;

/** What an action did, for the activity log and the map. */
export type Did =
  | { type: "modify"; path: string }
  | { type: "write"; path: string; touched: string[] }
  /** `moved`: when a whole folder moved, every file in it at its new path. */
  | { type: "move"; from: string; to: string; touched: string[]; moved?: string[] };

interface State {
  started: string;
  by: string;
  /** Every folder to visit: branch by branch, a folder's subfolders before the folder itself. */
  folders: string[];
  at: number;
  /** Memories of the folder at `at` that have been shown. */
  seen: string[];
  /** Memories shown in the last step: the ones the next answer is about. */
  shown: string[];
  /** How many of each action were done. */
  counts: Record<string, number>;
  /** Memories the dream changed or made, checked at the end. */
  changed: string[];
  /** Set while core is the step shown and not yet answered. */
  core?: "shown";
  /** The folder the dream was at when core was last reviewed. */
  coreFrom?: number;
  /** True when memories have been read since core was last reviewed. */
  readSinceCore?: boolean;
  /** True once core has been reviewed in this dream. */
  coreEver?: boolean;
  /** Folders whose subfolders have been shown for sorting, on the way down into them. */
  sorted?: string[];
  /** Set while a folder's subfolders are the step shown and not yet answered: that folder. */
  layer?: string;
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
  "How to dream: a dream is a review of the whole memory. Read what is shown, then call dream(actions). Each action is one of:\n" +
  `- {"do":"split","path":"...","parts":[{"name":"example-name","content":"# Title\\n\\n..."}]}: for a memory over ${LONG_WORDS} words, or about more than one thing. Each part is a memory of its own, in the same folder.\n` +
  '- {"do":"group","folder":"example-folder","about":"a brief description of what it holds","paths":["...","..."]}: for three or more memories here about the same thing. They move into that new subfolder.\n' +
  '- {"do":"move","path":"...","to":"peripheral/example_folder"}: for a memory that belongs in another folder. With a folder as path, such as "peripheral/example_topic", that whole folder and everything in it moves into the folder in "to". A folder in "to" that does not exist yet is made.\n' +
  '- {"do":"merge","path":"peripheral/example_a","into":"peripheral/example_b"}: for two folders that hold the same kind of thing. Everything in the first moves into the second, and the first is gone. Merging a folder into the folder it sits in takes that layer out.\n' +
  '- {"do":"rename","path":"peripheral/example_folder","name":"new-name"}: for a folder whose name does not say what it holds.\n' +
  'Before the dream goes down into a folder\'s subfolders it shows them, to be sorted first: things about the same person, project or subject belong in one folder, not scattered. ' +
  'Split and group work on the folder shown; move, merge and rename work on any memory or folder, wherever it is, whenever a folder is shown. firefly keeps each folder\'s list of what it holds. Add "about" to a split or a move to describe briefly what the folder the memories land in holds, when it has no description or its description is no longer right.\n' +
  '- {"do":"edit","path":"...","old_text":"the exact words to change","new_text":"what goes in their place"}: for a memory, in any folder, that says something that is no longer true or that a later memory corrects, repeats itself, or lacks something. Only that part changes. An empty new_text takes the words out; an empty old_text adds new_text at the end. To rewrite the whole memory instead, such as one that runs long, give "content":"the memory\'s whole new text" in place of old_text and new_text. Keep every fact, name, number and date that is still true. Add "merge":["...","..."] to fold other memories about the same thing into it: they are removed, and links to them lead here. For a folder\'s own memory, content is its brief description.\n' +
  '- {"do":"core","old_text":"...","new_text":"..."} or {"do":"core","content":"core\'s whole new text"}: core is read whole before every reply. It is changed the same two ways. The dream shows it for review each time a main folder of the memory has been read, and at the end.\n' +
  'firefly refuses a split, a merge or a whole new text that leaves out a name, number, date or link the old text had, and lists them. Put them back, or send the action again with "dropped": true when they are meant to go.\n' +
  "Send an empty list when nothing needs changing. Change what makes the memory truer, quicker to read or easier to find, and leave the rest.";

const LAYER_STEP =
  "Before the dream reads these folders, sort them. What is about the same person, project or subject belongs in one folder: " +
  "merge two folders that hold the same kind of thing; move folders that are parts of one thing into one folder for it (a folder that does not exist yet is made); " +
  "rename a folder whose name does not say what it holds; move a memory lying loose here into the folder it belongs in; and merge a folder that adds nothing into the folder it sits in. " +
  "Leave alone what is already in order.";

/** How many of a subfolder's memories are named when its layer is shown. */
const LAYER_TITLES = 12;

const CORE_STEP =
  "Core is read whole before every reply, so it must always give an accurate whole picture of what matters most: " +
  "who the user is, what they do and are working on now, and the standing rules. " +
  "From what this dream has read, add what is missing, correct what is no longer true, and take out what is no longer important enough to be read every time. " +
  `Keep it under ${LONG_CORE_WORDS} words. When it is over, take out what is not needed in every session, and move details into memories of their own, ` +
  "leaving a [[link]] to each in core: add them to a memory that is already there with an edit action, or save a new one with remember(topic, content), which works during a dream.";

/** How far a dream has got, for the map: the paths walked so far and what is being read now. */
export interface DreamProgress {
  /** When the dream last took a step. */
  at: string;
  /** Memories and folders' own memories already read. */
  read: string[];
  /** What the agent was shown last. */
  now: string[];
  /** True when the agent that was dreaming has left, or has turned to something else. */
  stopped?: boolean;
}

export interface DreamReply {
  text: string;
  /** True when the dream has ended and its report is the text. */
  finished: boolean;
  did: Did[];
  /** What this call did, in plain lines, for the activity log. */
  log: string[];
}

/** One action as the activity log tells it. */
function told(action: Action): string {
  switch (action.do) {
    case "split":
      return `Split ${action.path} into ${action.parts.length} memories.`;
    case "group":
      return `Grouped ${action.paths.length} memories into a new folder, ${action.folder}.`;
    case "move":
      return `Moved ${action.path} to ${action.to}.`;
    case "merge":
      return `Merged the folder ${action.path} into ${action.into}.`;
    case "rename":
      return `Renamed the folder ${action.path} to ${action.name}.`;
    case "edit":
      return action.merge?.length ? `Edited ${action.path}, with ${action.merge.join(", ")} merged into it.` : `Edited ${action.path}.`;
    default:
      return "Edited core.";
  }
}

export class Dream {
  private readonly dir: string;
  private readonly stateFile: string;
  private readonly beforeDir: string;
  /** The session that took the dream's last step, since this server started. */
  private dreamer?: string;
  /** True once that session has done something other than dream. */
  private left = false;

  /** A session took a step of the dream. */
  steppedBy(session: string): void {
    this.dreamer = session;
    this.left = false;
  }

  /** A session did something other than dream: if it was the one dreaming, it has stopped. */
  elsewhere(session: string): void {
    if (session === this.dreamer) this.left = true;
  }

  /** Whether the agent that was dreaming has stopped: it turned to something else, or is no longer connected. */
  stopped(connected: (session: string) => boolean): boolean {
    return this.dreamer !== undefined && (this.left || !connected(this.dreamer));
  }

  /**
   * @param home    the firefly's folder: the dream keeps its place in <home>/dream
   * @param root    the memory folder
   * @param rewind  where the finished dream is kept as one change
   * @param when    says when a memory was saved and last changed, shown beside it
   */
  constructor(
    home: string,
    private readonly root: string,
    private readonly rewind: Rewind,
    private readonly when?: When,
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

  /** Where the dream under way has got to, or undefined when there is none. */
  progress(): DreamProgress | undefined {
    const state = this.load();
    if (!state) return undefined;
    let at = state.started;
    try {
      at = fs.statSync(this.stateFile).mtime.toISOString();
    } catch {
      // The dream ended just now.
    }
    const files = listFiles(this.root);
    const open = state.folders[state.at];
    const waiting = new Set(state.folders.slice(state.at));
    // Folders behind the dream have been read, and so have those it made on the way.
    const folders = foldersOf(files).filter((folder) => folder && !waiting.has(folder));
    const done = new Set(folders);
    const read = [
      ...folders.map(folderMemoryOf),
      ...files.filter((rel) => rel !== CORE && !isFolderMemory(rel) && (done.has(parentOf(rel)) || (parentOf(rel) === open && state.seen.includes(rel)))),
      ...(state.coreEver ? [CORE] : []),
    ];
    let now = state.shown.filter((rel) => files.includes(rel));
    if (state.core === "shown") now = [CORE];
    else if (state.layer) now = [folderMemoryOf(state.layer)];
    else if (!now.length && open) now = [folderMemoryOf(open)];
    return { at, read: read.filter((rel) => !now.includes(rel)), now };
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
    // One branch at a time, so what belongs together is read together and core can be reviewed after each.
    const all = foldersOf(files).filter(Boolean).sort();
    const walk = (folder: string): string[] => [...all.filter((f) => parentOf(f) === folder).flatMap(walk), folder];
    const folders = all.filter((f) => !all.includes(parentOf(f))).flatMap(walk);
    const state: State = {
      started: new Date().toISOString(),
      by,
      folders,
      at: 0,
      seen: [],
      shown: [],
      counts: { split: 0, grouped: 0, moved: 0, edited: 0, core: 0 },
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
    if (page.length) state.readSinceCore = true;
    state.seen.push(...page);
    // A folder with nothing to read is shown once: this marks it as shown.
    if (page.length === 0) state.seen.push("");
    this.save(state);

    const subfolders = state.folders.filter((f) => parentOf(f) === folder && fs.existsSync(this.abs(f)));
    const out: string[] = [];
    if (opening) out.push(HOW, "", "The whole memory:", this.map(), "");
    out.push(`Dream, folder ${state.at + 1} of ${state.folders.length}: ${folder}/${firstPart ? "" : " (next part)"}`);
    out.push(`This folder's own description: ${this.ownLine(folder) || "(none)"}`);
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
        out.push("", `=== ${rel} (${n} ${n === 1 ? "word" : "words"}${n > LONG_WORDS ? ", too long" : ""}${this.dated(rel)})`, content);
      }
    }
    out.push("", "Answer with dream(actions) for this folder, or an empty list if it is fine as it is.");
    return out.join("\n");
  }

  /** When a memory was saved and last changed, for the line above its text. */
  private dated(rel: string): string {
    const stamp = this.when?.(rel);
    if (!stamp) return "";
    const saved = dayOf(stamp.saved);
    const changed = dayOf(stamp.changed);
    return `, saved ${saved}${changed !== saved ? `, changed ${changed}` : ""}`;
  }

  /** The folder whose subfolders should be sorted now: the highest one above the folder the dream is at that has two or more and has not been shown yet. */
  private layerDue(state: State): string | undefined {
    const folders = foldersOf(listFiles(this.root));
    const parts = (state.folders[state.at] ?? "").split("/");
    for (let i = 1; i <= parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      if (!state.sorted?.includes(folder) && folders.filter((f) => parentOf(f) === folder).length >= 2) return folder;
    }
    return undefined;
  }

  /** A folder's subfolders, each with what it holds, to be sorted before the dream goes down into them. */
  private showLayer(state: State, folder: string, opening: boolean): string {
    state.layer = folder;
    state.shown = [];
    this.save(state);
    const files = listFiles(this.root);
    const folders = foldersOf(files);
    const titled = (rel: string) => `${rel.split("/").pop()} — ${describe(rel, fs.readFileSync(this.abs(rel), "utf8"))}`;
    const out: string[] = [];
    if (opening) out.push(HOW, "", "The whole memory:", this.map(), "");
    const subfolders = folders.filter((f) => parentOf(f) === folder).sort();
    out.push(`Dream, sorting folders: ${folder}/ holds ${subfolders.length} folders.`, LAYER_STEP, "");
    out.push(`This folder's own description: ${this.ownLine(folder) || "(none)"}`);
    for (const sub of subfolders) {
      const inside = this.memoriesIn(sub);
      const below = folders.filter((f) => parentOf(f) === sub).map((f) => `${f.split("/").pop()}/`);
      out.push("", `${sub}/ (${inside.length} ${inside.length === 1 ? "memory" : "memories"}${below.length ? `; subfolders: ${below.join(", ")}` : ""}) — ${this.ownLine(sub) || "(no description)"}`);
      for (const rel of inside.slice(0, LAYER_TITLES)) out.push(`  ${titled(rel)}`);
      if (inside.length > LAYER_TITLES) out.push(`  and ${inside.length - LAYER_TITLES} more`);
    }
    const loose = this.memoriesIn(folder);
    if (loose.length) {
      out.push("", `Memories loose in ${folder}/ (${loose.length}):`);
      for (const rel of loose) out.push(`- ${rel} — ${describe(rel, fs.readFileSync(this.abs(rel), "utf8"))}`);
    }
    out.push("", "Answer with dream(actions) for these folders, or an empty list if they are in order.");
    return out.join("\n");
  }

  /** True when core should be reviewed now: a main folder and all under it have been read, or every folder has. */
  private coreDue(state: State): boolean {
    if (state.at >= state.folders.length) return Boolean(state.readSinceCore) || !state.coreEver;
    if (!state.readSinceCore) return false;
    return state.folders.slice(state.coreFrom ?? 0, state.at).some((folder) => folder.split("/").length === 2);
  }

  /** Core in full, to be reviewed against what the dream has read. */
  private showCore(state: State, opening: boolean): string {
    state.core = "shown";
    this.save(state);
    let core = "";
    try {
      core = fs.readFileSync(this.abs(CORE), "utf8").trim();
    } catch {
      // No core file yet: the review can write the first one.
    }
    const n = wordCount(core);
    const last = state.at >= state.folders.length;
    const branch = state.folders.slice(state.coreFrom ?? 0, state.at).filter((folder) => folder.split("/").length === 2).pop();
    const out: string[] = [];
    if (opening) out.push(HOW, "", "The whole memory:", this.map(), "");
    out.push(last ? "Dream, last step: core." : `Dream, core: ${branch}/ and everything in it has been read.`);
    out.push(CORE_STEP, "", `=== ${CORE} (${n} ${n === 1 ? "word" : "words"}${n > LONG_CORE_WORDS ? ", too long" : ""}${this.dated(CORE)})`, core || "(empty)");
    out.push("", 'Answer with core actions, each {"do":"core","old_text":"...","new_text":"..."} for one part or {"do":"core","content":"core\'s whole new text"}, or with an empty list if core is right as it is.');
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
      log.push(`Started a dream: ${count(state.folders.length)} to read, branch by branch.`);
    } else if (actions === undefined) {
      log.push("Picked the dream up where it was left.");
      // Shown again from the start of the part last shown, for an agent picking the dream up.
      state.seen = state.seen.filter((rel) => !state!.shown.includes(rel));
      opening = true;
    } else {
      // When core was the step shown, the answer is about core, not a folder.
      const folder = state.core === "shown" ? undefined : state.layer ?? state.folders[state.at];
      const read = state.layer ? `Sorted the folders in ${state.layer}.` : `Read ${folder ?? "core"}.`;
      const refused: string[] = [];
      for (const action of actions) {
        try {
          // A folder moved by an earlier action may have taken the open one with it.
          did.push(...this.apply(state, folder && (state.layer ?? state.folders[state.at]), action, removing));
          log.push(told(action));
        } catch (err) {
          log.push(`Refused: ${action.do}${"path" in action ? ` ${action.path}` : ""}. ${err instanceof Error ? err.message : String(err)}`);
          refused.push(`- ${action.do}${"path" in action ? ` ${action.path}` : ""}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      this.save(state);
      if (refused.length) {
        // Nothing moves on until the answer is right: what was refused can be sent again, corrected.
        return {
          text: `Not done:\n${refused.join("\n")}\nSend those again, corrected, or dream(actions: []) to leave them and go on.`,
          finished: false,
          did,
          log: [read, ...log],
        };
      }
      log.unshift(read, ...(actions.length ? [] : ["Left it as it is."]));
      if (state.core === "shown") {
        delete state.core;
        state.coreFrom = state.at;
        state.readSinceCore = false;
        state.coreEver = true;
      }
      if (state.layer) {
        state.sorted = [...(state.sorted ?? []), state.layer];
        delete state.layer;
      }
      this.settle(state);
    }

    if (state.core === "shown" || this.coreDue(state)) {
      log.push(state.at >= state.folders.length ? "Next: core, the last step." : "Next: core.");
      return { text: this.showCore(state, opening), finished: false, did, log };
    }
    if (state.at >= state.folders.length) {
      const text = await this.finish(state, reaches);
      return { text, finished: true, did, log: [...log, `Finished: ${count(state.folders.length)} read. The whole dream is one change in Rewind.`] };
    }
    const layer = state.layer ?? this.layerDue(state);
    if (layer) {
      log.push(`Next: the folders in ${layer}, to be sorted.`);
      return { text: this.showLayer(state, layer, opening), finished: false, did, log };
    }
    log.push(`Next: ${state.folders[state.at]} (folder ${state.at + 1} of ${state.folders.length}).`);
    return { text: [...notes, this.show(state, opening)].join("\n"), finished: false, did, log };
  }

  private inFolder(folder: string, rel: string): string {
    const found = readMemory(this.root, rel).path;
    if (isFolderMemory(found)) throw new MemoryInputError(`"${parentOf(found)}" is a folder: it can be moved, but not split or grouped.`);
    if (parentOf(found) !== folder) {
      throw new MemoryInputError(`"${found}" is not a memory in ${folder}/, the folder being dreamed now. Its own folder's turn comes.`);
    }
    return found;
  }

  /** Refuses new text that leaves out a detail the old text had, unless the agent says it is meant to go. */
  private lost(before: string, after: string, dropped?: boolean): void {
    if (dropped) return;
    const missing = missingDetails(before, after);
    if (missing.length) {
      throw new MemoryInputError(
        `the new text leaves out ${missing.slice(0, 12).join(", ")}${missing.length > 12 ? `, and ${missing.length - 12} more` : ""}. ` +
          'Put them back, or send the action again with "dropped": true if they are meant to go.',
      );
    }
  }

  private apply(state: State, open: string | undefined, action: Action, removing: (rel: string) => void): Did[] {
    const bump = (what: string) => (state.counts[what] = (state.counts[what] ?? 0) + 1);
    if (action.do === "core") return this.editCore(state, action, action.dropped);
    if (action.do === "edit") return this.edit(state, action, removing);
    // Split, group and move sort the folder being read.
    if (open === undefined) throw new MemoryInputError("this step is core: only core and edit work here. Split, group and move wait for their folder's turn.");
    const folder = open;
    /** A folder's own line, set by the action that changed what the folder holds. */
    const about = (target: string, line: string | undefined): Did[] => {
      if (!line?.trim()) return [];
      this.setOwnLine(target, line);
      return [{ type: "modify", path: folderMemoryOf(target) }];
    };
    switch (action.do) {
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
        this.lost(was, parts.map((part) => part.content).join("\n"), action.dropped);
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
        bump("split");
        state.changed.push(firstRel, ...rest.map((part) => part.rel));
        did.push(...about(folder, action.about));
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
        did.push(...about(target, action.about));
        bump("grouped");
        return did;
      }
      case "move": {
        const named = readMemory(this.root, action.path).path;
        if (isFolderMemory(named)) {
          const moved = this.moveWhole(state, parentOf(named), normalizePath(action.to), removing);
          bump("moved");
          return [moved, ...about(parentOf(parentOf(moved.to)), action.about)];
        }
        const files = listFiles(this.root);
        removing(named);
        const moved = moveMemory(this.root, named, action.to);
        // One that has not been read yet is read in its new folder.
        if (parentOf(named) !== folder) this.visitNew(state, files);
        bump("moved");
        state.changed.push(moved.to);
        return [
          { type: "move", from: moved.from, to: moved.to, touched: moved.touched.filter((p) => p !== moved.to) },
          ...about(parentOf(moved.to), action.about),
        ];
      }
      case "rename": {
        const from = this.folderAt(action.path);
        const name = kebab(action.name);
        if (!name) throw new MemoryInputError("give the folder's new name.");
        const moved = this.moveWhole(state, from, parentOf(from), removing, name);
        bump("moved");
        return [moved];
      }
      case "merge": {
        const did = this.mergeFolder(state, this.folderAt(action.path), this.folderAt(action.into), removing);
        bump("moved");
        return [...did, ...about(this.folderAt(action.into), action.about)];
      }
    }
  }

  /** The folder an action names, by its path or its own memory's. */
  private folderAt(input: string): string {
    const named = readMemory(this.root, input).path;
    if (!isFolderMemory(named)) throw new MemoryInputError(`"${named}" is a memory, not a folder.`);
    return parentOf(named);
  }

  /** The dream's own record follows a folder to its new place. */
  private follow(state: State, from: string, to: string): void {
    const next = (folder: string) => (folder === from || folder.startsWith(`${from}/`) ? `${to}${folder.slice(from.length)}` : folder);
    state.folders = state.folders.map(next);
    if (state.sorted) state.sorted = state.sorted.map(next);
    if (state.layer) state.layer = next(state.layer);
  }

  /** Everything in one folder moves into another, and the first is gone. Links to it lead to the second. */
  private mergeFolder(state: State, from: string, into: string, removing: (rel: string) => void): Did[] {
    if (from === "peripheral") throw new MemoryInputError("the peripheral folder holds all other memories and stays where it is.");
    if (into === from) throw new MemoryInputError("that is the same folder.");
    if (into.startsWith(`${from}/`)) throw new MemoryInputError(`"${into}" is inside "${from}". Merge it into "${from}" instead, or move it out first.`);
    const files = listFiles(this.root);
    const memories = this.memoriesIn(from);
    const subfolders = foldersOf(files).filter((f) => parentOf(f) === from);
    const last = (rel: string) => rel.split("/").pop()!;
    // Checked before anything moves, so a merge is done whole or not at all.
    const taken = [
      ...memories.filter((rel) => files.includes(`${into}/${last(rel)}`)).map((rel) => `${into}/${last(rel)}`),
      ...subfolders.filter((f) => fs.existsSync(this.abs(`${into}/${last(f)}`))).map((f) => `${into}/${last(f)}/`),
    ];
    if (taken.length) {
      throw new MemoryInputError(`both folders hold ${taken.join(", ")}. Merge those two first (edit with "merge" for memories, merge for folders), or rename one.`);
    }
    const did: Did[] = [];
    for (const rel of memories) {
      removing(rel);
      const moved = moveMemory(this.root, rel, into);
      did.push({ type: "move", from: moved.from, to: moved.to, touched: moved.touched.filter((p) => p !== moved.to) });
      state.seen = state.seen.map((seen) => (seen === moved.from ? moved.to : seen));
    }
    for (const sub of subfolders) {
      for (const rel of files) if (rel.startsWith(`${sub}/`)) removing(rel);
      const to = `${into}/${last(sub)}`;
      const result = moveFolder(this.root, sub, to);
      this.follow(state, sub, to);
      did.push({ type: "move", from: result.from, to: result.to, touched: result.touched.filter((rel) => rel !== result.to), moved: result.moved.map((m) => m.to) });
    }
    const own = folderMemoryOf(from);
    did.push(...this.pointTo([own], folderMemoryOf(into)).map((p) => ({ type: "modify" as const, path: p })));
    removing(own);
    did.push(...deleteMemory(this.root, own).touched.map((p) => ({ type: "modify" as const, path: p })));
    return did;
  }

  /** Links to memories that go now lead to the one kept. Returns the other memories this changed. */
  private pointTo(gone: string[], kept: string): string[] {
    const keptName = kept.split("/").pop()!.replace(/\.md$/, "");
    const files = listFiles(this.root);
    const resolve = linkResolver(files);
    const changed: string[] = [];
    for (const file of files) {
      if (gone.includes(file)) continue;
      const text = fs.readFileSync(this.abs(file), "utf8");
      const relink = (line: string) =>
        line.replace(/\[\[([^\[\]\n]+?)\]\]/g, (whole, inner: string) => {
          const [target = "", alias] = inner.split("|");
          const to = resolve(target.split("#")[0]!.trim());
          return to.ok && gone.includes(to.path) ? `[[${keptName}${alias ? `|${alias}` : ""}]]` : whole;
        });
      // A folder's list of what it holds is left for the delete that follows, which takes the entry out.
      let now = text
        .split("\n")
        .map((line) => (isFolderMemory(file) && /^\s*[-*+]\s*\[\[/.test(line) ? line : relink(line)))
        .join("\n");
      // In the memory kept, a line that only pointed to a part now points to itself: it goes.
      if (file === kept) now = now.split("\n").filter((line) => !/^\s*(More:\s*)?(\[\[[^\]]+\]\][,\s]*)+$/.test(line) || !line.includes(`[[${keptName}`)).join("\n");
      if (now !== text) {
        fs.writeFileSync(this.abs(file), now);
        if (file !== kept) changed.push(file);
      }
    }
    return changed;
  }

  /** Folders made since `files` was listed join the dream's walk, before peripheral itself. */
  private visitNew(state: State, files: string[]): void {
    const known = new Set([...foldersOf(files), ...state.folders]);
    const made = foldersOf(listFiles(this.root)).filter((folder) => folder && !known.has(folder)).sort().reverse();
    const last = state.folders.indexOf("peripheral");
    state.folders.splice(last > state.at ? last : state.folders.length, 0, ...made);
  }

  /** Moves a folder with everything in it into another folder, made if need be. The dream's place follows it. */
  private moveWhole(state: State, from: string, parent: string, removing: (rel: string) => void, name = from.split("/").pop()!): Extract<Did, { type: "move" }> {
    if (!parent.startsWith("peripheral/") && parent !== "peripheral") throw new MemoryInputError('"to" must be a folder in peripheral/, such as "peripheral/example_folder".');
    if (parent.endsWith(".md")) throw new MemoryInputError('a folder moves into a folder: give "to" without .md.');
    if (from === "peripheral") throw new MemoryInputError("the peripheral folder holds all other memories and stays where it is.");
    if (parent === from || parent.startsWith(`${from}/`)) throw new MemoryInputError("a folder cannot be moved into itself.");
    const to = `${parent}/${name}`;
    if (to === from) throw new MemoryInputError("that is where the folder already is.");
    if (fs.existsSync(this.abs(to))) throw new MemoryInputError(`there is already a folder at "${to}". To put the two together, merge "${from}" into it.`);
    const files = listFiles(this.root);
    const made: string[] = [];
    if (!fs.existsSync(this.abs(folderMemoryOf(parent)))) {
      const name = parent.split("/").pop()!.replace(/[-_]+/g, " ").trim();
      const title = name.charAt(0).toUpperCase() + name.slice(1);
      made.push(...writeMemory(this.root, folderMemoryOf(parent), `# ${title}\n\n`, title).touched);
    }
    for (const rel of files) if (rel.startsWith(`${from}/`)) removing(rel);
    const result = moveFolder(this.root, from, to);
    const places = new Map(result.moved.map((m) => [m.from, m.to]));
    const follow = (rel: string) => places.get(rel) ?? rel;
    this.follow(state, from, to);
    state.seen = state.seen.map(follow);
    state.shown = state.shown.map(follow);
    state.changed = state.changed.map(follow);
    this.visitNew(state, files);
    return {
      type: "move",
      from: result.from,
      to: result.to,
      touched: [...new Set([...made, ...result.touched])].filter((rel) => rel !== result.to),
      moved: result.moved.map((m) => m.to),
    };
  }

  /**
   * Writes a memory's new text: the whole of it, or one part changed. Refuses
   * a whole new text that loses a detail of the old text, and any text that
   * loses a detail of `also` (memories being merged in), and then leaves the
   * memory as it was.
   */
  private rewrite(rel: string, change: Change, also: string[], dropped?: boolean): boolean {
    const whole = change.content !== undefined;
    if (whole === (change.old_text !== undefined || change.new_text !== undefined)) {
      throw new MemoryInputError('give either "old_text" and "new_text", to change one part, or "content", the whole new text.');
    }
    const file = this.abs(rel);
    const was = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    let next: string;
    if (whole) {
      next = `${change.content!.trim()}\n`;
      if (rel === CORE) next = ownCore(next);
    } else {
      // editMemory writes: the text it made is checked below and taken back if it fails.
      next = editMemory(this.root, rel, change.old_text ?? "", change.new_text ?? "").content;
    }
    try {
      if (!next.trim()) {
        throw new MemoryInputError('that would leave nothing. A memory is not emptied: when it is no longer needed on its own, merge it into another with "merge".');
      }
      // A part names the very words that go, so only a whole new text can lose a detail by accident.
      this.lost([...(whole ? [was] : []), ...also].join("\n"), next, dropped);
    } catch (err) {
      if (!whole) fs.writeFileSync(file, was);
      throw err;
    }
    if (whole && next !== was) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, next);
    }
    return next.trim() !== was.trim();
  }

  /** Core's own part: one part changed, or rewritten whole. firefly's block is never stored. */
  private editCore(state: State, change: Change, dropped?: boolean): Did[] {
    if (!this.rewrite(CORE, change, [], dropped)) throw new MemoryInputError("that is what core already says. Send an empty list to leave it.");
    state.counts.core = (state.counts.core ?? 0) + 1;
    return [{ type: "modify", path: CORE }];
  }

  /** A memory in any folder: one part changed, or rewritten whole, with others about the same thing folded into it. */
  private edit(state: State, action: Extract<Action, { do: "edit" }>, removing: (rel: string) => void): Did[] {
    const kept = readMemory(this.root, action.path).path;
    if (kept === CORE) {
      if (action.merge?.length) throw new MemoryInputError("nothing is merged into core.");
      return this.editCore(state, action, action.dropped);
    }
    const count = () => (state.counts.edited = (state.counts.edited ?? 0) + 1);
    if (isFolderMemory(kept)) {
      if (action.merge?.length) throw new MemoryInputError("nothing is merged into a folder's own memory.");
      // firefly keeps the heading and the list of what the folder holds: only the folder's line is the agent's.
      const line = (action.content ?? action.new_text ?? "")
        .split("\n")
        .filter((l) => l.trim() && !/^\s*#/.test(l) && !/^\s*[-*+]\s*\[\[/.test(l))
        .join(" ")
        .trim();
      if (!line) throw new MemoryInputError("for a folder's own memory, give in content a brief description of what the folder holds.");
      if (line === this.ownLine(parentOf(kept))) throw new MemoryInputError("that is what the folder's description already says.");
      this.setOwnLine(parentOf(kept), line);
      count();
      return [{ type: "modify", path: kept }];
    }
    // Memories about the same thing are often filed apart, so the ones merged in may sit in any folder.
    const gone = [...new Set((action.merge ?? []).map((p) => readMemory(this.root, p).path))].filter((rel) => rel !== kept);
    if (gone.some((rel) => rel === CORE || isFolderMemory(rel))) throw new MemoryInputError("core and folders' own memories are not merged into another memory.");
    const changed = this.rewrite(
      kept,
      action,
      gone.map((rel) => readMemory(this.root, rel).content),
      action.dropped,
    );
    if (!gone.length && !changed) throw new MemoryInputError("that is what the memory already says. Leave it out of the list.");
    const did: Did[] = [{ type: "modify", path: kept }];
    if (gone.length) {
      did.push(...this.pointTo(gone, kept).map((p) => ({ type: "modify" as const, path: p })));
      for (const rel of gone) {
        removing(rel);
        const result = deleteMemory(this.root, rel);
        did.push(...result.touched.map((p) => ({ type: "modify" as const, path: p })));
      }
    }
    count();
    state.changed.push(kept);
    return did;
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
    const n = (what: string) => c[what] ?? 0;
    const total = Object.values(c).reduce((sum, each) => sum + each, 0);
    // The copy from before the dream is the only one of what it merged away. If Rewind cannot
    // take it over, this throws, the copy stays, and the next call of dream tries again.
    this.rewind.catchUp(before, state.started);
    this.rewind.record(before, state.by, `dream (${total} ${total === 1 ? "change" : "changes"})`);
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
        : `Split ${n("split")}, grouped ${n("grouped")}, moved ${n("moved")}, edited ${n("edited")}. Core ${n("core") ? "changed" : "left as it is"}.`,
    ];
    if (lostWay.length) said.push(`A search for its own title does not reach: ${lostWay.join(", ")}. Tell the user.`);
    return said.join("\n");
  }
}
