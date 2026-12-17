// Minimal Decima-small (int8 ONNX) runner for Node, using firefly's own onnxruntime and tokenizer library.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const D = path.dirname(new URL(import.meta.url).pathname);
const req = createRequire("/Users/hansenjinx/Claude Code/firefly-dev/package.json");
const ort = req("onnxruntime-node");
const tf = await import(pathToFileURL(req.resolve("@huggingface/transformers")).href);
const cfg = JSON.parse(fs.readFileSync(path.join(D, "decima.json"), "utf8"));
const so = { intraOpNumThreads: 2, interOpNumThreads: 1 };
const enc = await ort.InferenceSession.create(path.join(D, "encoder.onnx"), so);
const scorer = await ort.InferenceSession.create(path.join(D, "scorer.onnx"), so);
const tokJson = JSON.parse(fs.readFileSync(path.join(D, "tokenizer/tokenizer.json"), "utf8"));
const tokCfg = JSON.parse(fs.readFileSync(path.join(D, "tokenizer/tokenizer_config.json"), "utf8"));
const tok = new tf.PreTrainedTokenizer(tokJson, tokCfg);

const FORMATS = {
  a: (q, s) => [`${cfg.state_prefix}${q}\n${s}`, (o) => `${cfg.choice_prefix}${q}\n${o}`],
  b: (q, s) => [`${cfg.state_prefix}${s}\n${q}`, (o) => `${cfg.choice_prefix}${q} ${o}`],
  c: (q, s) => [`${cfg.state_prefix}${q} ${s}`, (o) => `${cfg.choice_prefix}${q} ${o}`],
  d: (q, s) => [`${cfg.state_prefix}${s}`, (o) => `${cfg.choice_prefix}${o}`],
};

async function encode(texts, max) {
  const t = tok(texts, { padding: true, truncation: true, max_length: max });
  const ids = new ort.Tensor("int64", BigInt64Array.from(t.input_ids.data), t.input_ids.dims);
  const mask = new ort.Tensor("int64", BigInt64Array.from(t.attention_mask.data), t.attention_mask.dims);
  const out = await enc.run({ input_ids: ids, attention_mask: mask });
  return { h: out.token_states, mask };
}

const cache = new Map();
/** Probabilities over options for one state and question. */
export async function decide(state, question, options, format = "a") {
  const [stateText, choice] = FORMATS[format](question, state);
  const s = await encode([stateText], cfg.max_state_tokens);
  const key = `${format}|${question}|${options.join("\u0000")}`;
  let c = cache.get(key);
  if (!c) cache.set(key, (c = await encode(options.map(choice), cfg.max_choice_tokens)));
  const out = await scorer.run({ state_h: s.h, state_mask: s.mask, choice_h: c.h, choice_mask: c.mask });
  const scores = Array.from(out.scores.data).map((x) => x / cfg.temperature);
  const m = Math.max(...scores);
  const e = scores.map((x) => Math.exp(x - m));
  const z = e.reduce((a, b) => a + b, 0);
  return options.map((o, i) => ({ o, p: e[i] / z }));
}

if (process.argv[2] === "check") {
  const opts = ["billing", "technical support", "sales", "account security"];
  for (const f of Object.keys(FORMATS)) {
    const r = await decide("Someone logged into my account from another country.", "Which team should handle this request?", opts, f);
    console.log(f, r.map((x) => `${x.o}=${x.p.toFixed(3)}`).join(" "));
  }
}
