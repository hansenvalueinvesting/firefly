import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { INDEX, MemoryInputError, listFiles } from "./memory.js";

/**
 * Search, for when the lists do not lead to a memory. Two ways of finding,
 * put together:
 *
 *  - by words: BM25, the usual way of ranking text by the words it shares with
 *    the question. A word that is in nearly every memory counts for little, a
 *    rare one for a lot.
 *  - by meaning: each memory is turned into vectors by a small model that runs
 *    inside firefly, so "girlfriend" can find a memory that only says "partner".
 *
 * Lists (INDEX.md) are left out: they only repeat what their memories say.
 */

export interface SearchHit {
  path: string;
  /** The part of the memory that best matches what was searched for. */
  line: string;
  /** How many of the words searched for the memory holds. */
  matched: number;
}

export interface SearchResult {
  hits: SearchHit[];
  /** Words searched for that no memory holds. */
  unknown: string[];
  /** False when meaning search was not available for this search (the model could not load). */
  semantic: boolean;
}

// ------------------------------------------------------------------- words

/** A word cut back to a common form, so "memories" finds "memory" and "deploys" finds "deploy". */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/['’]s$/, "");
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(ss|x|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) w = w.slice(0, -1);
  return w;
}

export function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem);
}

const SNIPPET = 160;

