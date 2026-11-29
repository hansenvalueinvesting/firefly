import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Firefly's on-disk layout.
 *
 *   <home>/            the app's own folder (default ~/.firefly, or --dir)
 *   ├── memory/        the memory: INDEX.md, CORE.md, peripheral/
 *   └── state/         events.jsonl and other app state (never part of the graph)
 *
 * Every path the tools accept is relative to <home>/memory and uses "/".
 */

export const INDEX = "INDEX.md";
export const CORE = "CORE.md";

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

export function stateDir(home: string): string {
  return path.join(home, "state");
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
  /** True when the caller named a folder and got its INDEX.md */
  viaFolder: boolean;
}

/**
 * Turn a tool-supplied path into a safe file inside the memory root.
 * A folder path resolves to that folder's INDEX.md when `allowFolder` is set.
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
    fileRel = rel === "" ? INDEX : `${rel}/${INDEX}`;
    viaFolder = true;
  }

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
 *  - [[folder]]          that folder's INDEX.md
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
  // A folder's key is the folder path and it leads to the folder's INDEX.md.
  const targets: Array<{ key: string; path: string }> = [];
  for (const file of files) targets.push({ key: file.slice(0, -3), path: file });
  for (const folder of foldersOf(files)) {
    if (folder) targets.push({ key: folder, path: `${folder}/${INDEX}` });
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

// --------------------------------------------------------------------- init

export interface InitResult {
  home: string;
  memory: string;
  created: string[];
  kept: string[];
}

/**
 * Create the app folder with starter memory. Safe to run again: files that
 * already exist are never overwritten.
 */
export function initMemory(
  home: string,
  templates: string = path.join(packageRoot(), "templates", "memory"),
): InitResult {
  const root = memoryRoot(home);
  const created: string[] = [];
  const kept: string[] = [];

  const copy = (fromDir: string, toDir: string, rel: string) => {
    fs.mkdirSync(toDir, { recursive: true });
    for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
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
  fs.mkdirSync(stateDir(home), { recursive: true });
  return { home, memory: root, created: created.sort(), kept: kept.sort() };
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
const indexPathOf = (folder: string) => (folder ? `${folder}/${INDEX}` : INDEX);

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

/** Read a memory file. A folder path reads that folder's INDEX.md. */
export function readMemory(root: string, input: unknown): ReadResult {
  const target = resolvePath(root, input, { allowFolder: true });
  if (!fs.existsSync(target.abs) || !fs.statSync(target.abs).isFile()) {
    throw new MemoryNotFoundError(target.rel, nearestPaths(target.rel, listFiles(root)));
  }
  return { path: target.rel, content: fs.readFileSync(target.abs, "utf8") };
}

/**
 * The shortest [[link]] text that resolves to exactly this file:
 * the bare name when it is unique, otherwise a path long enough to be.
 * A folder's INDEX.md is linked by the folder's name.
 */
export function linkNameFor(rel: string, files: string[]): string {
  const key = baseName(rel) === INDEX && rel !== INDEX ? parentFolder(rel) : rel.slice(0, -3);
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
  /** Lines Firefly added to INDEX.md files so the new memory can be found. */
  indexLines: IndexLine[];
  /** Every file this write touched, including the indexes. */
  touched: string[];
}

/**
 * Create or overwrite a memory file, keeping the indexes above it in step:
 * missing folders get an INDEX.md, and anything new is linked from its parent.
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
  const line = oneLine(summary);
  if (created && !line) {
    throw new MemoryInputError(
      `"${target.rel}" is a new file, so it needs a one-line summary. The summary becomes its INDEX entry.`,
    );
  }

  const indexLines: IndexLine[] = [];
  const touched = new Set<string>();

  const appendToIndex = (indexRel: string, targetRel: string, text: string) => {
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

  // Make sure every folder on the way down exists and has an INDEX.md.
  const folders = parentFolder(target.rel).split("/").filter(Boolean);
  const newFolders: string[] = [];
  for (let depth = 0; depth <= folders.length; depth++) {
    const folder = folders.slice(0, depth).join("/");
    const indexRel = indexPathOf(folder);
    fs.mkdirSync(absOf(root, folder), { recursive: true });
    if (indexRel !== target.rel && !fs.existsSync(absOf(root, indexRel))) {
      fs.writeFileSync(absOf(root, indexRel), `# ${titleFor(folder)}\n\n`);
      touched.add(indexRel);
      if (folder) newFolders.push(folder);
    }
  }

  fs.writeFileSync(target.abs, content);
  touched.add(target.rel);

  // Link new folders from their parents, top down.
  for (const folder of newFolders) {
    appendToIndex(indexPathOf(parentFolder(folder)), indexPathOf(folder), `${line} (folder)`);
  }

  // Link the file itself (or, for a new INDEX.md, its folder) from the parent.
  if (line) {
    const isIndex = baseName(target.rel) === INDEX;
    if (!isIndex) {
      appendToIndex(indexPathOf(parentFolder(target.rel)), target.rel, line);
    } else if (target.rel !== INDEX) {
      const folder = parentFolder(target.rel);
      appendToIndex(indexPathOf(parentFolder(folder)), target.rel, `${line} (folder)`);
    }
  }

  return {
    path: target.rel,
    created,
    // Re-read: when the written file is itself an index, it may have gained a line.
    content: fs.readFileSync(target.abs, "utf8"),
    indexLines,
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
