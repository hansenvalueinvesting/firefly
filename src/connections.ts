import fs from "node:fs";
import path from "node:path";
import { CORE, extractLinks, isFolderMemory, linkResolver, listFiles } from "./memory.js";
import type { FireflyEvent } from "./sessions.js";

/**
 * The connections between memories: the map's dotted lines. Some are written,
 * as [[links]] in a memory's text. The rest firefly finds by itself, from what
 * the memories say and from how they have been used. Nothing found is ever
 * written into a memory: it is worked out again from the files and the
 * activity log.
 */
export type ConnectionKind = "link" | "mention" | "name" | "saved" | "read";

export interface Connection {
  /** The memory at the other end. */
  path: string;
  /** Every reason the two are connected, strongest first. */
  kinds: ConnectionKind[];
  /** The name or title that connects them, for "mention" and "name". */
  by?: string;
  /** How strong the connection is: the strongest kind's weight, plus a little for each further kind. */
  weight: number;
}

/** How much each kind counts, strongest first. */
export const WEIGHT: Record<ConnectionKind, number> = { link: 1, mention: 0.7, name: 0.5, saved: 0.4, read: 0.3 };
const ORDER: ConnectionKind[] = ["link", "mention", "name", "saved", "read"];
/** A name held by more memories than this says too little to connect them. */
const MANY = 5;
/** Saves, or reads, in one session with no gap longer than this are one piece of work. */
const TOGETHER_MS = 30 * 60 * 1000;
/** More memories than this in one run is a bulk load or a tidy-up, not one piece of work. */
const BULK = 8;
/** Read together in this many sessions before a line is drawn: once is chance. */
const READ_SESSIONS = 3;

/** Words that start with a capital for a reason other than being a name. */
const NOT_NAMES = new Set(
  (
    "monday tuesday wednesday thursday friday saturday sunday january february march april may june july august " +
    "september october november december the this that these those there then they what when where which who why how " +
    "and but for not yes also note notes todo done saved last changed"
  ).split(" "),
);

