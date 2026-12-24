import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CORE, MemoryInputError, PERIPHERAL_INDEX, childrenOf, folderMemoryOf, isFolderMemory, listFiles } from "./memory.js";

/**
 * How enlighten finds what an agent asks about. Two ways of scoring a memory,
 * put together:
 *
 *  - by words: BM25, the usual way of ranking text by the words it shares with
 *    the question. A word that is in nearly every memory counts for little, a
 *    rare one for a lot.
 *  - by meaning: each memory is turned into vectors by a small model that runs
 *    inside firefly, so "girlfriend" can find a memory that only says "partner".
 *
 * Every memory is scored at once. findBest then takes the one with the highest
 * score: enlighten and forget are after one memory. findByLayers walks the
 * folders from "peripheral" down instead, and can stop at a folder: remember
 * needs to know where a topic belongs.
 */

export interface SearchHit {
  path: string;
  /** The part of the memory that best matches what was searched for. */
  line: string;
  /** How many of the words searched for the memory holds. */
  matched: number;
  /** How well the memory matched by words (BM25). */
  score?: number;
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

/**
 * A code such as "CW-400", "AQ-7" or "v3.3": parts joined by "-" or ".", at
 * least one with a digit. Its parts are words too, but on their own "cw" and
 * "400" also find "CW-200", so the whole code is kept as a word of its own.
 */
const CODE = /[\p{L}\p{N}]+(?:[-.][\p{L}\p{N}]+)+/gu;
const isCode = (word: string) => /[-.]/.test(word);

function codes(lower: string): string[] {
  return (lower.match(CODE) ?? []).filter((code) => /\p{N}/u.test(code));
}

export function words(text: string): string[] {
  const lower = text.toLowerCase();
  return [...(lower.match(/[\p{L}\p{N}]+/gu) ?? []).map(stem), ...codes(lower)];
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

/** A memory's first heading, or "" when it has none or cannot be read. */
function headingOf(root: string, file: string): string {
  try {
    return /^#{1,6}\s+(.+)$/m.exec(fs.readFileSync(path.join(root, ...file.split("/")), "utf8"))?.[1]?.trim() ?? "";
  } catch {
    return "";
  }
}

function readDocs(root: string): Doc[] {
  const docs: Doc[] = [];
  for (const file of listFiles(root)) {
    let content: string;
    try {
      content = fs.readFileSync(path.join(root, ...file.split("/")), "utf8");
    } catch {
      continue; // gone between listing and reading
    }
    // The path counts too: a memory named for a thing is about that thing.
    // A folder's memory names everything inside it in its links; those names
    // belong to the memories they lead to, so only the words beside them count.
    const text = isFolderMemory(file)
      ? content.replace(/\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]+))?\]\]/g, (_, _target: string, alias?: string) => alias ?? "")
      : content;
    docs.push({ path: file, content, terms: words(`${file.replace(/\.md$/, "").replace(/[/_]+/g, " ")}\n${text}`) });
  }
  return docs;
}

/** Words too common to say what a question is about. Left out of a search unless they are all it has. */
const STOP = new Set(
  (
    "a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its " +
    "me my no not of on or our she so that the their them then there they this to was we were what when where which who " +
    "whom why will with would you your about any all also am just more most some such than too very like"
  ).split(" "),
);

/**
 * A word searched for matches the same word, or a longer one it starts ("deploy"
 * finds "deployment"). A code matches only itself: "CW-40" is not "CW-400".
 */
const fits = (term: string, wanted: string) =>
  term === wanted || (wanted.length >= 4 && !isCode(wanted) && term.startsWith(wanted));

/**
 * Rank memories by the words they share with the query (BM25). Every memory
 * that holds at least one of the words is returned, best first.
 */
