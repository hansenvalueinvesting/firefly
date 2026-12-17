// How often the model alone ranks the right memory first, with no word search and no folder walk.
// node bench/search-test/meaning-only.mjs --model <name or folder> [--label x]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const S = import.meta.dirname, REPO = path.resolve(S, "../..");
const arg = (n, f) => { const i = process.argv.indexOf(`--${n}`); return i === -1 ? f : process.argv[i + 1]; };
const MODEL = arg("model", "Xenova/all-MiniLM-L6-v2"), LABEL = arg("label", path.basename(MODEL));
const search = await import(pathToFileURL(path.join(REPO, "dist/search.js")).href);
const tf = await import(pathToFileURL(createRequire(path.join(REPO, "package.json")).resolve("@huggingface/transformers")).href);
const root = path.join(S, "ff/memory"), cache = path.join(REPO, "bench/work/search-test");
const local = fs.existsSync(MODEL) && fs.statSync(MODEL).isDirectory();
tf.env.cacheDir = path.join(cache, "models");
if (local) { tf.env.localModelPath = path.dirname(path.resolve(MODEL)); tf.env.allowRemoteModels = false; }
const extract = await tf.pipeline("feature-extraction", local ? path.basename(path.resolve(MODEL)) : MODEL, { dtype: "q8" });
const embed = async (texts) => { const out = [];
  for (let i = 0; i < texts.length; i += 16) { const o = await extract(texts.slice(i, i + 16), { pooling: "mean", normalize: true }); const [n, d] = o.dims; for (let j = 0; j < n; j++) out.push(o.data.slice(j * d, (j + 1) * d)); }
  return out; };
const files = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith(".md")) files.push(path.relative(root, p)); } }; walk(root);
const isIndex = (r) => { const p = r.split("/"); return p.length > 1 && p.at(-1) === `${p.at(-2)}.md`; };
const pieces = [];
for (const rel of files.filter((r) => !isIndex(r) && r !== "CORE.md")) for (const t of search.chunksOf(rel, fs.readFileSync(path.join(root, rel), "utf8"))) pieces.push({ name: path.basename(rel, ".md"), t });
const vecs = await embed(pieces.map((p) => p.t));
const { enlighten } = JSON.parse(fs.readFileSync(path.join(S, "cases.json"), "utf8"));
const qv = await embed(enlighten.map((c) => c.q));
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const rows = enlighten.map((c, i) => {
  const best = new Map();
  pieces.forEach((p, j) => { const s = dot(qv[i], vecs[j]); if (s > (best.get(p.name) ?? -1)) best.set(p.name, s); });
  const ranked = [...best].sort((a, b) => b[1] - a[1]);
  const at = ranked.findIndex(([n]) => n === c.gold);
  return { ...c, at, gold: best.get(c.gold), top: ranked[0][1], second: ranked[1][1] };
});
const pct = (l, f) => `${l.filter(f).length}/${l.length}`;
const mean = (l, k) => (l.reduce((s, r) => s + (r[k] ?? 0), 0) / l.length).toFixed(2);
console.log(`${LABEL}: ${pieces.length} pieces`);
for (const split of ["all", "tune", "held"]) { const e = rows.filter((r) => split === "all" || r.split === split);
  console.log(`${split.padEnd(5)} first ${pct(e, (r) => r.at === 0)} | top 3 ${pct(e, (r) => r.at >= 0 && r.at < 3)} | thing ${pct(e.filter((r) => r.style === "thing"), (r) => r.at === 0)} paraphrase ${pct(e.filter((r) => r.style === "paraphrase"), (r) => r.at === 0)} question ${pct(e.filter((r) => r.style === "question"), (r) => r.at === 0)} | mean score of right memory ${mean(e, "gold")}, of the top ${mean(e, "top")}`); }
