import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * firefly's on-disk layout.
 *
 *   <home>/                 the app's own folder (default ~/.firefly, or --dir)
 *   ├── memory/             the memory: CORE.md and peripheral/
 *   ├── activity-log.md     everything that has happened; the app's, not memory
 *   └── fireflies/<name>/   any further fireflies, each with its own memory/,
 *                           activity-log.md, review.json and rewind/
 *
 * Every path the tools accept is relative to <home>/memory and uses "/".
 */

export const CORE = "CORE.md";
/** What described a folder before 0.4.0. Read once, to turn it into the folder's own memory. */
export const LEGACY_INDEX = "INDEX.md";
/** The folder every other memory lives in, as its own memory. */
export const PERIPHERAL_INDEX = "peripheral/peripheral.md";
/** The memory's skeleton: these can be changed but never deleted. */
export const PERMANENT: ReadonlySet<string> = new Set([CORE, PERIPHERAL_INDEX]);
/** In core as an agent reads it, everything under this heading is the firefly's own; everything above it is firefly's. */
export const CORE_HEADING = "## Standing rules and facts";
/** What an agent sees under that heading while core holds nothing of its own. */
export const CORE_EMPTY = "Nothing saved yet.";

export class MemoryPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MemoryPathError";
  }
}

// ---------------------------------------------------------------- locations

export function resolveHome(dir?: string): string {
  const chosen = dir ?? process.env.FIREFLY_HOME;
  return chosen ? path.resolve(chosen) : path.join(os.homedir(), ".firefly");
}

export function memoryRoot(home: string): string {
  return path.join(home, "memory");
}

/** The activity log: a markdown file beside the memory folder, never inside it. */
export function logFile(home: string): string {
  return path.join(home, "activity-log.md");
}

/** The count of enlightens waiting to be added to the global total. The app's, not memory. */
export function statsFile(home: string): string {
  return path.join(home, "stats.json");
}

/** Where the log lived before it became markdown. Read once, to carry it over. */
export function legacyLogFile(home: string): string {
  return path.join(home, "state", "events.jsonl");
}

/** The firefly every install starts with, named "firefly". It lives in <home> itself. */
export const MAIN = "firefly";

/** Where the fireflies other than the main one are kept. */
export function firefliesDir(home: string): string {
  return path.join(home, "fireflies");
}

/** Something asked of a firefly that cannot be done: a bad name, a taken one, one that is not there. */
export class FireflyNameError extends Error {
  constructor(
    message: string,
    /** 400 for a request that makes no sense, 404 for a firefly that is not there, 409 for a taken name. */
    public readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
    this.name = "FireflyNameError";
  }
}

/** Why the default firefly stays: it is what every install, and every agent connected at /mcp, relies on. */
export const DEFAULT_STAYS = 'The default firefly, "firefly", cannot be deleted.';

/** Why the default firefly keeps its name: its address, /mcp/firefly, is the one every install shares. */
export const DEFAULT_KEEPS_NAME = 'The default firefly, "firefly", cannot be renamed.';

/**
 * Rename a firefly by moving its folder. Its address changes with its name.
 * The caller must have stopped serving it first. Returns the new name.
 */
export function renameFirefly(home: string, from: unknown, to: unknown): string {
  const old = fireflyName(from);
  const name = fireflyName(to);
  if (old === MAIN) throw new FireflyNameError(DEFAULT_KEEPS_NAME);
  const source = fireflyHome(home, old);
  if (!fs.existsSync(source)) throw new FireflyNameError(`There is no firefly named "${old}" here.`, 404);
  if (name === old) throw new FireflyNameError(`It is already named "${name}".`);
  if (name === MAIN || fs.existsSync(fireflyHome(home, name))) {
    throw new FireflyNameError(`There is already a firefly named "${name}".`, 409);
  }
  fs.renameSync(source, fireflyHome(home, name));
  return name;
}

/**
 * Delete a firefly: its whole folder (memories, activity log, its own past
 * versions) is moved into rewind/, where it can be brought back from for as
 * long as any other change. Returns where it went. The caller must have
 * stopped serving it first.
 */
export function deleteFirefly(home: string, input: unknown): string {
  const name = fireflyName(input);
  if (name === MAIN) throw new FireflyNameError(DEFAULT_STAYS);
  const from = fireflyHome(home, name);
  if (!fs.existsSync(from)) throw new FireflyNameError(`There is no firefly named "${name}" here.`, 404);
  const kept = deletedFirefliesDir(home);
  fs.mkdirSync(kept, { recursive: true });
  const to = path.join(kept, `${stampOf()}__${name}`);
  fs.renameSync(from, to);
  return to;
}

export interface DeletedFirefly {
  /** The name of its folder in rewind/fireflies/. */
  id: string;
  name: string;
  /** When it was deleted. */
  ts: string;
}

/** The deleted fireflies that can still be brought back, the latest first. */
export function deletedFireflies(home: string, now: number = Date.now()): DeletedFirefly[] {
  const dir = deletedFirefliesDir(home);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const at = stampedAt(entry.name);
      if (!entry.isDirectory() || at === null || at < rewindCutoff(now)) return [];
      return [{ id: entry.name, name: entry.name.slice(entry.name.indexOf("__") + 2), ts: new Date(at).toISOString() }];
    })
    .sort((a, b) => (a.id < b.id ? 1 : -1));
}

/** Bring a deleted firefly back under the name it had, with everything it held. Returns the name. */
export function restoreFirefly(home: string, id: unknown): string {
  const found = deletedFireflies(home).find((each) => each.id === id);
  if (!found) throw new FireflyNameError("That firefly can no longer be brought back.", 404);
  const name = fireflyName(found.name);
  const to = fireflyHome(home, name);
  if (name === MAIN || fs.existsSync(to)) {
    throw new FireflyNameError(`There is a firefly named "${name}" now. Rename that one first, then bring this one back.`, 409);
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(path.join(deletedFirefliesDir(home), found.id), to);
  return name;
}

/**
 * A firefly's name is part of its address and its folder, so it is kept plain:
 * lower-case letters, digits and hyphens, starting with a letter or digit.
 */
export function fireflyName(input: unknown): string {
  const name = typeof input === "string" ? input.trim().toLowerCase().replace(/[\s_]+/g, "-") : "";
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(name)) {
    throw new FireflyNameError(
      "A firefly's name uses letters, digits and hyphens, starts with a letter or digit, and is at most 32 characters.",
    );
  }
  return name;
}

/** The folder one firefly keeps everything in: <home> for the main one, <home>/fireflies/<name> for the rest. */
export function fireflyHome(home: string, name: string): string {
  return name === MAIN ? home : path.join(firefliesDir(home), fireflyName(name));
}

/** The names of the fireflies in this folder, the main one first. */
export function listFireflies(home: string): string[] {
  let found: string[] = [];
  try {
    found = fs
      .readdirSync(firefliesDir(home), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^[a-z0-9][a-z0-9-]{0,31}$/.test(entry.name) && entry.name !== MAIN)
      .map((entry) => entry.name)
      .sort();
  } catch {
    // No further fireflies yet.
  }
  return [MAIN, ...found];
}

/** The installed package's root folder (works from both src/ and dist/). */
export function packageRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

// -------------------------------------------------------------- path safety

/**
 * Validate a tool-supplied path and return it in canonical form:
 * "/"-separated, no leading "./", no trailing "/". The root folder is "".
 * Throws MemoryPathError for anything that could leave the memory folder.
 */
export function normalizePath(input: unknown): string {
  if (typeof input !== "string") {
    throw new MemoryPathError("Path must be a string.");
  }
  if (input.includes("\0")) {
    throw new MemoryPathError("Path contains an invalid character.");
  }
  const raw = input.trim().replace(/\\/g, "/");
  if (raw.startsWith("/") || /^[a-zA-Z]:/.test(raw) || raw.startsWith("~")) {
    throw new MemoryPathError(
      `Path must be relative to the memory folder, not absolute: "${input}"`,
    );
  }
  const segments: string[] = [];
  for (const segment of raw.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      throw new MemoryPathError(
        `Path must stay inside the memory folder: "${input}"`,
      );
    }
    if (segment.startsWith(".")) {
      throw new MemoryPathError(`Hidden files and folders are not memory: "${input}"`);
    }
    segments.push(segment);
  }
  return segments.join("/");
}