const titleOf = (file: string, content: string): string[] => {
  const heading = content.split("\n").find((line) => line.trim() !== "") ?? "";
  const fromHeading = heading.trim().startsWith("#") ? heading.replace(/^#+\s*/, "").trim() : "";
  const fromName = (file.split("/").pop() ?? "").replace(/\.md$/i, "").replace(/[-_]+/g, " ").trim();
  return [...new Set([fromHeading, fromName].map((t) => t.toLowerCase()).filter(Boolean))];
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whether the words of `phrase` appear in `text` as whole words, in order. */
const holds = (text: string, phrase: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escape(phrase).replace(/\s+/g, "[\\s-]+")}(?![\\p{L}\\p{N}])`, "iu").test(text);

/**
 * The names in a memory: codes such as "CW-900", and words that start with a
 * capital in the middle of a sentence. Headings and the first word of a
 * sentence are left out, since any word is capitalised there.
 */
export function namesIn(content: string): Set<string> {
  const names = new Set<string>();
  for (const line of content.split("\n")) {
    if (line.trim().startsWith("#")) continue;
    const text = line.replace(/\[\[[^\]]*\]\]/g, " ");
    for (const code of text.match(/[\p{L}\p{N}]+(?:[-.][\p{L}\p{N}]+)+/gu) ?? []) {
      // A code has a letter and a digit: dates, times and version numbers are not names.
      if (/\p{L}/u.test(code) && /\p{N}/u.test(code)) names.add(code.toLowerCase());
    }
    const word = /(^|[^\p{L}\p{N}])(\p{Lu}[\p{L}\p{N}]{2,})/gu;
    for (let m = word.exec(text); m; m = word.exec(text)) {
      const before = text.slice(0, m.index + m[1]!.length).trimEnd();
      // The start of a line, a sentence, a list item or a quotation capitalises any word.
      if (before === "" || /[.!?:;"“(\-–—*>|]$/.test(before)) continue;
      const name = m[2]!.toLowerCase();
      if (!NOT_NAMES.has(name)) names.add(name);
    }
  }
  return names;
}

type Found = Map<string, Map<string, { kinds: Set<ConnectionKind>; by?: string; reads?: number }>>;

/** Every connection between the memories under `root`, from the files and the activity log. */
export function findConnections(root: string, events: readonly FireflyEvent[] = []): Map<string, Connection[]> {
  const files = listFiles(root);
  const memories = files.filter((file) => file !== CORE && !isFolderMemory(file));
  const text = new Map<string, string>();
  for (const file of files) {
    try {
      text.set(file, fs.readFileSync(path.join(root, ...file.split("/")), "utf8"));
    } catch {
      // A file that cannot be read connects to nothing.
    }
  }
  const found: Found = new Map();
  const join = (a: string, b: string, kind: ConnectionKind, by?: string) => {
    if (a === b) return;
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      const mine = found.get(from) ?? new Map();
      found.set(from, mine);
      const held = mine.get(to) ?? { kinds: new Set<ConnectionKind>() };
      held.kinds.add(kind);
      if (by && !held.by) held.by = by;
      mine.set(to, held);
    }
  };

  // Written: a [[link]] in the text. A folder's own list of what it holds is the map's solid lines, not a link.
  const resolve = linkResolver(files);
  for (const file of files) {
    if (isFolderMemory(file)) continue;
    for (const link of extractLinks(text.get(file) ?? "")) {
      const to = resolve(link);
      if (to.ok) join(file, to.path, "link");
    }
  }

  // Mention: the text names another memory's title. One common word is not a title worth following.
  // A written link is already a line of its own, so its words are not also a mention.
  const bodies = new Map(memories.map((file) => [file, (text.get(file) ?? "").split("\n").slice(1).join("\n").replace(/\[\[[^\]]*\]\]/g, " ")]));
  // Which memories hold each word, so a title is only looked for where all its words are.
  const wordsOf = (t: string) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const holding = new Map<string, Set<string>>();
  for (const file of memories) {
    for (const word of new Set(wordsOf(bodies.get(file) ?? ""))) {
      const set = holding.get(word) ?? new Set<string>();
      set.add(file);
      holding.set(word, set);
    }
  }
  const naming = (file: string, title: string): string[] => {
    const sets = wordsOf(title).map((word) => holding.get(word));
    if (sets.length === 0 || sets.some((set) => !set)) return [];
    const [first, ...rest] = (sets as Array<Set<string>>).sort((x, y) => x.size - y.size);
    return [...first!].filter((other) => other !== file && rest.every((set) => set.has(other)) && holds(bodies.get(other) ?? "", title));
  };
  for (const file of memories) {
    for (const title of titleOf(file, text.get(file) ?? "")) {
      const count = title.split(/\s+/).length;
      if (count > 6) continue;
      if (count === 1 && (title.length < 4 || NOT_NAMES.has(title))) continue;
      const others = naming(file, title);
      // One word that many memories use is an ordinary word, not a title worth following.
      if (count === 1 && others.length > MANY) continue;
      for (const other of others) join(other, file, "mention", title);
    }
  }

  // Shared name: the same rare name or code in both. Where one memory is about that name, the rest connect to it alone.
  // Which memories have each word in their title, so a name is only looked for in the titles that could hold it.
  const titlesOf = new Map(memories.map((file) => [file, titleOf(file, text.get(file) ?? "")]));
  const titled = new Map<string, Set<string>>();
  for (const [file, mine] of titlesOf) {
    for (const word of new Set(mine.flatMap(wordsOf))) {
      const set = titled.get(word) ?? new Set<string>();
      set.add(file);
      titled.set(word, set);
    }
  }
  const holders = new Map<string, string[]>();
  for (const file of memories) {
    for (const name of namesIn(text.get(file) ?? "")) holders.set(name, [...(holders.get(name) ?? []), file]);
  }
  for (const [name, among] of holders) {
    if (among.length < 2 || among.length > MANY) continue;
    const about = [...(titled.get(name.split(/[-.]/)[0]!) ?? [])].filter((file) => titlesOf.get(file)!.some((title) => holds(title, name)));
    if (about.length) {
      for (const centre of about) for (const file of among) join(file, centre, "name", name);
    } else {
      for (let i = 0; i < among.length; i++) for (let j = i + 1; j < among.length; j++) join(among[i]!, among[j]!, "name", name);
    }
  }

  // Saved together and read together, from the activity log. A memory that moved keeps its history.
  const now = new Map<string, string>();
  const current = (file: string) => {
    let at = file;
    for (let hops = 0; now.has(at) && hops < 50; hops++) at = now.get(at)!;
    return at;
  };
  const live = new Set(memories);
  const saves = new Map<string, Array<{ at: number; file: string }>>();
  const reads = new Map<string, Array<{ at: number; file: string }>>();
  const moves: Array<{ from: string; to: string }> = [];
  for (const event of events) {
    if (event.type === "move" && event.from && event.path) moves.push({ from: event.from, to: event.path });
    if (!event.session || !event.path) continue;
    const into = event.type === "write" || event.type === "modify" ? saves : event.type === "enlighten" ? reads : undefined;
    if (!into) continue;
    into.set(event.session, [...(into.get(event.session) ?? []), { at: Date.parse(event.ts), file: event.path }]);
  }
  // A move of a folder moves everything in it.
  const seen = new Set<string>();
  for (const list of [...saves.values(), ...reads.values()]) for (const { file } of list) seen.add(file);
  for (const { from, to } of moves) {
    for (const file of seen) {
      const at = current(file);
      if (at === from) now.set(at, to);
      else if (at.startsWith(`${from}/`)) now.set(at, `${to}${at.slice(from.length)}`);
    }
  }
  const pairs = (list: Array<{ at: number; file: string }>, each: (a: string, b: string) => void) => {
    const here = list.map((e) => ({ at: e.at, file: current(e.file) })).filter((e) => live.has(e.file));
    // One piece of work: a run with no gap longer than TOGETHER_MS. A long run over many
    // memories is a bulk load or a tidy-up, which says nothing about what belongs together.
    const runs: string[][] = [];
    let last = -Infinity;
    for (const e of here) {
      if (e.at - last > TOGETHER_MS) runs.push([]);
      runs[runs.length - 1]!.push(e.file);
      last = e.at;
    }
    const done = new Set<string>();
    for (const run of runs) {
      const files = [...new Set(run)].sort();
      if (files.length > BULK) continue;
      for (let i = 0; i < files.length; i++) {
        for (let j = i + 1; j < files.length; j++) {
          const key = `${files[i]}\n${files[j]}`;
          if (done.has(key)) continue;
          done.add(key);
          each(files[i]!, files[j]!);
        }
      }
    }
  };
  for (const list of saves.values()) pairs(list, (a, b) => join(a, b, "saved"));
  const readCount = new Map<string, number>();
  for (const list of reads.values()) pairs(list, (a, b) => readCount.set(`${a}\n${b}`, (readCount.get(`${a}\n${b}`) ?? 0) + 1));
  for (const [key, count] of readCount) {
    if (count < READ_SESSIONS) continue;
    const [a, b] = key.split("\n") as [string, string];
    join(a, b, "read");
  }

  const out = new Map<string, Connection[]>();
  for (const [file, mine] of found) {
    const list = [...mine].map(([other, held]): Connection => {
      const kinds = ORDER.filter((kind) => held.kinds.has(kind));
      const weight = Math.min(1, WEIGHT[kinds[0]!] + 0.1 * (kinds.length - 1));
      return { path: other, kinds, ...(held.by ? { by: held.by } : {}), weight };
    });
    list.sort((a, b) => b.weight - a.weight || a.path.localeCompare(b.path));
    out.set(file, list);
  }
  return out;
}

/** Why two memories are connected, in a few words, for an agent or a person to read. */
export function whyOf(connection: Connection): string {
  const kind = connection.kinds.find((k) => k !== "link") ?? "link";
  switch (kind) {
    case "mention":
      return `names "${connection.by}"`;
    case "name":
      return `both name "${connection.by}"`;
    case "saved":
      return "saved together";
    case "read":
      return "often read together";
    default:
      return "linked";
  }
}

/**
 * The connections, kept until the memory or its use changes. Working them out
 * reads every memory, so it is done once and reused.
 */
export class Connections {
  private kept: Map<string, Connection[]> | undefined;

  constructor(
    private readonly root: string,
    private readonly events: () => readonly FireflyEvent[],
  ) {}

  /** Call when a memory has changed, or been read: the next question works them out again. */
  changed(): void {
    this.kept = undefined;
  }

  all(): Map<string, Connection[]> {
    this.kept ??= findConnections(this.root, this.events());
    return this.kept;
  }

  /** What a memory is connected to, strongest first. */
  of(file: string): Connection[] {
    return this.all().get(file) ?? [];
  }

  /** The connections firefly found itself: those not already written as a link. */
  foundFor(file: string): Connection[] {
    return this.of(file).filter((c) => !c.kinds.includes("link"));
  }
}
