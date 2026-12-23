// Search-only benchmark: how often firefly's enlighten lands on the right memory, and how fast.
// Variants: words only, current (words + meaning), and current + a cross-encoder reranker.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const S = path.dirname(new URL(import.meta.url).pathname);
const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/, "").replaceAll("%20", " ");
const search = await import(pathToFileURL(path.join(REPO, "dist/search.js")).href);
const req = createRequire(path.join(REPO, "package.json"));
const tf = await import(pathToFileURL(req.resolve("@huggingface/transformers")).href);

const root = path.join(S, "ff/memory");
const { decide } = await import(pathToFileURL(path.join(S, "decima/decima.mjs")).href);
const queries = JSON.parse(fs.readFileSync(path.join(S, "queries.json"), "utf8"));
const RERANKER = process.env.RERANKER ?? "Xenova/ms-marco-MiniLM-L-6-v2";
const REPS = 5;

const semantic = new search.SemanticIndex(root, path.join(S, "ff/search.json"), () => search.localEmbedder(path.join(S, "models")));
await semantic.refresh();

tf.env.cacheDir = path.join(S, "models");
const opts = { dtype: "q8", session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 } };
const tok = await tf.AutoTokenizer.from_pretrained(RERANKER);
const model = await tf.AutoModelForSequenceClassification.from_pretrained(RERANKER, opts);

const textOf = new Map();
const docText = (p) => {
  if (!textOf.has(p)) {
    const body = fs.readFileSync(path.join(root, p), "utf8");
    textOf.set(p, `${path.basename(p, ".md")}\n${body}`.slice(0, 1200));
  }
  return textOf.get(p);
};
async function rerank(q, cands) {
  const inputs = tok(cands.map(() => q), { text_pair: cands.map(docText), padding: true, truncation: true, max_length: 256 });
  const { logits } = await model(inputs);
  const scores = Array.from(logits.data);
  return cands.map((p, i) => ({ p, s: scores[i] })).sort((a, b) => b.s - a.s);
}

const optText = (p) => { const lines = fs.readFileSync(path.join(root, p), "utf8").split("\n").filter((l) => l.trim()); return `${lines[0].replace(/^#\s*/, "")}: ${lines.slice(1).join(" ")}`; };
async function decima(q, cands) {
  const r = await decide(q, "Which saved memory is this search looking for?", cands.map(optText));
  return cands.map((p, i) => ({ p, s: r[i].p })).sort((a, b) => b.s - a.s);
}
const isMem = (p) => p.startsWith("peripheral/") && p.endsWith(".md");
const isFolderMem = (p) => { const parts = p.split("/"); return parts.length > 2 && parts.at(-1) === `${parts.at(-2)}.md`; };
async function candidates(q, found) {
  const words = search.keywordSearch(root, q).hits.map((h) => h.path).filter((p) => isMem(p) && !isFolderMem(p)).slice(0, 3);
  const meaning = (await semantic.query(q)).map((h) => h.path).filter((p) => isMem(p) && !isFolderMem(p)).slice(0, 3);
  const list = [];
  if (found && !found.folder) list.push(found.path);
  if (found?.runnerUp) list.push(found.runnerUp);
  list.push(...meaning, ...words);
  return [...new Set(list)].slice(0, 6);
}

const name = (p) => (p ? path.basename(p, ".md") : "(none)");
const variants = {
  words: async (q) => { const f = await search.findByLayers(root, q); return { pick: f?.path, f }; },
  current: async (q) => { const f = await search.findByLayers(root, q, semantic); return { pick: f?.path, f }; },
  "rerank-close": async (q) => {
    const f = await search.findByLayers(root, q, semantic);
    if (f && !f.runnerUp && !f.folder) return { pick: f.path, f, reranked: false };
    const c = await candidates(q, f);
    if (c.length === 0) return { pick: f?.path, f, reranked: false };
    return { pick: (await rerank(q, c))[0].p, f, reranked: true };
  },
  "rerank-always": async (q) => {
    const f = await search.findByLayers(root, q, semantic);
    const c = await candidates(q, f);
    if (c.length === 0) return { pick: f?.path, f, reranked: false };
    return { pick: (await rerank(q, c))[0].p, f, reranked: true };
  },
  "decima-close": async (q) => {
    const f = await search.findByLayers(root, q, semantic);
    if (f && !f.runnerUp && !f.folder) return { pick: f.path, f, reranked: false };
    const c = await candidates(q, f);
    if (c.length === 0) return { pick: f?.path, f, reranked: false };
    return { pick: (await decima(q, c))[0].p, f, reranked: true };
  },
  "decima-always": async (q) => {
    const f = await search.findByLayers(root, q, semantic);
    const c = await candidates(q, f);
    if (c.length === 0) return { pick: f?.path, f, reranked: false };
    return { pick: (await decima(q, c))[0].p, f, reranked: true };
  },
};

// warm up every model
for (const v of Object.values(variants)) await v("warm up query");

const out = { reranker: RERANKER, results: {} };
const cands = [];
for (const [vn, fn] of Object.entries(variants)) {
  const rows = [];
  for (const item of queries) {
    const times = [];
    let r;
    for (let i = 0; i < REPS; i++) {
      const t = performance.now();
      r = await fn(item.q);
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    const pick = name(r.pick);
    const inFolder = r.f?.folder && fs.existsSync(path.join(root, path.dirname(r.f.path), `${item.gold}.md`));
    rows.push({ q: item.q, style: item.style, gold: item.gold, pick, folder: !!r.f?.folder, runnerUp: name(r.f?.runnerUp),
      exact: pick === item.gold, nearby: pick === item.gold || name(r.f?.runnerUp) === item.gold || !!(inFolder && !r.reranked),
      reranked: r.reranked ?? false, ms: times[Math.floor(REPS / 2)] });
    if (vn === "current") cands.push({ q: item.q, gold: item.gold, found: r.f?.path, folder: !!r.f?.folder, runnerUp: r.f?.runnerUp ?? null,
      candidates: (await candidates(item.q, r.f)).map((p) => ({ path: p, text: docText(p) })) });
  }
  out.results[vn] = rows;
}
fs.writeFileSync(path.join(S, `results-${RERANKER.replace(/\W+/g, "_")}.json`), JSON.stringify(out, null, 1));
fs.writeFileSync(path.join(S, "candidates.json"), JSON.stringify(cands, null, 1));
for (const [vn, rows] of Object.entries(out.results)) {
  const ms = rows.map((r) => r.ms).sort((a, b) => a - b);
  const pct = (f) => `${rows.filter(f).length}/${rows.length}`;
  console.log(vn.padEnd(14), "exact", pct((r) => r.exact), "thing", pct((r) => r.exact && r.style === "thing"), "para", pct((r) => r.exact && r.style === "paraphrase"),
    "nearby", pct((r) => r.nearby), "reranked", pct((r) => r.reranked),
    "median ms", ms[Math.floor(ms.length / 2)].toFixed(1), "p90", ms[Math.floor(ms.length * 0.9)].toFixed(1), "max", ms.at(-1).toFixed(1));
}