export interface ResolvedPath {
  /** Canonical path relative to the memory root, always ending in .md */
  rel: string;
  /** Absolute path on disk */
  abs: string;
  /** True when the caller named a folder and got its own memory */
  viaFolder: boolean;
}

/**
 * Turn a tool-supplied path into a safe file inside the memory root.
 * A folder path resolves to that folder's own memory when `allowFolder` is set;
 * the top of the memory resolves to peripheral's, since the top has none.
 * Anything that is not markdown, or that escapes the root (including through
 * a symlink), is rejected.
 */
export function resolvePath(
  root: string,
  input: unknown,
  opts: { allowFolder?: boolean } = {},
): ResolvedPath {
  const rel = normalizePath(input);
  let fileRel: string;
  let viaFolder = false;

  if (rel.endsWith(".md") && rel !== ".md") {
    fileRel = rel;
  } else {
    const isDir = rel === "" || isDirectory(path.join(root, rel));
    const hasExtension = path.posix.extname(rel) !== "";
    if (!opts.allowFolder || (hasExtension && !isDir)) {
      throw new MemoryPathError(
        `Memory files are markdown. Use a path ending in .md: "${String(input)}"`,
      );
    }
    fileRel = rel === "" ? PERIPHERAL_INDEX : folderMemoryOf(rel);
    viaFolder = true;
  }
  // Core is one file, however its name is typed.
  if (fileRel.toLowerCase() === CORE.toLowerCase()) fileRel = CORE;

  const abs = path.join(root, ...fileRel.split("/"));
  assertInsideRoot(root, abs, String(input));
  return { rel: fileRel, abs, viaFolder };
}

/** Guard against symlinks that point outside the memory root. */
function assertInsideRoot(root: string, abs: string, shown: string): void {
  const realRoot = realpathOrSelf(root);
  let existing = abs;
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  const real = realpathOrSelf(existing);
  const relative = path.relative(realRoot, real);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new MemoryPathError(`Path must stay inside the memory folder: "${shown}"`);
  }
}

function realpathOrSelf(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ listing

/**
 * Every markdown file in the memory, as sorted canonical paths.
 * Hidden entries and symlinks are skipped.
 */
export function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dirAbs: string, dirRel: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(dirAbs, entry.name), rel);
      else if (entry.isFile() && entry.name.endsWith(".md")) out.push(rel);
    }
  };
  walk(root, "");
  return out.sort();
}

/** Every folder that holds memory, derived from the file list. Root is "". */
export function foldersOf(files: string[]): string[] {
  const folders = new Set<string>([""]);
  for (const file of files) {
    const parts = file.split("/");
    for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
  }
  return [...folders].sort();
}

// -------------------------------------------------------------------- links

/**
 * The targets of every [[link]] in a file, in order, without duplicates.
 * Supports [[name|alias]] and [[name#heading]]. Links inside code are ignored.
 */