/** A long line cut down to the part around the first word found in it. */
function snippet(line: string, found: string[] = []): string {
  const flat = line.replace(/\s+/g, " ").trim();
  if (flat.length <= SNIPPET) return flat;
  const lower = flat.toLowerCase();
  const at = found.map((word) => lower.indexOf(word)).filter((i) => i >= 0);
  const first = at.length ? Math.min(...at) : 0;
  const start = Math.max(0, Math.min(first - 40, flat.length - SNIPPET));
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + SNIPPET).trim()}${start + SNIPPET < flat.length ? "…" : ""}`;
}

interface Doc {
  path: string;
  content: string;
  terms: string[];
}

function readDocs(root: string): Doc[] {
  const docs: Doc[] = [];
  for (const file of listFiles(root)) {
    if ((file.split("/").pop() ?? file) === INDEX) continue;
    let content: string;
    try {
      content = fs.readFileSync(path.join(root, ...file.split("/")), "utf8");
    } catch {
      continue; // gone between listing and reading
    }
    // The path counts too: a memory named for a thing is about that thing.
    docs.push({ path: file, content, terms: words(`${file.replace(/\.md$/, "").replace(/[/_-]+/g, " ")}\n${content}`) });
  }
  return docs;
}

/** Words too common to say what a question is about. Left out of a search unless they are all it has. */
const STOP = new Set(
  (
    "a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its " +
    "me my no not of on or our she so that the their them then there they this to was we were what when where which who " +
    "whom why will with would you your about any all also am just more most some such than too very"
  ).split(" "),
);

/** A word searched for matches the same word, or a longer one it starts ("deploy" finds "deployment"). */
const fits = (term: string, wanted: string) => term === wanted || (wanted.length >= 4 && term.startsWith(wanted));

/**
 * Rank memories by the words they share with the query (BM25). Every memory
 * that holds at least one of the words is returned, best first.
 */
export function keywordSearch(root: string, query: unknown): { hits: SearchHit[]; unknown: string[] } {
  const typed = [...new Set(String(query ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
  if (typed.length === 0) throw new MemoryInputError("search() needs at least one word to look for.");
  // "what is the wifi password" is about wifi and passwords, not about "what", "is" and "the".
  const meaningful = typed.filter((word) => word.length > 1 && !STOP.has(word));
  const raw = meaningful.length ? meaningful : typed;
  const wanted = [...new Set(raw.map(stem))];
  const docs = readDocs(root);
  const k1 = 1.2;
  const b = 0.75;
  const avg = docs.reduce((sum, d) => sum + d.terms.length, 0) / Math.max(1, docs.length);

  const df = new Map<string, number>();
  const tf = docs.map((doc) => {
    const counts = new Map<string, number>();
    for (const term of doc.terms) {
      for (const w of wanted) if (fits(term, w)) counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    for (const w of counts.keys()) df.set(w, (df.get(w) ?? 0) + 1);
    return counts;
  });

  // A word in more than half the memories says little about which one is
  // meant ("sam" in a memory all about Sam). With other words to go on, it is
  // left out; on its own, it is all there is. Small memories keep every word.
  const common = (w: string) => docs.length >= 10 && df.get(w)! > docs.length / 2;
  const useful = wanted.filter((w) => df.has(w) && !common(w));
  const counted = new Set(useful.length || wanted.some((w) => !df.has(w)) ? useful : wanted);

  const scored: Array<SearchHit & { score: number }> = [];
  docs.forEach((doc, i) => {
    const counts = new Map([...tf[i]!].filter(([w]) => counted.has(w)));
    if (counts.size === 0) return;
    let score = 0;
    for (const [w, n] of counts) {
      const idf = Math.log(1 + (docs.length - df.get(w)! + 0.5) / (df.get(w)! + 0.5));
      score += (idf * n * (k1 + 1)) / (n + k1 * (1 - b + (b * doc.terms.length) / avg));
    }
    // The line that holds the most of the words, as a pointer to why it matched.
    let line = "";
    let best = 0;
    for (const text of doc.content.split("\n")) {
      const found = new Set(words(text).flatMap((t) => [...counted].filter((w) => fits(t, w))));
      if (found.size > best) {
        best = found.size;
        line = text;
      }
    }
    scored.push({ path: doc.path, line: snippet(line, raw), matched: counts.size, score });
  });

  scored.sort((x, y) => y.score - x.score || x.path.localeCompare(y.path));
  // Report the words as they were typed, not as they were stemmed.
  const unknown = raw.filter((word) => !df.has(stem(word)));
  return { hits: scored.map(({ path: p, line, matched }) => ({ path: p, line, matched })), unknown };
}

// ----------------------------------------------------------------- meaning

/** Turns text into unit-length vectors. Queries and memories may be treated differently. */
export interface Embedder {
  /** Names the model, so vectors from another model are never compared with these. */
  model: string;
  embed(texts: string[], kind: "query" | "passage"): Promise<Float32Array[]>;
}

/** The model firefly uses: small (about 23 MB), quick on a laptop CPU, and the same everywhere. */
export const MODEL = "Xenova/all-MiniLM-L6-v2";

const loaded = new Map<string, Promise<Embedder>>();

/**
 * The built-in model, loaded once per process. The first run downloads it into
 * `modelsDir`; after that it is read from there. Its library is an optional
 * dependency: without it, or without the model, firefly searches by words only.
 */
export function localEmbedder(modelsDir: string): Promise<Embedder> {
  let ready = loaded.get(modelsDir);
  if (!ready) {
    ready = (async () => {
      const lib = (await import("@huggingface/transformers")) as typeof import("@huggingface/transformers");
      lib.env.cacheDir = modelsDir;
      // Two threads: enough for memory-sized work, and it leaves the rest of the
      // computer, such as a local language model, room to run.
      const extract = await lib.pipeline("feature-extraction", MODEL, {
        dtype: "q8",
        session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
      });
      return {
        model: `${MODEL}@q8`,
        async embed(texts: string[]) {
          if (texts.length === 0) return [];
          const out = await extract(texts, { pooling: "mean", normalize: true });
          const [n, dim] = out.dims as [number, number];
          const data = out.data as Float32Array;
          return Array.from({ length: n }, (_, i) => data.slice(i * dim, (i + 1) * dim));
        },
      };
    })();
    loaded.set(modelsDir, ready);
    // A failed load is tried again on a later search, not never.
    ready.catch(() => setTimeout(() => loaded.delete(modelsDir), RETRY_MS).unref());
  }
  return ready;
}

const RETRY_MS = 10 * 60 * 1000;

/** How close in meaning a memory must be to count as a match on meaning alone. Tuned on test questions. */
export const MIN_SIMILARITY = 0.25;

/** Words per piece a memory is cut into for meaning search. The model reads about 200 words at most. */
const CHUNK_WORDS = 80;
/** Pieces kept per memory. A memory longer than this is searched by meaning on its first part, and by words throughout. */
const MAX_CHUNKS = 64;
/**
 * Pieces sent to the model at once. Every piece in a call is padded to the
 * longest, so working memory grows with the number of pieces times their
 * length: this keeps it small however long the memories are.
 */
const BATCH = 16;

/**
 * A memory cut into pieces of about CHUNK_WORDS words, along its own lines
 * and paragraphs. Each piece carries the memory's name, which says what it is
 * about, and the heading above it.
 */
export function chunksOf(file: string, content: string): string[] {
  const name = file.replace(/\.md$/, "").split("/").slice(1).join(" ").replace(/[_-]+/g, " ");
  const units: string[] = [];
  let heading = "";
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) units.push((heading ? `${heading}: ` : "") + paragraph.join(" "));
    paragraph = [];
  };
  for (const raw of content.split("\n")) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) {
      flush();
      heading = h[1]!.trim();
      continue;
    }
    if (/^([-*+]|\d+[.)])\s/.test(line)) flush(); // each list item is a unit of its own
    paragraph.push(line);
  }
  flush();
  // A paragraph longer than a piece (a long line of chat, say) is cut into pieces of its own.
  const cut = units.flatMap((unit) => {
    const words = unit.split(/\s+/);
    if (words.length <= CHUNK_WORDS) return [unit];
    const out: string[] = [];
    for (let i = 0; i < words.length; i += CHUNK_WORDS) out.push(words.slice(i, i + CHUNK_WORDS).join(" "));
    return out;
  });

  const chunks: string[] = [];
  let current: string[] = [];
  let count = 0;
  for (const unit of cut) {
    const n = unit.split(/\s+/).length;
    if (count > 0 && count + n > CHUNK_WORDS) {
      chunks.push(current.join("\n"));
      current = [];
      count = 0;
    }
    current.push(unit);
    count += n;
  }
  if (current.length) chunks.push(current.join("\n"));
  if (chunks.length === 0) chunks.push("");
  return chunks.slice(0, MAX_CHUNKS).map((chunk) => `${name}\n${chunk}`.trim());
}

interface StoredDoc {
  hash: string;
  /** Each piece's text, for showing why it matched. */
  texts: string[];
  /** Each piece's vector, as base64 of its float32 bytes. */
  vectors: string[];
}

interface Store {
  model: string;
  docs: Record<string, StoredDoc>;
}

const toBase64 = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64");
const fromBase64 = (s: string) => {
  const bytes = Buffer.from(s, "base64");
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
};
const dot = (a: Float32Array, b: Float32Array) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
};
const hashOf = (file: string, content: string) => crypto.createHash("sha1").update(`${file}\n${content}`).digest("hex");

/**
 * Meaning search over one firefly's memory. Vectors are kept in a file in the
 * firefly's own folder (not in its memory), and only memories that changed are
 * worked out again.
 */
export class SemanticIndex {
  private store: Store | undefined;
  private vectors = new Map<string, Float32Array[]>();
  private refreshing: Promise<void> | undefined;
  private again = false;
  private closed = false;

  constructor(
    private readonly root: string,
    private readonly file: string,
    private readonly embedder: () => Promise<Embedder>,
  ) {}

  /** Stop for good, once any update under way has finished: the firefly is closing or its folder is about to move. */
  async close(): Promise<void> {
    this.closed = true;
    await this.refreshing?.catch(() => undefined);
  }

  /** Bring the vectors up to date with the memory. Calls made while one is running share it, and one more run follows. */
  refresh(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.refreshing) {
      this.again = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      try {
        do {
          this.again = false;
          await this.update();
        } while (this.again);
      } finally {
        this.refreshing = undefined;
      }
    })();
    return this.refreshing;
  }

  private load(model: string): Store {
    if (this.store?.model === model) return this.store;
    let store: Store = { model, docs: {} };
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, "utf8")) as Store;
      if (saved.model === model && saved.docs && typeof saved.docs === "object") store = saved;
    } catch {
      // Nothing kept yet, or kept by another model: start over.
    }
    this.store = store;
    this.vectors = new Map(Object.entries(store.docs).map(([p, d]) => [p, d.vectors.map(fromBase64)]));
    return store;
  }

  private async update(): Promise<void> {
    const embedder = await this.embedder();
    const store = this.load(embedder.model);
    let changed = false;
    const present = new Set<string>();
    const todo: Array<{ path: string; hash: string; texts: string[] }> = [];
    for (const doc of readDocs(this.root)) {
      present.add(doc.path);
      const hash = hashOf(doc.path, doc.content);
      if (store.docs[doc.path]?.hash !== hash) todo.push({ path: doc.path, hash, texts: chunksOf(doc.path, doc.content) });
    }
    for (const p of Object.keys(store.docs)) {
      if (!present.has(p)) {
        delete store.docs[p];
        this.vectors.delete(p);
        changed = true;
      }
    }
    // A few pieces at a time, so memory stays small, and a pause between
    // calls so firefly keeps answering agents during a large first run.
    for (const doc of todo) {
      if (this.closed) return;
      const mine: Float32Array[] = [];
      for (let i = 0; i < doc.texts.length; i += BATCH) {
        mine.push(...(await embedder.embed(doc.texts.slice(i, i + BATCH), "passage")));
        await new Promise((resolve) => setImmediate(resolve));
      }
      store.docs[doc.path] = { hash: doc.hash, texts: doc.texts, vectors: mine.map(toBase64) };
      this.vectors.set(doc.path, mine);
      changed = true;
    }
    if (changed && !this.closed) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store));
      fs.renameSync(tmp, this.file);
    }
  }

  /** Memories close in meaning to the query, closest first, each with the piece that matched best. */
  async query(text: string): Promise<Array<{ path: string; score: number; piece: string }>> {
    await this.refresh();
    const embedder = await this.embedder();
    const [q] = await embedder.embed([text], "query");
    if (!q || !this.store) return [];
    const out: Array<{ path: string; score: number; piece: string }> = [];
    for (const [p, vectors] of this.vectors) {
      let best = -1;
      let at = 0;
      vectors.forEach((v, i) => {
        const s = dot(q, v);
        if (s > best) {
          best = s;
          at = i;
        }
      });
      if (best >= MIN_SIMILARITY) out.push({ path: p, score: best, piece: this.store.docs[p]?.texts[at] ?? "" });
    }
    return out.sort((a, b) => b.score - a.score);
  }
}

// ------------------------------------------------------------------ both

/** The usual constant for reciprocal rank fusion: high enough that one list cannot drown the other. */
const FUSE = 60;

/**
 * Search by words and by meaning, and put the two rankings together
 * (reciprocal rank fusion): a memory near the top of either list rises, and
 * one near the top of both rises furthest. Without meaning search, this is
 * the word search alone.
 */
export async function searchAll(
  root: string,
  query: unknown,
  semantic?: SemanticIndex,
  limit = 8,
): Promise<SearchResult> {
  const byWords = keywordSearch(root, query);
  let byMeaning: Array<{ path: string; score: number; piece: string }> = [];
  let usedMeaning = false;
  if (semantic) {
    try {
      byMeaning = await semantic.query(String(query));
      usedMeaning = true;
    } catch {
      // The model is not available: words alone still find what they can.
    }
  }

  const scores = new Map<string, number>();
  const add = (p: string, rank: number) => scores.set(p, (scores.get(p) ?? 0) + 1 / (FUSE + rank));
  byWords.hits.forEach((hit, i) => add(hit.path, i + 1));
  byMeaning.forEach((hit, i) => add(hit.path, i + 1));

  const wordHit = new Map(byWords.hits.map((hit) => [hit.path, hit]));
  const meaningHit = new Map(byMeaning.map((hit) => [hit.path, hit]));
  const hits = [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([p]): SearchHit => {
      const w = wordHit.get(p);
      if (w && w.line) return w;
      // Found by meaning: show the piece that matched, without the name it carries.
      const piece = (meaningHit.get(p)?.piece ?? "").split("\n").slice(1).join(" ");
      return { path: p, line: snippet(piece), matched: w?.matched ?? 0 };
    });
  return { hits, unknown: byWords.unknown, semantic: usedMeaning };
}
