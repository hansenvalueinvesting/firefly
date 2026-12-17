import { CORE, CORE_EMPTY, isFolderMemory, readMemory } from "./memory.js";
import { findByLayers, isWeak, keywordSearch, words, type Found, type SemanticIndex, type Spread } from "./search.js";

/**
 * How forget finds what an agent means. The agent says what to forget in its
 * own words; firefly finds the memory, then the one sentence or list item in
 * it that says that, and takes it out. When what was said names a whole memory
 * (every word of it is in the memory's title), the whole memory goes.
 */

/** One sentence or list item of a memory, with where it sits, so it can be taken out exactly. */
export interface Unit {
  text: string;
  /** What to cut from the memory: the unit and the space or line break after it. */
  from: number;
  to: number;
}

/** A memory's sentences and list items. Headings are left out: they name the memory, they are not facts in it. */
export function unitsOf(content: string): Unit[] {
  const units: Unit[] = [];
  let at = 0;
  for (const line of content.split("\n")) {
    const start = at;
    const end = at + line.length;
    at = end + 1; // the line break
    if (!line.trim() || /^\s*#{1,6}\s/.test(line)) continue;
    const lineEnd = Math.min(content.length, end + 1);
    if (/^\s*([-*+]|\d+[.)])\s/.test(line)) {
      units.push({ text: line.trim(), from: start, to: lineEnd });
      continue;
    }
    const parts = line.split(/(?<=[.!?])(\s+)/);
    let pos = start;
    const sentences: Array<{ text: string; from: number; to: number }> = [];
    for (let i = 0; i < parts.length; i += 2) {
      const text = parts[i]!;
      const gap = parts[i + 1] ?? "";
      if (text.trim()) sentences.push({ text: text.trim(), from: pos, to: pos + text.length + gap.length });
      pos += text.length + gap.length;
    }
    // The last sentence on a line takes the line break with it only when the line is then empty.
    if (sentences.length === 1) sentences[0]!.to = lineEnd;
    units.push(...sentences);
  }
  return units;
}

/** The memory with one unit taken out, and no gap left where it was. */
export function without(content: string, unit: Unit): string {
  let before = content.slice(0, unit.from);
  const after = content.slice(unit.to);
  // A sentence taken from the end of a line leaves no space behind it.
  if (after === "" || after.startsWith("\n")) before = before.replace(/[ \t]+$/, "");
  return (before + after).replace(/\n{3,}/g, "\n\n");
}

const LEAD = /^(please\s+)?(forget|remove|delete|drop|erase)\s+(everything\s+|all\s+|anything\s+)?(about\s+|that\s+|the fact that\s+|what\s+you\s+know\s+about\s+)?/i;
const STOP = new Set("a an and are as at be but by for from has have he her his i if in into is it its my no not of on or our she so that the their them they this to was we were what when where which who will with you your about".split(" "));
const meaningful = (text: string) => [...new Set(words(text).filter((w) => w.length > 1 && !STOP.has(w)))];
const titleOf = (file: string, content: string) => `${/^#{1,6}\s+(.+)$/m.exec(content)?.[1] ?? ""} ${file.split("/").pop()!.replace(/\.md$/, "").replace(/[-_]+/g, " ")}`;

/** A sentence must be at least this close in meaning, or hold at least half the words said, to be what was meant. */
export const FORGET_MEANING = 0.4;
const FORGET_WORDS = 0.5;
/** The best part must beat the next by this much, or firefly is not sure which is meant. */
export const UNSURE = 0.08;

export interface ToForget {
  path: string;
  /** The sentence or list item to take out. Left out when the whole memory is meant. */
  unit?: Unit;
  /** The memory as it reads now. */
  content: string;
  /** How the search reached it. Left out for something found in core alone. */
  found?: Found;
  /** Set when two parts fit about equally, so nothing should be taken out: the two it could be. */
  unsure?: Array<{ path: string; text: string }>;
}