export function extractLinks(content: string): string[] {
  const prose = content
    .replace(/```[\s\S]*?```/g, "")
    .replace(/~~~[\s\S]*?~~~/g, "")
    .replace(/`[^`\n]*`/g, "");
  const seen = new Set<string>();
  for (const match of prose.matchAll(/\[\[([^\[\]\n]+?)\]\]/g)) {
    const target = (match[1] ?? "").split("|")[0]!.split("#")[0]!.trim();
    if (target) seen.add(target);
  }
  return [...seen];
}

export type LinkResolution =
  | { ok: true; path: string }
  | { ok: false; reason: "not-found" | "ambiguous"; candidates: string[] };

/**
 * Resolve a [[link]] target against the memory's file list.
 *
 *  - [[name]]            the file whose name is name.md, anywhere in the memory
 *  - [[folder/name]]     a path, matched from the right, to tell duplicates apart
 *  - [[folder]]          that folder's own memory
 *
 * A full path from the memory root always wins. Matching is exact first, then
 * case-insensitive. More than one match is reported as ambiguous, never guessed.
 */
export function resolveLink(target: string, files: string[]): LinkResolution {
  const cleaned = target.trim().replace(/\\/g, "/").replace(/^(\.?\/)+/, "").replace(/\/+$/, "");
  const wanted = cleaned.endsWith(".md") ? cleaned.slice(0, -3) : cleaned;
  if (!wanted || wanted.split("/").some((s) => s === ".." || s === "." || s === "")) {
    return { ok: false, reason: "not-found", candidates: [] };
  }

  // Everything a link can point at, keyed by its link name (path without .md).
  // A folder's key is the folder path and it leads to the folder's own memory.
  const targets: Array<{ key: string; path: string }> = [];
  for (const file of files) targets.push({ key: file.slice(0, -3), path: file });
  for (const folder of foldersOf(files)) {
    if (folder) targets.push({ key: folder, path: folderMemoryOf(folder) });
  }

  for (const fold of [(s: string) => s, (s: string) => s.toLowerCase()]) {
    const want = fold(wanted);
    const exact = unique(targets.filter((t) => fold(t.key) === want).map((t) => t.path));
    if (exact.length === 1) return { ok: true, path: exact[0]! };
    if (exact.length > 1) return { ok: false, reason: "ambiguous", candidates: exact };

    const suffix = unique(
      targets.filter((t) => fold(t.key).endsWith(`/${want}`)).map((t) => t.path),
    );
    if (suffix.length === 1) return { ok: true, path: suffix[0]! };
    if (suffix.length > 1) return { ok: false, reason: "ambiguous", candidates: suffix };
  }
  return { ok: false, reason: "not-found", candidates: [] };
}

function unique(items: string[]): string[] {
  return [...new Set(items)].sort();
}

/** resolveLink for many links against one file list, each target worked out once. */
export function linkResolver(files: string[]): (target: string) => LinkResolution {
  const seen = new Map<string, LinkResolution>();
  return (target) => {
    let resolved = seen.get(target);
    if (!resolved) {
      resolved = resolveLink(target, files);
      seen.set(target, resolved);
    }
    return resolved;
  };
}

export interface MemoryLinks {
  /** The memories this one's [[links]] lead to, in the order they appear. */
  to: string[];
  /**
   * The memories whose [[links]] lead here. Lists are left out: every memory
   * is on its folder's list, so saying so tells nobody anything.
   */
  from: string[];
}

/** Where one memory's links lead, and which memories link to it. */
export function linksOf(root: string, rel: string, files: string[] = listFiles(root)): MemoryLinks {
  const resolve = linkResolver(files);
  const leadsTo = (content: string) =>
    extractLinks(content)
      .map(resolve)
      .flatMap((r) => (r.ok ? [r.path] : []));
  const read = (file: string) => {
    try {
      return fs.readFileSync(absOf(root, file), "utf8");
    } catch {
      return "";
    }
  };
  const to = [...new Set(leadsTo(read(rel)))].filter((file) => file !== rel);
  const from = files.filter(
    (file) => file !== rel && file !== folderMemoryOf(parentFolder(rel)) && leadsTo(read(file)).includes(rel),
  );
  return { to, from };
}

// --------------------------------------------------------------------- init

export interface InitResult {
  home: string;
  memory: string;
  created: string[];
  kept: string[];
  /** Where an INDEX.md from the top of an older memory was moved, if there was one. */
  retired?: string;
  /** Folders whose INDEX.md became their own memory, each as "old → new". */
  converted?: string[];
}

/**
 * Create the app folder with starter memory. Safe to run again: files that
 * already exist are never overwritten.
 *
 * Memories made before 0.3.0 had an INDEX.md at the top. Nothing reads it any
 * more, so it is moved into rewind/, where it can be looked at or put back.
 *
 * Before 0.4.0 each folder was described by an INDEX.md. It becomes the
 * folder's own memory, named after the folder, with every line kept.
 */
export function initMemory(
  home: string,
  templates: string = path.join(packageRoot(), "templates", "memory"),
): InitResult {
  const root = memoryRoot(home);
  const created: string[] = [];
  const kept: string[] = [];

  let retired: string | undefined;
  const oldIndex = path.join(root, LEGACY_INDEX);
  if (fs.existsSync(oldIndex) && fs.statSync(oldIndex).isFile()) {
    fs.mkdirSync(rewindDir(home), { recursive: true });
    retired = path.join(rewindDir(home), `${stampOf()}__${LEGACY_INDEX}`);
    fs.renameSync(oldIndex, retired);
  }
  // Before the starter files are copied, so peripheral keeps its own list.
  const converted = fs.existsSync(root) ? convertIndexes(root) : [];

  const copy = (fromDir: string, toDir: string, rel: string) => {
    fs.mkdirSync(toDir, { recursive: true });
    for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
      // Hidden files are the system's (.DS_Store and the like), never part of a memory.
      if (entry.name.startsWith(".")) continue;
      const from = path.join(fromDir, entry.name);
      const to = path.join(toDir, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) copy(from, to, childRel);
      else if (fs.existsSync(to)) kept.push(childRel);
      else {
        fs.copyFileSync(from, to);
        created.push(childRel);
      }
    }
  };

  copy(templates, root, "");
  return {
    home,
    memory: root,
    created: created.sort(),
    kept: kept.sort(),
    ...(retired ? { retired } : {}),
    ...(converted.length ? { converted } : {}),
  };
}

/**
 * Turn every folder's INDEX.md into the folder's own memory. When a memory of
 * that name is already there, it becomes the folder's memory and the list is
 * added at its end, so nothing is lost. Links that named an INDEX.md follow.
 */
export function convertIndexes(root: string): string[] {
  const converted: string[] = [];
  const indexes = listFiles(root).filter((file) => baseName(file) === LEGACY_INDEX && file !== LEGACY_INDEX);
  for (const index of indexes) {
    const folder = parentFolder(index);
    const own = folderMemoryOf(folder);
    const list = fs.readFileSync(absOf(root, index), "utf8");
    if (fs.existsSync(absOf(root, own))) {
      const body = fs.readFileSync(absOf(root, own), "utf8").replace(/\s+$/, "");
      const items = list.replace(/^#[^\n]*\n+/, "").trim();
      if (items) fs.writeFileSync(absOf(root, own), `${body}\n\n## In this folder\n\n${items}\n`);
      fs.rmSync(absOf(root, index));
    } else {
      fs.renameSync(absOf(root, index), absOf(root, own));
    }
    converted.push(`${index} → ${own}`);
  }
  if (converted.length) {
    // A link written as [[folder/INDEX]] or [[folder/INDEX.md]] now means the folder.
    for (const file of listFiles(root)) {
      const text = fs.readFileSync(absOf(root, file), "utf8");
      const next = text.replace(/\[\[([^\[\]\n|#]*?)\/INDEX(?:\.md)?((?:[|#][^\[\]\n]*)?)\]\]/g, "[[$1$2]]");
      if (next !== text) fs.writeFileSync(absOf(root, file), next);
    }
  }
  return converted;
}

// ------------------------------------------------------------ tool actions

export class MemoryNotFoundError extends Error {
  constructor(
    public readonly path: string,
    public readonly suggestions: string[],
  ) {
    super(
      suggestions.length
        ? `No memory at "${path}". Nearest paths: ${suggestions.join(", ")}`
        : `No memory at "${path}".`,
    );
    this.name = "MemoryNotFoundError";
  }
}

export class MemoryInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MemoryInputError";
  }
}

const absOf = (root: string, rel: string) => path.join(root, ...rel.split("/"));
const parentFolder = (rel: string) => rel.split("/").slice(0, -1).join("/");
const baseName = (rel: string) => rel.split("/").pop() ?? rel;
/**
 * A folder is described by a memory named after it, inside it:
 * "peripheral/people/" by "peripheral/people/people.md". The top has none.
 */
export const folderMemoryOf = (folder: string) => (folder ? `${folder}/${baseName(folder)}.md` : "");
/** True for a folder's own memory, such as "peripheral/people/people.md". */
export function isFolderMemory(rel: string): boolean {
  const parts = rel.split("/");
  return parts.length >= 2 && parts[parts.length - 1] === `${parts[parts.length - 2]}.md`;
}
const indexPathOf = folderMemoryOf;

/** The valid paths closest to one that does not exist. */
export function nearestPaths(wanted: string, files: string[], limit = 5): string[] {
  const want = wanted.toLowerCase();
  const wantFolder = parentFolder(want);
  return files
    .map((file) => {
      const lower = file.toLowerCase();
      // Same folder is the strongest hint; then how close the names are.
      const folderBonus = parentFolder(lower) === wantFolder ? -3 : 0;
      return { file, score: editDistance(baseName(want), baseName(lower)) + folderBonus };
    })
    .sort((a, b) => a.score - b.score || a.file.localeCompare(b.file))
    .slice(0, limit)
    .map((x) => x.file);
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        prev[j]! + 1,
        row[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = row;
  }
  return prev[b.length]!;
}

export interface ReadResult {
  path: string;
  content: string;
}

/** Read a memory file. A folder path reads that folder's own memory. */
export function readMemory(root: string, input: unknown): ReadResult {
  const target = resolvePath(root, input, { allowFolder: true });
  if (!fs.existsSync(target.abs) || !fs.statSync(target.abs).isFile()) {
    throw new MemoryNotFoundError(target.rel, nearestPaths(target.rel, listFiles(root)));
  }
  return { path: target.rel, content: fs.readFileSync(target.abs, "utf8") };
}

/**
 * Read a memory for an agent that may not have its path quite right. Agents
 * often leave off ".md" or the folders above a name ("health" for
 * "peripheral/health"). When the path as given leads nowhere and exactly one
 * memory or folder goes by that name, that one is read; `found` says so.
 * A name that fits several is not guessed at: the error lists them.
 */
export function findMemory(root: string, input: unknown): ReadResult & { found?: boolean } {
  let failure: unknown;
  try {
    return readMemory(root, input);
  } catch (err) {
    failure = err;
  }
  if (typeof input !== "string") throw failure;
  const files = listFiles(root);
  const match = resolveLink(input, files);
  if (match.ok) {
    return { path: match.path, content: fs.readFileSync(path.join(root, ...match.path.split("/")), "utf8"), found: true };
  }
  if (match.reason === "ambiguous") throw new MemoryNotFoundError(String(input), match.candidates);
  throw failure;
}

/**
 * The shortest [[link]] text that resolves to exactly this file:
 * the bare name when it is unique, otherwise a path long enough to be.
 * A folder's own memory is linked by the folder's name.
 */
export function linkNameFor(rel: string, files: string[]): string {
  const key = isFolderMemory(rel) ? parentFolder(rel) : rel.slice(0, -3);
  const parts = key.split("/");
  for (let take = 1; take <= parts.length; take++) {
    const candidate = parts.slice(parts.length - take).join("/");
    const resolved = resolveLink(candidate, files);
    if (resolved.ok && resolved.path === rel) return candidate;
  }
  return key;
}

function linksTo(content: string, target: string, files: string[]): boolean {
  return extractLinks(content).some((link) => {
    const resolved = resolveLink(link, files);
    return resolved.ok && resolved.path === target;
  });
}

function oneLine(text: string | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

function titleFor(folder: string): string {
  const name = baseName(folder).replace(/[-_]+/g, " ").trim();
  return name ? name[0]!.toUpperCase() + name.slice(1) : "Index";
}

export interface IndexLine {
  index: string;
  line: string;
}

export interface WriteResult {
  path: string;
  created: boolean;
  content: string;
  /** Link lines firefly added to folder memories so the new memory can be found. */
  indexLines: IndexLine[];
  /** Folders this write made, each needing a description in its own memory. */
  newFolders: string[];
  /** Every file this write touched, including folder memories. */
  touched: string[];
}

/** A few words saying what a memory is: its first heading, else its first line, else its name. */
export function describe(rel: string, content: string): string {
  const heading = /^#{1,6}\s+(.+)$/m.exec(content)?.[1];
  const first = content.split("\n").find((line) => line.trim());
  const text = oneLine(heading ?? first ?? "")
    .replace(/\[\[([^\[\]|#\n]+)(?:#[^\[\]|\n]*)?(?:\|([^\[\]\n]+))?\]\]/g, (_, target: string, alias?: string) => alias ?? target)
    .replace(/[*_`]+/g, "")
    .replace(/^[-+>#\s]+/, "");
  const words = text.split(" ");
  return (words.length > 12 ? `${words.slice(0, 12).join(" ")}…` : text) || titleFor(rel.replace(/\.md$/, ""));
}

/**
 * Create or overwrite a memory file, keeping the folders above it in step:
 * a missing folder gets its own memory, and anything new is linked from its
 * folder's memory. `summary` says what goes beside the link; without one, the
 * memory's own heading or first line is used.
 */
export function writeMemory(
  root: string,
  input: unknown,
  content: unknown,
  summary?: string,
): WriteResult {
  const target = resolvePath(root, input);
  if (typeof content !== "string") throw new MemoryInputError("Content must be text.");
  const created = !fs.existsSync(target.abs);
  const line = oneLine(summary) || (created ? describe(target.rel, content) : "");

  const indexLines: IndexLine[] = [];
  const touched = new Set<string>();

  const appendToIndex = (indexRel: string, targetRel: string, text: string) => {
    // The top of the memory has no folder memory: core and peripheral are simply there.
    if (!indexRel || indexRel === targetRel) return;
    const files = listFiles(root);
    const abs = absOf(root, indexRel);
    const current = fs.readFileSync(abs, "utf8");
    if (linksTo(current, targetRel, files)) return;
    const entry = `- [[${linkNameFor(targetRel, files)}]] — ${text}`;
    const gap = current === "" || current.endsWith("\n") ? "" : "\n";
    fs.writeFileSync(abs, `${current}${gap}${entry}\n`);
    indexLines.push({ index: indexRel, line: entry });
    touched.add(indexRel);
  };

  // Make sure every folder on the way down exists and has its own memory.
  const folders = parentFolder(target.rel).split("/").filter(Boolean);
  const newFolders: string[] = [];
  for (let depth = 1; depth <= folders.length; depth++) {
    const folder = folders.slice(0, depth).join("/");
    const indexRel = indexPathOf(folder);
    if (!fs.existsSync(absOf(root, folder))) newFolders.push(folder);
    fs.mkdirSync(absOf(root, folder), { recursive: true });
    if (indexRel !== target.rel && !fs.existsSync(absOf(root, indexRel))) {
      fs.writeFileSync(absOf(root, indexRel), `# ${titleFor(folder)}\n\n`);
      touched.add(indexRel);
    }
  }

  fs.writeFileSync(target.abs, content);
  touched.add(target.rel);

  // Link new folders from their parents, top down.
  for (const folder of newFolders) {
    appendToIndex(indexPathOf(parentFolder(folder)), indexPathOf(folder), titleFor(folder));
  }

  // Link the memory from its folder's memory (or, for a folder's own memory, the folder from its parent).
  if (line) {
    if (!isFolderMemory(target.rel)) {
      appendToIndex(indexPathOf(parentFolder(target.rel)), target.rel, line);
    } else {
      const folder = parentFolder(target.rel);
      appendToIndex(indexPathOf(parentFolder(folder)), target.rel, line);
    }
  }

  return {
    path: target.rel,
    created,
    // Re-read: when the written file is itself a folder memory, it may have gained a line.
    content: fs.readFileSync(target.abs, "utf8"),
    indexLines,
    newFolders,
    touched: [...touched],
  };
}

export interface LinkResult {
  from: string;
  to: string;
  added: boolean;
  line: string;
}

/** Add [[to]] to `from` under a "## Related" heading, unless it is already linked. */
export function linkMemory(root: string, fromInput: unknown, toInput: unknown): LinkResult {
  const files = listFiles(root);
  const from = resolvePath(root, fromInput, { allowFolder: true });
  const to = resolvePath(root, toInput, { allowFolder: true });
  for (const end of [from, to]) {
    if (!files.includes(end.rel)) {
      throw new MemoryNotFoundError(end.rel, nearestPaths(end.rel, files));
    }
  }
  if (from.rel === to.rel) throw new MemoryInputError("A memory cannot link to itself.");

  const line = `- [[${linkNameFor(to.rel, files)}]]`;
  const current = fs.readFileSync(from.abs, "utf8");
  if (linksTo(current, to.rel, files)) return { from: from.rel, to: to.rel, added: false, line };

  const lines = current.split("\n");
  const heading = lines.findIndex((l) => /^##\s+Related\s*$/i.test(l));
  let next: string;
  if (heading === -1) {
    const body = current.replace(/\s+$/, "");
    next = `${body}${body ? "\n\n" : ""}## Related\n\n${line}\n`;
  } else {
    // Insert after the last non-empty line of the Related section.
    let end = lines.findIndex((l, i) => i > heading && /^#{1,2}\s/.test(l));
    if (end === -1) end = lines.length;
    let insertAt = end;
    while (insertAt > heading + 1 && lines[insertAt - 1]!.trim() === "") insertAt--;
    const before = lines.slice(0, insertAt);
    if (insertAt === heading + 1) before.push("");
    const after = lines.slice(insertAt);
    next = [...before, line, ...(after.length ? after : [""])].join("\n");
  }
  fs.writeFileSync(from.abs, next);
  return { from: from.rel, to: to.rel, added: true, line };
}

// ------------------------------------------------------ modify and delete

/** How many days a change can be taken back. */
export const REWIND_DAYS = 14;

/** Past versions live here, beside the memory folder. */
export function rewindDir(home: string): string {
  return path.join(home, "rewind");
}

/** Deleted fireflies, each whole: a firefly's own rewind/ goes with it, so it cannot hold its own delete. */
function deletedFirefliesDir(home: string): string {
  return path.join(rewindDir(home), "fireflies");
}

/** A time as it opens a name in rewind/. */
export const stampOf = (at: Date = new Date()): string => at.toISOString().replace(/[:.]/g, "-");

/** The time a name in rewind/ opens with, or null for a name firefly did not give. */
export function stampedAt(name: string): number | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z(_|$)/.exec(name);
  if (!m) return null;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
  return Number.isNaN(t) ? null : t;
}

const DAY = 24 * 60 * 60 * 1000;

/** Anything kept from before this moment is too old to take back. */
export const rewindCutoff = (now: number = Date.now()): number => now - REWIND_DAYS * DAY;

/** Remove what a folder holds from before `cutoff`, going by the time in each name. Returns the names. */
function clearOlder(dir: string, cutoff: number): string[] {
  if (!fs.existsSync(dir)) return [];
  const old = fs.readdirSync(dir).filter((name) => (stampedAt(name) ?? Infinity) < cutoff);
  for (const name of old) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  return old.sort();
}

/** Let go of every change, and every deleted firefly, that is too old to take back. Returns the names. */
export function clearRewind(home: string, now: number = Date.now()): string[] {
  return [
    ...clearOlder(rewindDir(home), rewindCutoff(now)),
    ...clearOlder(deletedFirefliesDir(home), rewindCutoff(now)).map((name) => `fireflies/${name}`),
  ];
}

/**
 * Before 0.5.28 deleted things went to <home>/trash for 30 days. Nothing goes
 * there any more, but what an update finds in it keeps the days it was
 * promised. Once it is empty the folder goes too.
 */
export function clearOldTrash(home: string, now: number = Date.now()): string[] {
  const trash = path.join(home, "trash");
  if (!fs.existsSync(trash)) return [];
  const cutoff = now - 30 * DAY;
  const fireflies = path.join(trash, "fireflies");
  const gone = [...clearOlder(trash, cutoff), ...clearOlder(fireflies, cutoff).map((name) => `fireflies/${name}`)];
  for (const dir of [fireflies, trash]) {
    try {
      fs.rmSync(path.join(dir, ".DS_Store"), { force: true });
      fs.rmdirSync(dir); // fails while it holds something
    } catch {
      // Not empty yet, or not there.
    }
  }
  return gone;
}

export interface ModifyResult {
  path: string;
  content: string;
  /** The memory's text before the change. */
  was: string;
}

/**
 * Change a memory that exists: its whole text is replaced with the text given.
 * For core, the text is the firefly's own part; firefly's block is never stored.
 */
export function modifyMemory(root: string, input: unknown, content: unknown): ModifyResult {
  const target = resolvePath(root, input, { allowFolder: true });
  if (typeof content !== "string") throw new MemoryInputError("Content must be text.");
  if (!fs.existsSync(target.abs) || !fs.statSync(target.abs).isFile()) {
    throw new MemoryNotFoundError(target.rel, nearestPaths(target.rel, listFiles(root)));
  }
  const was = fs.readFileSync(target.abs, "utf8");
  const next = target.rel === CORE ? ownCore(content) : content;
  if (next === was) throw new MemoryInputError(`That is what "${target.rel}" already says, so nothing changed.`);
  fs.writeFileSync(target.abs, next);
  return { path: target.rel, content: next, was };
}

export interface EditResult extends ModifyResult {
  /** True when old_text matched only once spaces at line ends, or a folder memory's shown links, were allowed for. */
  loose: boolean;
}

/** How a line compares when matching loosely: no space at either end, runs of spaces as one. */
const looseLine = (line: string) => line.trim().replace(/\s+/g, " ");

/**
 * Change part of a memory that exists, leaving the rest as it is.
 * `oldText` is the exact text to change, as the agent read it; `newText` goes
 * in its place. An empty `newText` deletes; an empty `oldText` adds `newText`
 * at the end. old_text must be in the memory once: twice is refused, since
 * firefly cannot know which one was meant.
 *
 * When the exact text is not there, whole lines are matched loosely, so text
 * copied with different spacing, or a folder memory's links copied as
 * enlighten shows them (as paths), still finds its lines.
 */
export function editMemory(root: string, input: unknown, oldText: unknown, newText: unknown): EditResult {
  const target = resolvePath(root, input, { allowFolder: true });
  if (typeof oldText !== "string" || typeof newText !== "string") {
    throw new MemoryInputError("old_text and new_text must both be text.");
  }
  if (!fs.existsSync(target.abs) || !fs.statSync(target.abs).isFile()) {
    throw new MemoryNotFoundError(target.rel, nearestPaths(target.rel, listFiles(root)));
  }
  const was = fs.readFileSync(target.abs, "utf8");
  if (oldText === "" && newText === "") {
    throw new MemoryInputError("Give old_text, the text to change, and new_text, what goes in its place.");
  }

  let next: string;
  let loose = false;
  if (oldText === "") {
    // Add at the end, on a line of its own. An empty core reads "Nothing saved yet.", which the first fact replaces.
    const body = target.rel === CORE && was.trim() === CORE_EMPTY ? "" : was.replace(/\s+$/, "");
    const added = newText.replace(/^\n+/, "").replace(/\s+$/, "");
    next = `${body}${body ? "\n" : ""}${added}\n`;
  } else {
    const count = occurrences(was, oldText);
    if (count > 1) {
      throw new MemoryInputError(
        `old_text is in "${target.rel}" ${count} times, so firefly cannot tell which one to change. ` +
          "Copy more of the text around it into old_text, and into new_text, so it appears only once.",
      );
    }
    if (count === 1) {
      const at = was.indexOf(oldText);
      let before = was.slice(0, at);
      let after = was.slice(at + oldText.length);
      // Deleting a whole line takes its line break too, so no empty line is left.
      if (newText === "" && (before === "" || before.endsWith("\n")) && after.startsWith("\n")) after = after.slice(1);
      if (newText === "" && after === "" && before.endsWith("\n\n")) before = before.replace(/\n+$/, "\n");
      next = before + newText + after;
    } else {
      const lines = was.split("\n");
      const files = isFolderMemory(target.rel) ? listFiles(root) : [];
      const shown = isFolderMemory(target.rel) ? lines.map((line) => renderIndexLine(line, files)) : lines;
      const wanted = trimBlankLines(oldText.split("\n")).map(looseLine);
      const runs: number[] = [];
      if (wanted.length) {
        for (let i = 0; i + wanted.length <= lines.length; i++) {
          if (wanted.every((w, k) => looseLine(lines[i + k]!) === w || looseLine(shown[i + k]!) === w)) runs.push(i);
        }
      }
      if (runs.length > 1) {
        throw new MemoryInputError(
          `old_text is in "${target.rel}" ${runs.length} times, so firefly cannot tell which one to change. ` +
            "Copy more of the text around it into old_text, and into new_text, so it appears only once.",
        );
      }
      if (runs.length === 0) throw new MemoryInputError(notFound(target.rel, oldText, shown));
      const start = runs[0]!;
      const replaced = newText === "" ? [] : newText.replace(/\n$/, "").split("\n");
      lines.splice(start, wanted.length, ...replaced);
      next = lines.join("\n");
      loose = true;
    }
  }
  if (target.rel === CORE) next = ownCore(next);
  if (next === was) throw new MemoryInputError(`That is what "${target.rel}" already says, so nothing changed.`);
  fs.writeFileSync(target.abs, next);
  return { path: target.rel, content: next, was, loose };
}

function occurrences(text: string, part: string): number {
  let count = 0;
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + 1)) count++;
  return count;
}

function trimBlankLines(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.trim() === "") start++;
  while (end > start && lines[end - 1]!.trim() === "") end--;
  return lines.slice(start, end);
}

/** Says old_text was not found, and shows the line that comes closest, so the agent can copy it exactly. */
function notFound(rel: string, oldText: string, lines: string[]): string {
  const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const first = trimBlankLines(oldText.split("\n"))[0] ?? oldText;
  const wanted = words(first);
  let best = "";
  let bestScore = 0;
  for (const line of lines) {
    const have = words(line);
    let shared = 0;
    for (const w of wanted) if (have.has(w)) shared++;
    const score = shared / Math.max(wanted.size, 1);
    if (score > bestScore) {
      bestScore = score;
      best = line;
    }
  }
  const core = rel === CORE ? ' Only the part under "Standing rules and facts" can be changed.' : "";
  const closest = bestScore >= 0.3 ? ` The closest line is:\n${best.trim()}\n` : " ";
  return (
    `old_text is not in "${rel}", so nothing changed.${core}${closest}` +
    `Call enlighten("${rel}") and copy old_text exactly as it reads there.`
  );
}

/**
 * Make a new memory. A path that already holds one is refused: changing a
 * memory is modify's job. A path outside peripheral is placed inside it, since
 * that is where every memory but core lives.
 */
export function createMemory(root: string, input: unknown, content: unknown, summary?: string): WriteResult {
  const rel = normalizePath(input);
  const placed = rel.toLowerCase() === CORE.toLowerCase() || rel === "peripheral" || rel.startsWith("peripheral/") ? rel : `peripheral/${rel}`;
  const target = resolvePath(root, placed);
  if (fs.existsSync(target.abs)) {
    throw new MemoryInputError(
      `There is already a memory at "${target.rel}". To add to it, call remember("${target.rel}", content).`,
    );
  }
  return writeMemory(root, target.rel, content, summary);
}

// --------------------------------------------------------------------- core

/** What core holds, from whatever an agent sent: the heading it is read under, and anything before it, are dropped. */
export function ownCore(content: string): string {
  const at = content.lastIndexOf(CORE_HEADING);
  let own = at === -1 ? content : content.slice(at + CORE_HEADING.length);
  own = own.replace(/^\s+/, "");
  if (own.trim() === CORE_EMPTY) return "";
  return own === "" || own.endsWith("\n") ? own : `${own}\n`;
}

/** Core as an agent reads it: the firefly's own standing rules and facts, under their heading. */
export function serveCore(root: string): string {
  let own = "";
  try {
    own = fs.readFileSync(absOf(root, CORE), "utf8");
  } catch {
    // A memory with no core file yet has nothing of its own to add.
  }
  // Older cores open with a "# Core" title, which the heading above now stands in for.
  own = own.replace(/^\s*# Core[ \t]*\n/i, "").trim();
  return `${CORE_HEADING}\n\n${own || CORE_EMPTY}`;
}

/**
 * One line of a folder's memory as an agent reads it: a link line starts with
 * the full path to call next. Paths it links are added to `linked`.
 */
function renderIndexLine(line: string, files: string[], linked?: Set<string>): string {
  const bullet = LINK_BULLET.exec(line);
  if (!bullet) return line;
  const resolved = resolveLink((bullet[1] ?? "").split("|")[0]!.split("#")[0]!.trim(), files);
  if (!resolved.ok) return line;
  linked?.add(resolved.path);
  const isFolder = isFolderMemory(resolved.path);
  const shown = isFolder ? `${parentFolder(resolved.path)}/` : resolved.path;
  const summary = (bullet[2] ?? "").replace(/\s+\(folder\)\s*$/, "");
  return `${shown}${summary}`;
}

/**
 * A folder's own memory as an agent reads it: each link line starts with the
 * full path to call next, so the agent copies a path and never has to build
 * one. A folder's path ends in "/", a memory's in ".md". Anything in the folder
 * the memory does not link is listed after it, so nothing is out of reach.
 * The file on disk keeps its [[links]].
 */
export function renderIndex(root: string, content: string, rel?: string): string {
  const files = listFiles(root);
  const linked = new Set<string>();
  const lines = content.split("\n").map((line) => renderIndexLine(line, files, linked));
  for (const link of extractLinks(content)) {
    const resolved = resolveLink(link, files);
    if (resolved.ok) linked.add(resolved.path);
  }
  let text = lines.join("\n").trimEnd();
  const folder = rel && isFolderMemory(rel) ? parentFolder(rel) : undefined;
  if (folder !== undefined) {
    const children = childrenOf(files, folder).filter((child) => !linked.has(child));
    if (children.length) {
      const shown = children.map((child) => (isFolderMemory(child) ? `${parentFolder(child)}/` : child));
      text += `\n\nAlso in this folder:\n${shown.join("\n")}`;
    }
    if (!childrenOf(files, folder).length) text += "\n\nNothing is saved in this folder yet.";
  }
  return text;
}

/** What is directly in a folder: its memories, and each subfolder as its own memory. */
export function childrenOf(files: string[], folder: string): string[] {
  const own = indexPathOf(folder);
  const out = new Set<string>();
  for (const file of files) {
    if (!file.startsWith(folder ? `${folder}/` : "") || file === own) continue;
    const rest = file.slice(folder ? folder.length + 1 : 0).split("/");
    out.add(rest.length === 1 ? file : folderMemoryOf(folder ? `${folder}/${rest[0]}` : rest[0]!));
  }
  return [...out].sort();
}

export interface DeleteResult {
  path: string;
  /** Link lines firefly removed from other files, so nothing lists the deleted memory. */
  removedLines: IndexLine[];
  /** Files whose text still mentions the deleted memory with a [[link]]. */
  stillLinkedFrom: string[];
  /** Other files this delete changed. */
  touched: string[];
}

/** A bullet whose whole content is one link, optionally followed by "— summary". */
const LINK_BULLET = /^\s*[-*+]\s*\[\[([^\[\]\n]+?)\]\](\s+[—–-]\s.*)?\s*$/;

/**
 * Delete a memory. The file is gone from here on, so firefly only calls this
 * where Rewind has kept, or is about to keep, what it held. Its entry in its folder's memory goes with it, as do bare "- [[name]]" lines
 * elsewhere (the kind link() adds). A folder is deleted through its own memory,
 * and only once it holds nothing else.
 */
export function deleteMemory(root: string, input: unknown): DeleteResult {
  const target = resolvePath(root, input, { allowFolder: true });
  const files = listFiles(root);
  if (!files.includes(target.rel)) {
    throw new MemoryNotFoundError(target.rel, nearestPaths(target.rel, files));
  }
  if (PERMANENT.has(target.rel)) {
    throw new MemoryInputError(
      target.rel === PERIPHERAL_INDEX
        ? "The peripheral folder holds all other memories and cannot be deleted. Delete the memories inside it instead."
        : `${target.rel} is part of every session and cannot be deleted. Take text out of it with forget("CORE.md", text) instead.`,
    );
  }

  const isFolder = isFolderMemory(target.rel);
  const folder = parentFolder(target.rel);
  if (isFolder) {
    const others = fs
      .readdirSync(absOf(root, folder), { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith(".") && entry.name !== baseName(target.rel));
    if (others.length > 0) {
      throw new MemoryInputError(
        `The folder "${folder}" still holds ${others.length} ${others.length === 1 ? "item" : "items"}. Delete or move what is inside it first.`,
      );
    }
  }

  // While the file still exists, find what points at it.
  const parentIndex = indexPathOf(parentFolder(isFolder ? folder : target.rel));
  const pointsHere = (link: string) => {
    const resolved = resolveLink(link, files);
    return resolved.ok && resolved.path === target.rel;
  };
  const removedLines: IndexLine[] = [];
  const stillLinkedFrom: string[] = [];
  const touched: string[] = [];

  for (const file of files) {
    if (file === target.rel) continue;
    const abs = absOf(root, file);
    const lines = fs.readFileSync(abs, "utf8").split("\n");
    const kept = lines.filter((line) => {
      const bullet = LINK_BULLET.exec(line);
      if (!bullet || !pointsHere((bullet[1] ?? "").split("|")[0]!.split("#")[0]!.trim())) return true;
      // The folder's memory loses its entry; elsewhere only a bare link line goes.
      if (file !== parentIndex && bullet[2]) return true;
      removedLines.push({ index: file, line: line.trim() });
      return false;
    });
    if (kept.length !== lines.length) {
      fs.writeFileSync(abs, kept.join("\n"));
      touched.push(file);
    }
    if (extractLinks(kept.join("\n")).some(pointsHere)) stillLinkedFrom.push(file);
  }

  fs.rmSync(target.abs);
  if (isFolder) {
    try {
      fs.rmdirSync(absOf(root, folder));
    } catch {
      // Something hidden is still inside; leave the folder.
    }
  }

  return { path: target.rel, removedLines, stillLinkedFrom, touched };
}

// -------------------------------------------------------------------- move

export interface MoveResult {
  from: string;
  to: string;
  /** Index lines firefly added for the memory's new place (and any new folders). */
  indexLines: IndexLine[];
  /** Other memories whose [[links]] were rewritten to follow the move. */
  relinked: string[];
  /** Every file this move changed or created, not counting the one removed. */
  touched: string[];
}

/**
 * Move one memory to a new place, keeping the memory whole: its entry leaves
 * the old folder's memory and joins the new one's with the same words,
 * missing folders are created, and [[links]] to it elsewhere are rewritten.
 *
 * `to` may be a full path ending in .md, or a folder, in which case the file
 * keeps its name. Folders themselves and the permanent files do not move.
 */
export function moveMemory(root: string, fromInput: unknown, toInput: unknown): MoveResult {
  const before = listFiles(root);
  const from = resolvePath(root, fromInput);
  if (!before.includes(from.rel)) throw new MemoryNotFoundError(from.rel, nearestPaths(from.rel, before));
  if (PERMANENT.has(from.rel)) throw new MemoryInputError(`${from.rel} is part of every session and stays where it is.`);
  if (isFolderMemory(from.rel)) {
    throw new MemoryInputError("A folder's own memory moves with its folder. Move the memories inside the folder instead.");
  }

  // A destination without .md is a folder: the memory keeps its file name.
  const wanted = normalizePath(toInput);
  const to = resolvePath(root, wanted.endsWith(".md") ? wanted : `${wanted ? `${wanted}/` : ""}${baseName(from.rel)}`);
  if (to.rel === from.rel) throw new MemoryInputError("That is where the memory already is.");
  if (fs.existsSync(to.abs)) {
    throw new MemoryInputError(`There is already a memory at "${to.rel}". Choose another name, or merge the two.`);
  }

  // Before anything changes: the memory's summary, and every link that points at it.
  const pointsHere = (link: string) => {
    const resolved = resolveLink(link, before);
    return resolved.ok && resolved.path === from.rel;
  };
  const oldIndex = indexPathOf(parentFolder(from.rel));
  let summary = "";
  if (before.includes(oldIndex)) {
    for (const line of fs.readFileSync(absOf(root, oldIndex), "utf8").split("\n")) {
      const bullet = LINK_BULLET.exec(line);
      if (bullet?.[2] && pointsHere((bullet[1] ?? "").split("|")[0]!.split("#")[0]!.trim())) {
        summary = bullet[2].replace(/^\s+[—–-]\s/, "").trim();
        break;
      }
    }
  }
  // Where every link led before the move. A link that pointed at the memory
  // must follow it; any other link must keep finding what it found, even when
  // the memory's new name makes a short [[name]] fit two memories.
  const resolveBefore = linkResolver(before);
  const targetBefore = (link: string) => {
    const resolved = resolveBefore(link);
    return resolved.ok ? resolved.path : null;
  };

  // Put the memory in its new place (this creates folders and index entries), then take the old file away.
  const content = fs.readFileSync(from.abs, "utf8");
  // The old file goes first so the new index entry can use the memory's plain name.
  fs.rmSync(from.abs);
  let written: WriteResult;
  try {
    written = writeMemory(root, to.rel, content, summary || baseName(from.rel).replace(/\.md$/, ""));
  } catch (err) {
    fs.writeFileSync(from.abs, content); // put it back: a failed move must lose nothing
    throw err;
  }

  // Now follow the move everywhere else.
  const after = listFiles(root);
  const resolveAfter = linkResolver(after);
  const place = (file: string) => (file === from.rel ? to.rel : file);
  const touched = new Set(written.touched);
  const relinked: string[] = [];
  for (const file of after) {
    const abs = absOf(root, file);
    const current = fs.readFileSync(abs, "utf8");
    const lines = current.split("\n").filter((line) => {
      // The old folder's index loses its entry; the new folder's index already has one.
      if (file !== oldIndex) return true;
      const bullet = LINK_BULLET.exec(line);
      return !(bullet && pointsHere((bullet[1] ?? "").split("|")[0]!.split("#")[0]!.trim()));
    });
    const next = lines
      .join("\n")
      .replace(/\[\[([^\[\]\n]+?)\]\]/g, (whole, inner: string) => {
        const target = (inner.split("|")[0] ?? "").split("#")[0]!.trim();
        const was = targetBefore(target);
        if (!was) return whole; // a link that was already broken is the agent's to fix
        const now = place(was);
        const still = resolveAfter(target);
        if (still.ok && still.path === now) return whole;
        // Keep any "#heading" or "|alias" the link carried.
        const rest = inner.slice(inner.indexOf(target) + target.length);
        return `[[${linkNameFor(now, after)}${rest}]]`;
      });
    if (next !== current) {
      fs.writeFileSync(abs, next);
      touched.add(file);
      if (file !== oldIndex && file !== to.rel) relinked.push(file);
    }
  }

  return { from: from.rel, to: to.rel, indexLines: written.indexLines, relinked, touched: [...touched] };
}

// ------------------------------------------------------------ whole folders
//
// These are for a person working on the map. An agent's delete() still takes a
// folder only once it is empty, and its move() moves one memory at a time.

/** The folder a caller named, as a path without its own memory. Top-level folders that hold everything stay put. */
function folderOf(root: string, input: unknown, verb: string): string {
  const target = resolvePath(root, input, { allowFolder: true });
  if (!isFolderMemory(target.rel)) throw new MemoryInputError(`"${target.rel}" is a memory, not a folder.`);
  const folder = parentFolder(target.rel);
  if (!fs.existsSync(target.abs)) throw new MemoryNotFoundError(target.rel, nearestPaths(target.rel, listFiles(root)));
  if (folder === "") throw new MemoryInputError(`The top of the memory cannot be ${verb}.`);
  if (target.rel === PERIPHERAL_INDEX) {
    throw new MemoryInputError(`The peripheral folder holds all other memories and cannot be ${verb}.`);
  }
  return folder;
}

export interface DeleteFolderResult {
  /** The folder's own memory, as the folder is known on the map. */
  path: string;
  folder: string;
  /** Every memory file that went with the folder, its own memory included. */
  removed: string[];
  removedLines: IndexLine[];
  stillLinkedFrom: string[];
  touched: string[];
}

/**
 * Delete a folder and everything in it. As with a single memory, Rewind keeps
 * what it held. Its entry leaves the parent folder's memory, as do bare "- [[name]]" lines
 * elsewhere that pointed at anything inside.
 */
export function deleteFolder(root: string, input: unknown): DeleteFolderResult {
  const folder = folderOf(root, input, "deleted");
  const files = listFiles(root);
  const inside = new Set(files.filter((file) => file.startsWith(`${folder}/`)));
  const parentIndex = indexPathOf(parentFolder(folder));
  const pointsInside = (link: string) => {
    const resolved = resolveLink(link, files);
    return resolved.ok && inside.has(resolved.path);
  };

  const removedLines: IndexLine[] = [];
  const stillLinkedFrom: string[] = [];
  const touched: string[] = [];
  for (const file of files) {
    if (inside.has(file)) continue;
    const abs = absOf(root, file);
    const lines = fs.readFileSync(abs, "utf8").split("\n");
    const kept = lines.filter((line) => {
      const bullet = LINK_BULLET.exec(line);
      if (!bullet || !pointsInside((bullet[1] ?? "").split("|")[0]!.split("#")[0]!.trim())) return true;
      if (file !== parentIndex && bullet[2]) return true;
      removedLines.push({ index: file, line: line.trim() });
      return false;
    });
    if (kept.length !== lines.length) {
      fs.writeFileSync(abs, kept.join("\n"));
      touched.push(file);
    }
    if (extractLinks(kept.join("\n")).some(pointsInside)) stillLinkedFrom.push(file);
  }

  // Only the memories go. Anything else someone put in the folder is not firefly's, and Rewind has no copy of it.
  for (const file of inside) fs.rmSync(absOf(root, file));
  clearEmpty(absOf(root, folder));

  return { path: indexPathOf(folder), folder, removed: [...inside].sort(), removedLines, stillLinkedFrom, touched };
}

/** Remove a folder and the folders in it, as far as they hold nothing. */
function clearEmpty(dir: string): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) clearEmpty(path.join(dir, entry.name));
  }
  const left = fs.readdirSync(dir).filter((name) => name !== ".DS_Store");
  if (left.length === 0) fs.rmSync(dir, { recursive: true, force: true });
}

export interface MoveFolderResult {
  /** The folder's own memory before and after. */
  from: string;
  to: string;
  /** Each memory file that moved with the folder: where it was, where it is. */
  moved: Array<{ from: string; to: string }>;
  indexLines: IndexLine[];
  relinked: string[];
  /** Every file this move changed, at its new path, not counting the moved files that only changed place. */
  touched: string[];
}

/**
 * Move or rename a folder with everything in it. `to` is the folder's new path.
 * The folder it lands in must already exist. The entry in the old parent's
 * memory moves to the new parent's with its words, and [[links]] that would
 * no longer find their memory are rewritten.
 */
export function moveFolder(root: string, fromInput: unknown, toInput: unknown): MoveFolderResult {
  const from = folderOf(root, fromInput, "moved");
  const to = normalizePath(toInput);
  if (!to || to.endsWith(".md")) throw new MemoryInputError("Give the folder's new path, such as \"peripheral/example_folder\".");
  if (to === from) throw new MemoryInputError("That is where the folder already is.");
  if (to === `${from}` || to.startsWith(`${from}/`)) throw new MemoryInputError("A folder cannot be moved into itself.");
  const toAbs = resolvePath(root, folderMemoryOf(to)).abs; // also checks the path stays inside the memory
  const newParent = parentFolder(to);
  if (!fs.existsSync(absOf(root, indexPathOf(newParent)))) {
    throw new MemoryInputError(`There is no folder "${newParent}" to move it into.`);
  }
  if (fs.existsSync(path.dirname(toAbs))) throw new MemoryInputError(`There is already something at "${to}". Choose another name.`);

  const before = listFiles(root);
  const oldIndex = indexPathOf(from);
  const newIndex = indexPathOf(to);
  // The folder's own memory takes the folder's new name; everything else keeps its own.
  const place = (file: string) =>
    file === oldIndex ? newIndex : file.startsWith(`${from}/`) ? `${to}${file.slice(from.length)}` : file;
  const oldParentIndex = indexPathOf(parentFolder(from));
  const newParentIndex = indexPathOf(newParent);
  const targetOf = (link: string) => {
    const resolved = resolveLink(link, before);
    return resolved.ok ? resolved.path : null;
  };

  // The folder's line in its parent's index: taken out now, put into the new parent below.
  let summary = "";
  const parentLines = (fs.existsSync(absOf(root, oldParentIndex)) ? fs.readFileSync(absOf(root, oldParentIndex), "utf8") : "").split("\n");
  const keptParentLines = parentLines.filter((line) => {
    const bullet = LINK_BULLET.exec(line);
    if (!bullet || targetOf((bullet[1] ?? "").split("|")[0]!.split("#")[0]!.trim()) !== oldIndex) return true;
    if (bullet[2] && !summary) summary = bullet[2].replace(/^\s+[—–-]\s/, "").trim();
    return false;
  });

  fs.renameSync(absOf(root, from), absOf(root, to));
  const carried = absOf(root, `${to}/${baseName(oldIndex)}`);
  if (carried !== absOf(root, newIndex) && fs.existsSync(carried)) fs.renameSync(carried, absOf(root, newIndex));
  const touched = new Set<string>();
  if (keptParentLines.length !== parentLines.length) {
    fs.writeFileSync(absOf(root, oldParentIndex), keptParentLines.join("\n"));
    touched.add(oldParentIndex);
  }

  // A folder named for itself in its own title takes the new name.
  const indexText = fs.readFileSync(absOf(root, newIndex), "utf8");
  if (baseName(from) !== baseName(to) && indexText.startsWith(`# ${titleFor(from)}\n`)) {
    fs.writeFileSync(absOf(root, newIndex), `# ${titleFor(to)}\n${indexText.slice(`# ${titleFor(from)}\n`.length)}`);
    touched.add(newIndex);
  }

  // Follow the move in every link that would otherwise lose its memory.
  const after = listFiles(root);
  const relinked: string[] = [];
  for (const file of after) {
    const abs = absOf(root, file);
    const current = fs.readFileSync(abs, "utf8");
    const next = current.replace(/\[\[([^\[\]\n]+?)\]\]/g, (whole, inner: string) => {
      const target = (inner.split("|")[0] ?? "").split("#")[0]!.trim();
      const was = targetOf(target);
      if (!was) return whole;
      const now = place(was);
      const still = resolveLink(target, after);
      if (still.ok && still.path === now) return whole;
      const rest = inner.slice(inner.indexOf(target) + target.length);
      return `[[${linkNameFor(now, after)}${rest}]]`;
    });
    if (next !== current) {
      fs.writeFileSync(abs, next);
      touched.add(file);
      relinked.push(file);
    }
  }

  // List the folder in its new parent, with the summary it had.
  const indexLines: IndexLine[] = [];
  const parentAbs = absOf(root, newParentIndex);
  const parentText = fs.readFileSync(parentAbs, "utf8");
  if (!linksTo(parentText, newIndex, after)) {
    const entry = `- [[${linkNameFor(newIndex, after)}]] — ${summary || `${titleFor(to)} (folder)`}`;
    const gap = parentText === "" || parentText.endsWith("\n") ? "" : "\n";
    fs.writeFileSync(parentAbs, `${parentText}${gap}${entry}\n`);
    indexLines.push({ index: newParentIndex, line: entry });
    touched.add(newParentIndex);
  }

  const moved = before.filter((file) => file.startsWith(`${from}/`)).map((file) => ({ from: file, to: place(file) }));
  return { from: oldIndex, to: newIndex, moved, indexLines, relinked, touched: [...touched] };
}

// ------------------------------------------------------------ broken links

/** The [[links]] in one memory that lead nowhere, or to more than one place. */
export function brokenLinks(content: string, files: string[]): string[] {
  return extractLinks(content).filter((link) => !resolveLink(link, files).ok);
}

// ------------------------------------------------------------------ length

/**
 * Past this many words firefly asks the agent to split a memory into its
 * natural chunks. firefly never splits, moves or refuses anything itself.
 */
export const LONG_WORDS = 400;

/**
 * Past this many words firefly asks the agent to make subfolders in an
 * index's folder. Lower than a memory's, because an index is read on the way
 * to everything in its folder.
 */
export const LONG_INDEX_WORDS = 100;

/**
 * Past this many words a dream asks the agent to shorten core. Lower than a
 * memory's, because core is read before every reply.
 */
export const LONG_CORE_WORDS = 200;

export function wordCount(content: string): number {
  return content.split(/\s+/).filter(Boolean).length;
}

// ------------------------------------------------------------------ review

/** Where firefly keeps track of when the memory was last reviewed. The app's, not memory. */
export function reviewFile(home: string): string {
  return path.join(home, "review.json");
}

/**
 * The whole memory at a glance, for a review: every folder with what its
 * index says is in it, plus anything the index has missed.
 */
export function memoryOverview(root: string): string {
  const files = listFiles(root);
  const folders = foldersOf(files);
  const memories = files.filter((f) => !isFolderMemory(f));
  const real = folders.filter(Boolean);
  const out: string[] = [`${memories.length} memories in ${real.length} ${real.length === 1 ? "folder" : "folders"}.`, ""];

  // The top holds only core, which has no list.
  for (const folder of real) {
    const index = indexPathOf(folder);
    const inside = files.filter((f) => parentFolder(f) === folder && f !== indexPathOf(folder));
    const subfolders = folders.filter((f) => f && parentFolder(f) === folder);
    out.push(`${folder}/ — ${inside.length + subfolders.length} things`);

    const listed = new Set<string>();
    if (files.includes(index)) {
      for (const line of fs.readFileSync(absOf(root, index), "utf8").split("\n")) {
        const bullet = LINK_BULLET.exec(line);
        if (!bullet) continue;
        const resolved = resolveLink((bullet[1] ?? "").split("|")[0]!.split("#")[0]!.trim(), files);
        if (resolved.ok) listed.add(resolved.path);
        out.push(`  ${line.trim()}`);
      }
    }
    for (const file of inside) {
      if (!listed.has(file)) out.push(`  - ${file} (not listed in ${index})`);
    }
    out.push("");
  }

  // Long memories cost their full length on every read, so a review names them.
  const long = memories
    .map((file) => ({ file, words: wordCount(fs.readFileSync(absOf(root, file), "utf8")) }))
    .filter((m) => m.words > LONG_WORDS && m.file !== CORE)
    .sort((a, b) => b.words - a.words);
  if (long.length) {
    out.push(`Long memories (over ${LONG_WORDS} words):`);
    for (const m of long) out.push(`  - ${m.file} — ${m.words} words`);
  }
  // A link that leads nowhere is a path that stops short.
  const broken = files
    .map((file) => ({ file, links: brokenLinks(fs.readFileSync(absOf(root, file), "utf8"), files) }))
    .filter((m) => m.links.length);
  if (broken.length) {
    if (long.length) out.push("");
    out.push("Broken links:");
    for (const m of broken) out.push(`  - ${m.file} links to ${m.links.map((l) => `[[${l}]]`).join(", ")}, which ${m.links.length === 1 ? "does" : "do"} not exist`);
    out.push("");
  }
  // A long index is read on the way to everything in its folder.
  const longIndexes = files
    .filter((file) => isFolderMemory(file))
    .map((file) => ({ file, words: wordCount(fs.readFileSync(absOf(root, file), "utf8")) }))
    .filter((m) => m.words > LONG_INDEX_WORDS)
    .sort((a, b) => b.words - a.words);
  if (longIndexes.length) {
    if (long.length && !broken.length) out.push("");
    out.push(`Long folder memories (over ${LONG_INDEX_WORDS} words):`);
    for (const m of longIndexes) out.push(`  - ${m.file} — ${m.words} words`);
  }
  return out.join("\n").trimEnd();
}
