// Search test: how often enlighten lands on the right memory, and forget on the right sentence, and how fast.
// node bench/search-test/run.mjs [--model <name or folder>] [--label <name>]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const S = import.meta.dirname;
const REPO = path.resolve(S, "../..");
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i === -1 ? fallback : process.argv[i + 1]; };
const MODEL = arg("model", "Xenova/all-MiniLM-L6-v2");
const LABEL = arg("label", path.basename(MODEL));
// --scale multiplies every similarity score, to try a model against cut-offs set for another model's scores.
const SCALE = Math.sqrt(Number(arg("scale", "1")));
const search = await import(pathToFileURL(path.join(REPO, "dist/search.js")).href);
const forget = await import(pathToFileURL(path.join(REPO, "dist/forget.js")).href);
const req = createRequire(path.join(REPO, "package.json"));
const tf = await import(pathToFileURL(req.resolve("@huggingface/transformers")).href);

const root = path.join(S, "ff/memory");
const cache = path.join(REPO, "bench/work/search-test");
fs.mkdirSync(cache, { recursive: true });
const local = fs.existsSync(MODEL) && fs.statSync(MODEL).isDirectory();
tf.env.cacheDir = path.join(cache, "models");
if (local) { tf.env.localModelPath = path.dirname(path.resolve(MODEL)); tf.env.allowRemoteModels = false; }
const extract = await tf.pipeline("feature-extraction", local ? path.basename(path.resolve(MODEL)) : MODEL, { dtype: "q8", session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 } });
const embedder = { model: `${LABEL}@q8`, async embed(texts) {
  if (!texts.length) return [];
  const out = await extract(texts, { pooling: "mean", normalize: true });
  const [n, dim] = out.dims;
  return Array.from({ length: n }, (_, i) => out.data.slice(i * dim, (i + 1) * dim).map((x) => x * SCALE));
} };
// --builtin tests the model exactly as firefly loads it.
const BUILTIN = process.argv.includes("--builtin");
const semantic = new search.SemanticIndex(root, path.join(cache, `${BUILTIN ? "builtin" : LABEL.replace(/\W+/g, "_")}.json`), BUILTIN ? () => search.localEmbedder(path.join(cache, "builtin-models")) : async () => embedder);
await semantic.refresh();

const { enlighten, forget: forgets } = JSON.parse(fs.readFileSync(path.join(S, "cases.json"), "utf8"));
const name = (p) => (p ? path.basename(p, ".md") : "(none)");
const REPS = 3;
// The test memory was written as of this day.
const NOW = new Date(2026, 10, 1);
await search.findByLayers(root, "warm up", semantic);

const rows = [];
for (const c of enlighten) {
  const times = []; let f;
  for (let i = 0; i < REPS; i++) { const t = performance.now(); f = await search.findByLayers(root, c.q, semantic, undefined, true, NOW); times.push(performance.now() - t); }
  times.sort((a, b) => a - b);
  const pick = name(f?.path);
  const inFolder = f?.folder && fs.existsSync(path.join(root, path.dirname(f.path), `${c.gold}.md`));
  rows.push({ ...c, pick, folder: !!f?.folder, runnerUp: name(f?.runnerUp), exact: pick === c.gold, nearby: pick === c.gold || (f?.also ?? []).some((p) => name(p) === c.gold) || !!inFolder, weak: f ? search.isWeak(f) : true, ms: times[1] });
}
const frows = [];
for (const c of forgets) {
  const t = performance.now();
  const hit = await forget.findToForget(root, c.say, semantic);
  const ms = performance.now() - t;
  const memory = name(hit?.path);
  const took = hit ? (hit.unsure ? `(unsure) ${hit.unsure.map((u) => u.text).join(" | ")}` : hit.unit ? hit.unit.text : "(whole memory)") : "(nothing)";
  frows.push({ ...c, memory, took, rightMemory: memory === c.gold, right: !!hit?.unit && memory === c.gold && hit.unit.text.includes(c.part), nothing: !hit, unsure: !!hit?.unsure, ms });
}
fs.writeFileSync(path.join(S, `results-${LABEL.replace(/\W+/g, "_")}.json`), JSON.stringify({ model: MODEL, enlighten: rows, forget: frows }, null, 1));

const pct = (list, f) => `${list.filter(f).length}/${list.length}`;
const med = (list) => { const s = list.map((r) => r.ms).sort((a, b) => a - b); return s[Math.floor(s.length / 2)].toFixed(1); };
console.log(`model: ${MODEL}`);
for (const split of ["all", "tune", "held"]) {
  const e = rows.filter((r) => split === "all" || r.split === split);
  const f = frows.filter((r) => split === "all" || r.split === split);
  console.log(`${split.padEnd(5)} enlighten right ${pct(e, (r) => r.exact)} | thing ${pct(e.filter((r) => r.style === "thing"), (r) => r.exact)} paraphrase ${pct(e.filter((r) => r.style === "paraphrase"), (r) => r.exact)} question ${pct(e.filter((r) => r.style === "question"), (r) => r.exact)} | right or named as close ${pct(e, (r) => r.nearby)} | median ms ${med(e)}`);
  console.log(`${"".padEnd(5)} forget right sentence ${pct(f, (r) => r.right)} | right memory ${pct(f, (r) => r.rightMemory)} | wrong removal ${pct(f, (r) => !r.right && !r.nothing && !r.unsure)} | not sure ${pct(f, (r) => r.unsure)} | nothing found ${pct(f, (r) => r.nothing)} | median ms ${med(f)}`);
}
if (process.argv.includes("--misses")) {
  for (const r of rows.filter((r) => !r.exact)) console.log(`  E ${r.style} "${r.q}" want ${r.gold} got ${r.pick}${r.folder ? " (folder)" : ""} also ${r.runnerUp}`);
  for (const r of frows.filter((r) => !r.right)) console.log(`  F "${r.say}" want ${r.gold} "${r.part}" got ${r.memory}: ${r.took}`);
}