/**
 * What `said` asks to forget: a memory and the part of it that says so.
 * Undefined when nothing saved fits.
 */
export async function findToForget(root: string, said: string, semantic?: SemanticIndex, spread?: Spread): Promise<ToForget | undefined> {
  const what = said.trim().replace(/\s+/g, " ").replace(LEAD, "").trim() || said.trim();
  const searched = await findByLayers(root, what, semantic, spread, true);
  const found = searched && !isWeak(searched) ? searched : undefined;

  // The memory the search landed on, and the few that came close: the sentence meant may be in any of them.
  const isMemory = (p: string) => p.startsWith("peripheral/") && p !== CORE && !isFolderMemory(p);
  const candidates: string[] = [];
  const add = (p?: string) => {
    if (p && isMemory(p) && !candidates.includes(p)) candidates.push(p);
  };
  if (found && !found.folder) add(found.path);
  add(found?.runnerUp);
  let byMeaning: Array<{ path: string; score: number }> = [];
  try {
    byMeaning = (await semantic?.query(what)) ?? [];
  } catch {
    // Words alone still find what they can.
  }
  if (found) {
    for (const hit of byMeaning.filter((h) => isMemory(h.path)).slice(0, 3)) add(hit.path);
    for (const hit of keywordSearch(root, what).hits.filter((h) => isMemory(h.path)).slice(0, 3)) add(hit.path);
  }
  // Core is never searched, but what it holds can be forgotten like anything else.
  candidates.push(CORE);

  const wanted = meaningful(what);
  // Named by its title alone: the whole memory is meant.
  const first = candidates[0]!;
  if (found && !found.folder && first !== CORE && wanted.length > 0) {
    const content = readMemory(root, first).content;
    const title = new Set(words(titleOf(first, content)));
    if (wanted.every((w) => title.has(w))) return { path: first, content, found };
  }

  const pool: Array<{ path: string; content: string; unit: Unit; title: string }> = [];
  for (const file of candidates) {
    let content: string;
    try {
      content = readMemory(root, file).content;
    } catch {
      continue;
    }
    const title = /^#{1,6}\s+(.+)$/m.exec(content)?.[1]?.trim() ?? "";
    for (const unit of unitsOf(content)) {
      if (file === CORE && unit.text === CORE_EMPTY) continue;
      pool.push({ path: file, content, unit, title });
    }
  }
  if (pool.length === 0) return undefined;

  let meaning: number[] = pool.map(() => 0);
  if (semantic) {
    try {
      const [q, ...vectors] = await semantic.embed([what, ...pool.map((p) => (p.title ? `${p.title}: ${p.unit.text}` : p.unit.text))]);
      meaning = vectors.map((v) => {
        let sum = 0;
        for (let i = 0; i < v.length; i++) sum += v[i]! * q![i]!;
        return sum;
      });
    } catch {
      // The model is not available.
    }
  }
  const scored: Array<{ at: number; score: number }> = [];
  pool.forEach((p, i) => {
    const have = new Set(words(p.unit.text));
    const shared = wanted.length ? wanted.filter((w) => have.has(w)).length / wanted.length : 0;
    if (meaning[i]! < FORGET_MEANING && shared < FORGET_WORDS) return;
    // The memory the search chose counts for a little: between two like sentences, the one there is meant.
    scored.push({ at: i, score: meaning[i]! + 0.5 * shared + (p.path === first ? 0.1 : 0) });
  });
  scored.sort((a, b) => b.score - a.score);
  const [best, second] = scored;
  if (!best) return undefined;
  const hit = pool[best.at]!;
  // Two parts fit about equally: taking the wrong one out is worse than taking nothing out.
  if (second && second.score > best.score - UNSURE && pool[second.at]!.unit.text !== hit.unit.text) {
    const other = pool[second.at]!;
    return { path: hit.path, content: hit.content, found, unsure: [hit, other].map((p) => ({ path: p.path, text: p.unit.text })) };
  }
  return { path: hit.path, unit: hit.unit, content: hit.content, found };
}
