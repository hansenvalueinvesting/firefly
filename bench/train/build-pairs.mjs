// Turns the made-up worlds into fireflies, and into training pairs: what an agent types, and the text firefly
// compares it with. The text is cut exactly as firefly cuts a memory for search, so training matches use.
// node bench/train/build-pairs.mjs
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const S = import.meta.dirname;
const REPO = path.resolve(S, "../..");
const WORK = path.join(REPO, "bench/work/train");
const { chunksOf } = await import(pathToFileURL(path.join(REPO, "dist/search.js")).href);
const { initMemory, memoryRoot, writeMemory } = await import(pathToFileURL(path.join(REPO, "dist/memory.js")).href);

// The same opening words firefly drops from what is said to forget.
const LEAD = /^(please\s+)?(forget|remove|delete|drop|erase)\s+(everything\s+|all\s+|anything\s+)?(about\s+|that\s+|the fact that\s+|what\s+you\s+know\s+about\s+)?/i;
const kebab = (s) => (String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join("-").slice(0, 60) || "memory";
const wordsOf = (s) => new Set(String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

fs.rmSync(path.join(WORK, "fireflies"), { recursive: true, force: true });
const files = fs.readdirSync(path.join(WORK, "worlds")).filter((f) => f.endsWith(".json")).sort();
// The last three worlds, by name, are never trained on: they check the training as it goes.
const held = new Set(files.slice(-3).map((f) => f.replace(/\.json$/, "")));
const pairs = [];
const corpus = [];
let memories = 0;
for (const file of files) {
  const world = JSON.parse(fs.readFileSync(path.join(WORK, "worlds", file), "utf8"));
  const home = path.join(WORK, "fireflies", world.key);
  initMemory(home);
  const root = memoryRoot(home);
  const seen = new Set();
  for (const m of world.batches.flat()) {
    const rel = `peripheral/${kebab(m.folder || "notes")}/${kebab(m.name)}.md`;
    if (seen.has(rel)) continue;
    seen.add(rel);
    const content = `# ${String(m.title).trim()}\n\n${String(m.body).trim()}\n`;
    writeMemory(root, rel, content);
    memories++;
    const chunks = chunksOf(rel, content);
    chunks.forEach((text, i) => corpus.push({ world: world.key, id: `${world.key}:${rel}#${i}`, memory: rel, text }));
    const bestChunk = (query) => {
      if (chunks.length === 1) return 0;
      const q = wordsOf(query);
      let best = 0, top = -1;
      chunks.forEach((c, i) => { const w = wordsOf(c); let n = 0; for (const x of q) if (w.has(x)) n++; if (n > top) { top = n; best = i; } });
      return best;
    };
    const add = (kind, anchor) => {
      const text = String(anchor ?? "").trim();
      if (!text) return;
      const i = bestChunk(text);
      pairs.push({ world: world.key, split: held.has(world.key) ? "val" : "train", kind, anchor: text, positive: chunks[i], id: `${world.key}:${rel}#${i}` });
    };
    for (const t of m.things ?? []) add("thing", t);
    for (const q of m.questions ?? []) add("question", q);
    add("paraphrase", m.paraphrase);
    // Forget compares what was said with one sentence, under the memory's title.
    const say = String(m.forget?.say ?? "").trim();
    const sentence = String(m.forget?.sentence ?? "").trim();
    if (say && sentence && String(m.body).includes(sentence)) {
      const what = say.replace(LEAD, "").trim() || say;
      pairs.push({ world: world.key, split: held.has(world.key) ? "val" : "train", kind: "forget", anchor: what, positive: `${String(m.title).trim()}: ${sentence}`, id: `${world.key}:${rel}#forget` });
      add("forget-memory", what);
    }
  }
}
fs.writeFileSync(path.join(WORK, "pairs.jsonl"), pairs.map((p) => JSON.stringify(p)).join("\n") + "\n");
fs.writeFileSync(path.join(WORK, "corpus.jsonl"), corpus.map((c) => JSON.stringify(c)).join("\n") + "\n");
const count = (f) => pairs.filter(f).length;
console.log(`${files.length} worlds (${[...held].join(", ")} held back), ${memories} memories, ${corpus.length} pieces`);
console.log(`pairs: ${count((p) => p.split === "train")} train, ${count((p) => p.split === "val")} held back`);
for (const kind of ["thing", "question", "paraphrase", "forget", "forget-memory"]) console.log(`  ${kind}: ${count((p) => p.kind === kind)}`);