export function keywordSearch(root: string, query: unknown): { hits: SearchHit[]; unknown: string[]; asked: number } {
  const lower = String(query ?? "").toLowerCase();
  const typed = [...new Set([...(lower.match(/[\p{L}\p{N}]+/gu) ?? []), ...codes(lower)])];
  if (typed.length === 0) throw new MemoryInputError("Give at least one word to look for.");
  // "what is the wifi password" is about wifi and passwords, not about "what", "is" and "the".
  const meaningful = typed.filter((word) => word.length > 1 && !STOP.has(word));
  const raw = meaningful.length ? meaningful : typed;
  const wanted = [...new Set(raw.map((word) => (isCode(word) ? word : stem(word))))];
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
  // A code no memory has is not reported: its parts already are, if missing.
  const unknown = raw.filter((word) => !isCode(word) && !df.has(stem(word)));
  return { hits: scored, unknown, asked: wanted.length };
}

/**
 * Names and phrases in the query that no memory holds as written: quoted
 * phrases, and runs of two or more capitalised words ("Software Engineer
 * Manager"). Each word may be saved somewhere while the whole is not, and a
 * question built on a name that was never said cannot be answered from a close one.
 */
export function missingPhrases(root: string, query: unknown): string[] {
  const text = String(query ?? "");
  const quoted = [...text.matchAll(/["“]([^"”]+)["”]/g)].map((m) => m[1]!.trim());
  const named: string[] = [];
  let run: string[] = [];
  const end = () => {
    if (run.length >= 2) named.push(run.join(" "));
    run = [];
  };
  for (const token of text.split(/\s+/)) {
    const word = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    const capital = /^\p{Lu}/u.test(word) && !STOP.has(word.toLowerCase());
    if (capital) run.push(word);
    else end();
    // A comma or full stop ends a name even between capitals.
    if (capital && /[,.;:!?)]$/.test(token)) end();
  }
  end();
  const phrases = [...new Set([...quoted, ...named])]
    .map((phrase) => ({ phrase, terms: (phrase.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem) }))
    .filter((p) => p.terms.length >= 2);
  if (phrases.length === 0) return [];
  const docs = readDocs(root).map((doc) => (doc.content.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem));
  const holds = (terms: string[], doc: string[]) => {
    for (let i = 0; i + terms.length <= doc.length; i++) if (terms.every((t, j) => doc[i + j] === t)) return true;
    return false;
  };
  return phrases.filter((p) => !docs.some((doc) => holds(p.terms, doc))).map((p) => p.phrase);
}

// ----------------------------------------------------------------- meaning

/** Turns text into unit-length vectors. Queries and memories may be treated differently. */
export interface Embedder {
  /** Names the model, so vectors from another model are never compared with these. */
  model: string;
  embed(texts: string[], kind: "query" | "passage"): Promise<Float32Array[]>;
}

/**
 * The model firefly uses: firefly lumen, small (about 23 MB), quick on a laptop
 * CPU, and trained on searches of saved memories. Pinned to one version, so
 * every install searches the same way.
 */
export const MODEL = "hansenvalueinvesting/firefly-lumen";
const MODEL_VERSION = "160db524401f0d59a63edb336b43ffecf3fa0596";
/**
 * Lumen's scores run about a tenth lower than those of the model it was trained
 * from, which the cut-offs in this file were set for. Its vectors are stretched
 * to make up for it.
 */
const LUMEN_SCALE = Math.sqrt(1.1);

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
      const options = { dtype: "q8" as const, session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 } };
      // Lumen only: if it cannot be fetched, no other model stands in for it.
      const extract = await lib.pipeline("feature-extraction", MODEL, { ...options, revision: MODEL_VERSION });
      return {
        model: `${MODEL}@q8`,
        async embed(texts: string[]) {
          if (texts.length === 0) return [];
          const out = await extract(texts, { pooling: "mean", normalize: true });
          const [n, dim] = out.dims as [number, number];
          const data = out.data as Float32Array;
          return Array.from({ length: n }, (_, i) => {
            const vector = data.slice(i * dim, (i + 1) * dim);
            for (let k = 0; k < vector.length; k++) vector[k]! *= LUMEN_SCALE;
            return vector;
          });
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

/** How close in meaning a memory must be to count at all, when it also shares a word with the question. Tuned on test questions. */
export const MIN_SIMILARITY = 0.25;
/** How close it must be to count with no word in common: below this, a match on meaning alone is mostly chance. */
export const MEANING_ALONE = 0.3;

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

  /** Vectors for any texts, from the same model as the memory's own: for comparing a sentence with what was asked. */
  async embed(texts: string[], kind: "query" | "passage" = "passage"): Promise<Float32Array[]> {
    return (await this.embedder()).embed(texts, kind);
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

  /**
   * Whether another memory already says something close to `text`: the
   * sentence closest in meaning, in the few memories nearest to it. Compared
   * sentence by sentence, since one fact inside a long memory is far from the
   * memory as a whole. Returns nothing when no sentence is that close.
   */
  async similar(text: string, except?: string): Promise<{ path: string; sentence: string; score: number } | undefined> {
    const mine = sentencesOf(text).slice(0, SIMILAR_SENTENCES);
    if (mine.length === 0) return undefined;
    const near = (await this.query(text.split(/\s+/).slice(0, CHUNK_WORDS).join(" "))).filter((h) => h.path !== except && h.path !== CORE && !isFolderMemory(h.path)).slice(0, SIMILAR_MEMORIES);
    if (near.length === 0) return undefined;
    const embedder = await this.embedder();
    const asked = await embedder.embed(mine, "passage");
    let best: { path: string; sentence: string; score: number } | undefined;
    for (const hit of near) {
      let theirs: string[];
      try {
        theirs = sentencesOf(fs.readFileSync(path.join(this.root, ...hit.path.split("/")), "utf8")).slice(0, 40);
      } catch {
        continue;
      }
      if (theirs.length === 0) continue;
      const vectors = await embedder.embed(theirs, "passage");
      vectors.forEach((v, i) => {
        for (const q of asked) {
          const score = dot(q, v);
          if (score >= SIMILAR && score > (best?.score ?? 0)) best = { path: hit.path, sentence: theirs[i]!, score };
        }
      });
    }
    return best;
  }
}

/** A saved memory this close in meaning to what remember is saving may be about the same thing: remember shows it before saving. Chosen by trying it on a copy of a real memory; to be tuned on the search test. */
export const CLOSE_MEMORY = 0.5;
/** Of those, only the ones this near the best match: a long save is somewhat close to many memories. */
export const CLOSE_TO_BEST = 0.1;
/** How many of them remember shows in full; the others by title. */
export const CLOSE_IN_FULL = 3;

/** A sentence in another memory this close in meaning says the same thing, or the same thing with a different detail. */
export const SIMILAR = 0.8;
const SIMILAR_MEMORIES = 3;
const SIMILAR_SENTENCES = 8;
/** A memory's sentences and list items, headings left out. Very short ones say too little to compare. */
export function sentencesOf(content: string): string[] {
  return content
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .map((line) => line.replace(/^\s*[-*]\s+/, ""))
    .join("\n")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.split(/\s+/).length >= 4);
}

/** How much of a connected memory's score a memory gains in a search. Chosen by test: see bench/search-models. */
export const SPREAD_SHARE = 0.3;

// ---------------------------------------------------------- the best match

export interface Found {
  /** The memory, or the folder's own memory, that was found. */
  path: string;
  /** True when a folder was found: the topic is wider than one memory. */
  folder: boolean;
  /** The part that matched best, as a pointer to why. */
  line: string;
  /** A close second at the last turn, worth opening if the first is not it. */
  runnerUp?: string;
  /** Words looked for that no memory holds. */
  unknown: string[];
  /** False when meaning search was not available (the model could not load). */
  semantic: boolean;
  /**
   * How well what was found fits on its own terms, not against the rest of the
   * firefly: the share of the words asked that it holds, and how close it is
   * in meaning (0 when meaning search found nothing or was not available).
   */
  fit: Fit;
  /** How the answer was found, for showing: one step for findBest, one for each folder looked into for findByLayers. */
  steps: Step[];
  /** Up to two more memories that came close, best first: the runner-up, then the next best anywhere. */
  also: string[];
  /** Other memories close in meaning, closest first, each with the piece that matched: enlighten shows these beside the one found. Only findBest gives any. */
  near: Near[];
}

export interface Near {
  path: string;
  piece: string;
}

export interface Fit {
  words: number;
  meaning: number;
}

/** A match this close in meaning fits, whatever words it holds. */
export const FITS_BY_MEANING = 0.45;

/**
 * True when the best match is only the nearest thing there is: it lacks some
 * of the words asked and is not close in meaning either. Every score in the
 * search is a share of the best match, so the best always looks strong there.
 */
export function isWeak(found: Pick<Found, "fit" | "semantic">): boolean {
  if (found.fit.words >= 1) return false;
  return found.semantic ? found.fit.meaning < FITS_BY_MEANING : true;
}

/** The connections between memories, for letting a match back up the memories connected to it. */
export interface Spread {
  /** What a memory is connected to, each with how strongly (0 to 1). */
  of(path: string): Array<{ path: string; weight: number }>;
  /** How much of a neighbour's score is passed on. */
  share: number;
}

/** One option weighed in a folder: a memory, or a folder (given as its own memory). */
export interface Option {
  path: string;
  folder: boolean;
  score: number;
}

/**
 * One step of a search. outcome: "best" took the highest score of every
 * memory (findBest). The rest are turns of the walk: "in" went into a folder, "landed" ended on a
 * memory, "tie" / "broad" / "itself" / "empty" stopped at this folder because
 * the top matches were about equal, there was no clear winner and the folder's
 * own memory fit about as well, the folder's own memory fit best, or nothing
 * inside fit.
 */
export interface Step {
  folder: string;
  /** The best few options, best first. */
  options: Option[];
  /** How well the folder's own memory fit. */
  own: number;
  picked?: string;
  outcome: "best" | "in" | "landed" | "tie" | "broad" | "itself" | "empty";
  /** best / in / landed: the pick beat the next one by a clear margin (or had no rival). */
  clear?: boolean;
}

/** How many options a step keeps for showing. */
const SHOWN = 3;
const round = (n: number) => Math.round(n * 100) / 100;

/** Two things inside a folder this close (the first under this many times the second) are a tie: the topic is the folder. */
export const TIE = 1.1;
/** Closer than this is a tie too when the folder's own memory also fits about as well as the best thing in it. */
export const CLEAR_WIN = 1.3;
/** A second this close to the first (as a share of it) is named as a runner-up. */
export const CLOSE = 0.7;
/** A memory scoring this share of the best one is named as also close. */
export const ALSO = 0.5;
/** How many memories are named as also close. */
const ALSO_SHOWN = 2;

/** A memory at least this share as close in meaning as the closest one is shown beside the one found. A share, since how close the closest is differs from search to search. Chosen on the LongMemEval saves. */
export const NEAR_BEST = 0.5;
/** The most memories one search shows, the one found included: in a large firefly, many are half as close as the closest. */
export const MOST_SHOWN = 5;

/** The memories to show beside the one found, from those close in meaning (closest first). */
export function nearOf(hits: Array<{ path: string; score: number; piece: string }>, found: string): Near[] {
  const memories = hits.filter((h) => h.path.startsWith("peripheral/") && !isFolderMemory(h.path));
  const floor = (memories[0]?.score ?? 0) * NEAR_BEST;
  return memories
    .filter((h) => h.path !== found && h.score >= floor)
    .slice(0, MOST_SHOWN - 1)
    // A piece starts with its memory's name, which the path already says.
    .map((h) => ({ path: h.path, piece: h.piece.split("\n").slice(1).join("\n").trim() }));
}

/** How a memory opens: its first sentence, headings left out. */
export function openingOf(content: string): string {
  const line = content.split("\n").find((l) => l.trim() && !l.trim().startsWith("#")) ?? "";
  return snippet(line.trim().replace(/^[-*]\s+/, "").split(/(?<=[.!?])\s+/)[0]!);
}

/** A memory named exactly what was asked gains this much: "CW-200" means the memory on it, not one that mentions it. */
export const NAMED = 0.5;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * A search with its relative times made exact: "next year" becomes the year,
 * "last month" the month and its year, "yesterday" the date. Memories hold
 * dates, not words like these, so this is what lets them match.
 */
export function withDates(query: string, now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = (by: number) => {
    const d = new Date(year, now.getMonth() + by, 1);
    return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  };
  const dayBy = (by: number) => day(new Date(year, now.getMonth(), now.getDate() + by));
  return query
    .replace(/\b(?:the\s+)?(next|following|coming)\s+year\b/gi, String(year + 1))
    .replace(/\b(?:the\s+)?(last|previous)\s+year\b/gi, String(year - 1))
    .replace(/\bthis\s+year\b/gi, String(year))
    .replace(/\bnext\s+month\b/gi, month(1))
    .replace(/\b(last|previous)\s+month\b/gi, month(-1))
    .replace(/\bthis\s+month\b/gi, month(0))
    .replace(/\byesterday\b/gi, dayBy(-1))
    .replace(/\btomorrow\b/gi, dayBy(1))
    .replace(/\btoday\b/gi, dayBy(0));
}

/** Every memory's score for one query, and what is needed to describe the one chosen. */
interface Scored {
  /** Each memory that matched, folders' own memories included, with its score. */
  own: Map<string, number>;
  /** The same, best first. */
  best: Array<[string, number]>;
  byMeaning: Array<{ path: string; score: number; piece: string }>;
  lineOf: (p: string) => string;
  fitOf: (p: string) => Fit;
  result: Pick<Found, "unknown" | "semantic">;
}

/**
 * Score every memory for a query: how well it matches by words, plus how well
 * by meaning, each as a share of the best match in the firefly, plus a little
 * for its name and for the memories connected to it. Undefined when nothing matches.
 */
async function scoreAll(root: string, asked: unknown, semantic: SemanticIndex | undefined, spread: Spread | undefined, now: Date): Promise<Scored | undefined> {
  const query = typeof asked === "string" ? withDates(asked, now) : asked;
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

  const inPeripheral = (p: string) => p.startsWith("peripheral/") && p !== CORE;
  const meant = new Set(byMeaning.filter((h) => h.score >= MEANING_ALONE).map((h) => h.path));
  const worded = new Set(byWords.hits.map((h) => h.path));
  // Each way of matching backs the other up. A memory found by words alone
  // must hold more than half the words asked ("Alex" alone says little
  // about "who is Alex dating"); one found by meaning alone must be close.
  // When that leaves nothing, half the words will do: a near match, with the
  // words no memory has named, tells an agent more than nothing at all.
  const backed = (share: (matched: number) => boolean) =>
    byWords.hits.filter((h) => inPeripheral(h.path) && (meant.has(h.path) || share(h.matched)));
  const meaningHits = byMeaning.filter((h) => inPeripheral(h.path) && (worded.has(h.path) || h.score >= MEANING_ALONE));
  let wordHits = backed((n) => n * 2 > byWords.asked || byWords.asked === 1);
  if (wordHits.length === 0 && meaningHits.length === 0) wordHits = backed((n) => n * 2 >= byWords.asked);
  const topMeaning = Math.max(MIN_SIMILARITY, ...meaningHits.map((h) => h.score));
  const own = new Map<string, number>();
  const add = (p: string, v: number) => own.set(p, (own.get(p) ?? 0) + v);
  // A memory holding one of three words asked counts for a third of one holding all three.
  const share = (h: SearchHit) => Math.min(1, h.matched / Math.max(1, byWords.asked));
  const topWords = Math.max(0, ...wordHits.map((h) => (h.score ?? 0) * share(h)));
  for (const h of wordHits) if (topWords > 0) add(h.path, ((h.score ?? 0) * share(h)) / topWords);
  // Meaning counts from the floor of a match up, so a bare pass adds little.
  const span = topMeaning - MIN_SIMILARITY;
  for (const h of meaningHits) add(h.path, span > 0 ? (h.score - MIN_SIMILARITY) / span : 1);
  const result = { unknown: byWords.unknown, semantic: usedMeaning };
  if (own.size === 0) return undefined;
  // A memory named exactly what was asked is the one meant. It must have matched by itself already.
  const said = new Set(words(String(query)).filter((w) => !STOP.has(w)));
  const sameWords = (text: string) => {
    const have = new Set(words(text));
    return said.size > 0 && have.size === said.size && [...said].every((w) => have.has(w));
  };
  for (const [p, v] of own) {
    if (isFolderMemory(p)) continue;
    const name = p.split("/").pop()!.replace(/\.md$/i, "");
    // As written, for a code ("cw-200"), and with its words apart, for a name ("price-list").
    if (sameWords(name) || sameWords(name.replace(/[-_]+/g, " ")) || sameWords(headingOf(root, p))) own.set(p, v + NAMED);
  }
  // A memory gains a share of what the memories it is connected to scored. Only a memory
  // that matched by itself can gain: a connection backs a match up, it does not make one.
  if (spread) {
    const gains = new Map<string, number>();
    for (const [p, score] of own) {
      const near = spread.of(p).filter((c) => (own.get(c.path) ?? 0) > 0);
      if (near.length === 0) continue;
      let sum = 0;
      for (const c of near) sum += c.weight * own.get(c.path)!;
      // Divided by how widely connected the memory is, so one that everything names does not win on that alone.
      gains.set(p, score + (spread.share * sum) / Math.sqrt(Math.max(1, spread.of(p).length)));
    }
    for (const [p, v] of gains) own.set(p, v);
  }

  const wordLine = new Map(wordHits.map((h) => [h.path, h.line]));
  const meaningLine = new Map(meaningHits.map((h) => [h.path, h.piece.split("\n").slice(1).join(" ")]));
  const lineOf = (p: string) => wordLine.get(p) || snippet(meaningLine.get(p) ?? "");
  const wordShare = new Map(byWords.hits.map((h) => [h.path, share(h)]));
  const closeness = new Map(byMeaning.map((h) => [h.path, h.score]));
  const fitOf = (p: string): Fit => ({ words: round(wordShare.get(p) ?? 0), meaning: round(closeness.get(p) ?? 0) });

  const best = [...own].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { own, best, byMeaning, lineOf, fitOf, result };
}

const folderOf = (memory: string) => memory.split("/").slice(0, -1).join("/");

/** The memories that came close to the one found, wherever they are: an agent can read them when the first is not it. */
function alsoFor(best: Array<[string, number]>, found: string, runnerUp?: string): string[] {
  const floor = (best[0]?.[1] ?? 0) * ALSO;
  const rest = best.filter(([p, v]) => v >= floor && !isFolderMemory(p)).map(([p]) => p);
  return [...new Set([...(runnerUp ? [runnerUp] : []), ...rest])].filter((p) => p !== found).slice(0, ALSO_SHOWN);
}

/**
 * The memory that best fits a query: the highest score of all, wherever it is.
 *
 * When a folder's own memory scores highest, the best memory inside that
 * folder is taken: the search is after one memory, and the folder says where
 * to look. The folder itself is the answer only when nothing inside matched.
 *
 * Returns undefined when nothing matches.
 */
export async function findBest(root: string, asked: unknown, semantic?: SemanticIndex, spread?: Spread, now: Date = new Date()): Promise<Found | undefined> {
  const scored = await scoreAll(root, asked, semantic, spread, now);
  if (!scored) return undefined;
  const { own, best, byMeaning, lineOf, fitOf, result } = scored;
  let found = best[0]![0];
  while (isFolderMemory(found)) {
    const inside = best.find(([p]) => p !== found && p.startsWith(`${folderOf(found)}/`));
    if (!inside) break;
    found = inside[0];
  }
  const score = own.get(found)!;
  const others = best.filter(([p]) => p !== found && !isFolderMemory(p));
  const second = others[0];
  const runnerUp = second && second[1] >= score * CLOSE ? second[0] : undefined;
  const option = ([p, v]: [string, number]): Option => ({ path: p, folder: isFolderMemory(p), score: round(v) });
  const step: Step = {
    folder: "peripheral/",
    options: [option([found, score]), ...others.slice(0, SHOWN - 1).map(option)],
    own: round(own.get(PERIPHERAL_INDEX) ?? 0),
    outcome: "best",
    picked: found,
    clear: !second || score >= second[1] * CLEAR_WIN,
  };
  return {
    path: found,
    folder: isFolderMemory(found),
    line: lineOf(found),
    ...(runnerUp ? { runnerUp } : {}),
    ...result,
    fit: fitOf(found),
    steps: [step],
    also: alsoFor(best, found, runnerUp),
    near: nearOf(byMeaning, found),
  };
}

/** One memory in the list a person gets when searching on the map. */
export interface Listed {
  path: string;
  /** Its first heading, or its file name when it has none. */
  title: string;
}

/** A memory scoring less than this share of the best one is left out of the list, unless its name matches. */
export const LISTED = 0.3;
/** The most memories the list holds. */
export const MOST_LISTED = 30;

/**
 * The memories that match a query, best first, for a person typing in the
 * search bar. Scored as enlighten scores them, but a name that holds every
 * word typed comes first, and a word may be half typed: "gre" finds "Greenhouse".
 */
export async function searchList(root: string, asked: string, semantic?: SemanticIndex, spread?: Spread, now: Date = new Date()): Promise<Listed[]> {
  const parts = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const typed = parts(asked);
  if (typed.length === 0) return [];
  const telling = typed.filter((w) => !STOP.has(w));
  const wanted = telling.length ? telling : typed;

  const scored = await scoreAll(root, asked, semantic, spread, now);
  const top = scored?.best[0]?.[1] ?? 0;
  const ranked: Array<Listed & { rank: number }> = [];
  for (const file of listFiles(root)) {
    const name = file.split("/").pop()!.replace(/\.md$/i, "");
    const title = headingOf(root, file) || name;
    const have = parts(`${title} ${name}`);
    const named = wanted.every((w) => have.some((h) => h.startsWith(w)));
    const share = top > 0 ? (scored!.own.get(file) ?? 0) / top : 0;
    if (named || share >= LISTED) ranked.push({ path: file, title, rank: share + (named ? 1 : 0) });
  }
  ranked.sort((a, b) => b.rank - a.rank || a.path.localeCompare(b.path));
  return ranked.slice(0, MOST_LISTED).map(({ path: file, title }) => ({ path: file, title }));
}

/**
 * Find where a topic belongs by walking the folders.
 *
 *  1. Every memory gets one score (scoreAll).
 *  2. A folder is as strong as the best thing in it, its own memory included,
 *     so a short folder description cannot hide a strong match below it.
 *  3. From "peripheral", pick the best thing inside. A memory ends the walk.
 *     For a folder, look inside. When two things inside match about equally
 *     (TIE), or nearly so (CLEAR_WIN) while the folder's own memory fits as
 *     well, the topic is the folder itself, so stop there. So is a folder
 *     whose own memory clearly beats everything in it (CLEAR_WIN), or where
 *     nothing inside fits. Otherwise go into the best thing inside.
 *
 * Returns undefined when nothing matches.
 */
export async function findByLayers(root: string, asked: unknown, semantic?: SemanticIndex, spread?: Spread, now: Date = new Date()): Promise<Found | undefined> {
  const scored = await scoreAll(root, asked, semantic, spread, now);
  if (!scored) return undefined;
  const { own, best, lineOf, fitOf, result } = scored;
  const files = listFiles(root);
  // A folder's strength: the best of its own memory and everything below it.
  const strength = new Map<string, number>();
  const folderScore = (folder: string): number => {
    const known = strength.get(folder);
    if (known !== undefined) return known;
    let best = own.get(folderMemoryOf(folder)) ?? 0;
    for (const [p, v] of own) if (p.startsWith(`${folder}/`) && v > best) best = v;
    strength.set(folder, best);
    return best;
  };
  const scoreOf = (child: string) => (isFolderMemory(child) ? folderScore(child.split("/").slice(0, -1).join("/")) : own.get(child) ?? 0);
  const ranked = (folder: string) =>
    childrenOf(files, folder)
      .map((child) => ({ child, score: scoreOf(child) }))
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score || a.child.localeCompare(b.child));

  // A folder named as the runner-up is shown as the best memory in it.
  const bestIn = (child: string | undefined) => {
    if (!child || !isFolderMemory(child)) return child;
    const inside = child.split("/").slice(0, -1).join("/");
    const top = [...own].filter(([p]) => p === child || p.startsWith(`${inside}/`)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    return top?.[0] ?? child;
  };
  const steps: Step[] = [];
  let folder = "peripheral";
  let runnerUp: string | undefined;
  let first = true;
  for (;;) {
    const options = ranked(folder);
    const top = options[0];
    const ownScore = own.get(folderMemoryOf(folder)) ?? 0;
    const step: Step = {
      folder: `${folder}/`,
      options: options.slice(0, SHOWN).map((o) => ({ path: o.child, folder: isFolderMemory(o.child), score: round(o.score) })),
      own: round(ownScore),
      outcome: "empty",
    };
    steps.push(step);
    if (!top) break; // nothing below matches: the folder's own memory is what matched
    const second = options[1];
    // Below the top, a folder with no clear winner inside is the answer: the topic is the folder.
    const tie = second && top.score < second.score * TIE;
    const broad = second && top.score < second.score * CLEAR_WIN && ownScore >= top.score * CLOSE;
    const itself = ownScore >= top.score * CLEAR_WIN;
    if (!first && (tie || broad || itself)) {
      step.outcome = tie ? "tie" : broad ? "broad" : "itself";
      break;
    }
    first = false;
    step.picked = top.child;
    step.clear = !second || top.score >= second.score * CLEAR_WIN;
    // The closest alternative seen on the way down stays named until a closer turn replaces it.
    if (second && second.score >= top.score * CLOSE) runnerUp = second.child;
    if (!isFolderMemory(top.child)) {
      step.outcome = "landed";
      runnerUp = bestIn(runnerUp);
      return { path: top.child, folder: false, line: lineOf(top.child), ...(runnerUp ? { runnerUp } : {}), ...result, fit: fitOf(top.child), steps, also: alsoFor(best, top.child, runnerUp), near: [] };
    }
    step.outcome = "in";
    folder = folderOf(top.child);
  }
  const landed = folderMemoryOf(folder);
  // A folder found through what is inside it shows the best line from there.
  let line = lineOf(landed);
  // A folder fits as well as the best thing in it.
  const inside = [...own].filter(([p]) => p.startsWith(`${folder}/`)).sort((a, b) => b[1] - a[1])[0];
  if (!line && inside) line = lineOf(inside[0]);
  const fit = fitOf(inside && inside[1] > (own.get(landed) ?? 0) ? inside[0] : landed);
  runnerUp = bestIn(runnerUp);
  return { path: landed, folder: true, line, ...(runnerUp ? { runnerUp } : {}), ...result, fit, steps, also: alsoFor(best, landed, runnerUp), near: [] };
}
