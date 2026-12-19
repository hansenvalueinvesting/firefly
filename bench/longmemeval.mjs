#!/usr/bin/env node
// firefly on LongMemEval: saving and recall.
//
// For each question, an agent first reads that question's chat history (about 50
// dated sessions, oldest first, about 10 at a time) and saves what it should
// remember to a fresh firefly. Later, a fresh agent answers the question from that
// firefly alone. A judge marks the answer with LongMemEval's own marking prompts,
// and separately checks whether what was saved holds the answer at all, so a miss
// shows whether saving or recall failed.
//
// What was saved is kept (bench/work/lme-<save label>/), so recall can be run again
// on a new version without saving again. Every step resumes where it stopped.
//
//   node bench/longmemeval.mjs [--save-label s1] [--label r1] [--per-type 10]
//                              [--concurrency 4] [--model claude-opus-5-5]
//                              [--judge claude-sonnet-5-5] [--steps save,recall,grade]
//                              [--questions id1,id2] [--system firefly|claude]
//
// --system claude runs the same test on Claude Code's built-in memory: a memory
// folder with a MEMORY.md index, written and read with Claude Code's file tools.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.dirname(here);
const { values: opt } = parseArgs({
  options: {
    "save-label": { type: "string", default: "s1" },
    label: { type: "string" },
    "per-type": { type: "string", default: "10" },
    concurrency: { type: "string", default: "4" },
    model: { type: "string", default: "claude-opus-5-5" },
    judge: { type: "string", default: "claude-sonnet-5-5" },
    steps: { type: "string", default: "save,recall,grade" },
    questions: { type: "string" },
    port: { type: "string", default: "7179" },
    "batch-chars": { type: "string", default: "100000" },
    "batch-sessions": { type: "string", default: "10" },
    system: { type: "string", default: "firefly" },
  },
});
const steps = opt.steps.split(",");
const port = Number(opt.port);
const version = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8")).version;
const system = opt.system;
if (!["firefly", "claude"].includes(system)) throw new Error("--system is firefly or claude");
const label = `${opt.label ?? `${version}-${opt["save-label"]}`}${system === "claude" ? "-claude" : ""}`;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ------------------------------------------------------------------ the questions
// A fixed subset: the same questions every run, so versions compare fairly.
const subsetFile = path.join(here, "longmemeval", "subset.json");
const dataFile = path.join(here, "data", "longmemeval_s_cleaned.json");
if (!fs.existsSync(subsetFile)) {
  const all = JSON.parse(fs.readFileSync(dataFile, "utf8"));
  const perType = Number(opt["per-type"]);
  // A small seeded shuffle, so the pick does not depend on the file's order.
  let seed = 20261210;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const shuffled = all.map((q) => [rand(), q]).sort((a, b) => a[0] - b[0]).map(([, q]) => q);
  const ids = [];
  const types = [...new Set(all.map((q) => q.question_type))].sort();
  for (const type of types) {
    const ofType = shuffled.filter((q) => q.question_type === type);
    const abs = ofType.filter((q) => q.question_id.endsWith("_abs"));
    const plain = ofType.filter((q) => !q.question_id.endsWith("_abs"));
    // About one in ten LongMemEval questions cannot be answered; keep that share.
    const nAbs = abs.length ? Math.max(1, Math.round((perType * abs.length) / ofType.length)) : 0;
    ids.push(...abs.slice(0, nAbs).map((q) => q.question_id), ...plain.slice(0, perType - nAbs).map((q) => q.question_id));
  }
  fs.mkdirSync(path.dirname(subsetFile), { recursive: true });
  fs.writeFileSync(subsetFile, JSON.stringify(ids, null, 1) + "\n");
  log(`picked ${ids.length} questions into ${path.relative(repo, subsetFile)}`);
}
let ids = JSON.parse(fs.readFileSync(subsetFile, "utf8"));
// --questions names the questions to run, from the subset or from the rest of the 500.
if (opt.questions) ids = opt.questions.split(",");
const wanted = new Set(ids);
const questions = JSON.parse(fs.readFileSync(dataFile, "utf8")).filter((q) => wanted.has(q.question_id));
questions.sort((a, b) => ids.indexOf(a.question_id) - ids.indexOf(b.question_id));
const isAbs = (q) => q.question_id.endsWith("_abs");
const fireflyOf = (q) => `q-${q.question_id.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`.slice(0, 32);

// ------------------------------------------------------------------ work area
const saveDir = path.join(here, "work", `lme-${opt["save-label"]}${system === "claude" ? "-claude" : ""}`);
const claudeMemory = (q) => path.join(saveDir, "memory", q.question_id);
const home = path.join(saveDir, "home");
fs.mkdirSync(home, { recursive: true });
// If the search model is already on this computer (FIREFLY_MODELS names its folder),
// use it, so nothing is downloaded.
const models = path.join(home, "models");
const haveModels = [process.env.FIREFLY_MODELS].find((p) => p && fs.existsSync(p));
if (!fs.existsSync(models) && haveModels) fs.symlinkSync(haveModels, models);
const stateFile = (q) => path.join(saveDir, "state", `${q.question_id}.json`);
const readState = (q) => (fs.existsSync(stateFile(q)) ? JSON.parse(fs.readFileSync(stateFile(q), "utf8")) : { batches: [] });
const writeState = (q, s) => {
  fs.mkdirSync(path.dirname(stateFile(q)), { recursive: true });
  fs.writeFileSync(stateFile(q), JSON.stringify(s, null, 1));
};
const resultsDir = path.join(here, "results");
fs.mkdirSync(resultsDir, { recursive: true });
const resultFile = path.join(resultsDir, `lme-${label}.json`);
const results = fs.existsSync(resultFile)
  ? JSON.parse(fs.readFileSync(resultFile, "utf8"))
  : { label, system, save_label: opt["save-label"], firefly_version: version, model: opt.model, judge: opt.judge, started: new Date().toISOString(), answers: {} };
const saveResults = () => fs.writeFileSync(resultFile, JSON.stringify(results, null, 1));

// ------------------------------------------------------------------ firefly
// Started in code, not with the CLI, so the benchmark adds nothing to firefly's global count.
let server;
async function startFirefly() {
  const { startServer } = await import(path.join(repo, "dist", "server.js"));
  server = await startServer({ home, port, stats: { enabled: false }, semantic: true });
  const r = await fetch(`http://localhost:${port}/api/fireflies`);
  return new Set(((await r.json()).fireflies ?? []).map((f) => f.name ?? f));
}
async function ensureFirefly(name, existing) {
  if (existing.has(name)) return;
  const r = await fetch(`http://localhost:${port}/api/fireflies`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!r.ok && !/exists/i.test(await r.text())) throw new Error(`could not add firefly ${name}`);
  existing.add(name);
}
const mcpFor = (name) => JSON.stringify({ mcpServers: { firefly: { type: "http", url: `http://localhost:${port}/mcp/${name}` } } });
const ALL_TOOLS = ["enlighten", "remember", "forget", "dream"].map((t) => `mcp__firefly__${t}`);

// ------------------------------------------------------------------ one Claude Code run
// Thrown when the account's usage limit is reached: the run stops, and nothing is
// recorded, so the step resumes cleanly once the limit resets.
class LimitError extends Error {}

function claude({ prompt, model, mcp, tools = [], memoryDir, timeoutMs = 20 * 60_000 }) {
  const cwd = path.join(saveDir, "cwd");
  fs.mkdirSync(cwd, { recursive: true });
  const args = ["-p", "--model", model, "--output-format", "json", "--no-session-persistence",
    "--setting-sources", "project", "--strict-mcp-config", "--disable-slash-commands", "--tools", ""];
  if (mcp) args.push("--mcp-config", mcp, "--allowedTools", tools.join(","));
  const env = { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
  if (memoryDir) {
    // Claude Code's own memory: its usual memory instructions, MEMORY.md loaded at
    // the start, and only file tools, used on the memory folder.
    args.splice(args.indexOf("--tools"), 2);
    args.push("--tools", tools.join(","), "--allowedTools", tools.join(","), "--permission-mode", "acceptEdits",
      "--add-dir", memoryDir, "--settings", JSON.stringify({ autoMemoryEnabled: true, autoMemoryDirectory: memoryDir }));
    delete env.CLAUDE_CODE_DISABLE_AUTO_MEMORY;
  }
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const child = spawn("claude", args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.stdin.end(prompt);
    child.on("close", () => {
      clearTimeout(timer);
      const ms = Date.now() - started;
      try {
        const j = JSON.parse(out);
        const u = j.usage ?? {};
        // Out of usage: claude -p still exits cleanly, with the limit notice as its result.
        if (/hit your .*limit/i.test(String(j.result ?? ""))) throw new LimitError(String(j.result));
        resolve({
          text: String(j.result ?? "").trim(),
          error: j.is_error ? j.subtype || "error" : undefined,
          tokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0),
          cost_usd: j.total_cost_usd ?? 0,
          turns: j.num_turns,
          ms,
        });
      } catch (e) {
        if (e instanceof LimitError) return reject(e);
        resolve({ text: "", error: `no result: ${(err || out).slice(0, 300)}`, tokens: 0, cost_usd: 0, ms });
      }
    });
  });
}

async function pool(items, n, fn) {
  let i = 0, done = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
      done++;
      log(`  ${done}/${items.length}`);
    }
  }));
}

// ------------------------------------------------------------------ saving
const dateKey = (d) => `${d.slice(0, 10)} ${d.slice(-5)}`;
function batchesOf(q) {
  const sessions = q.haystack_sessions.map((turns, i) => ({ date: q.haystack_dates[i], turns }));
  sessions.sort((a, b) => dateKey(a.date).localeCompare(dateKey(b.date)));
  const text = (s) => `=== Conversation on ${s.date} ===\n` +
    s.turns.map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content}`).join("\n\n");
  const batches = [];
  let cur = [], chars = 0;
  for (const s of sessions) {
    const t = text(s);
    if (cur.length && (cur.length >= Number(opt["batch-sessions"]) || chars + t.length > Number(opt["batch-chars"]))) {
      batches.push(cur);
      cur = [], chars = 0;
    }
    cur.push({ date: s.date, text: t });
    chars += t.length;
  }
  if (cur.length) batches.push(cur);
  return batches;
}
const SAVE_PROMPT = (batch) =>
  `Below are conversations you had with the user, oldest first. The last one was on ${batch.at(-1).date}.\n\n` +
  `Save to your memory what you should remember from them, following your memory's rules. ` +
  `When you are done, reply with one short line.\n\n` +
  batch.map((s) => s.text).join("\n\n");

async function saveOne(q, existing) {
  const name = fireflyOf(q);
  if (system === "firefly") await ensureFirefly(name, existing);
  else fs.mkdirSync(claudeMemory(q), { recursive: true });
  const memoryOpts = system === "firefly"
    ? { mcp: mcpFor(name), tools: ALL_TOOLS }
    : { memoryDir: claudeMemory(q), tools: ["Read", "Write", "Edit", "Glob", "Grep"] };
  const state = readState(q);
  const batches = batchesOf(q);
  // Batches that failed are run again: they are always the last ones saved.
  const failed = state.batches.findIndex((b) => b.error);
  if (failed >= 0) state.batches.length = failed;
  for (let b = state.batches.length; b < batches.length; b++) {
    const r = await claude({ prompt: SAVE_PROMPT(batches[b]), model: opt.model, ...memoryOpts });
    state.batches.push({ sessions: batches[b].length, tokens: r.tokens, cost_usd: r.cost_usd, turns: r.turns, ms: r.ms, error: r.error, reply: r.text.slice(0, 300) });
    writeState(q, state);
    if (r.error) log(`  save ${q.question_id} batch ${b + 1}: ${r.error}`);
  }
  state.done = !state.batches.some((b) => b.error);
  writeState(q, state);
}

// ------------------------------------------------------------------ recall
const RECALL_PROMPT = (q) => `Today is ${q.question_date}. ${q.question}\n\nAnswer from your memory, briefly.`;
async function recallOne(q) {
  if (results.answers[q.question_id]?.answer !== undefined && !results.answers[q.question_id].error) return;
  const memoryOpts = system === "firefly"
    ? { mcp: mcpFor(fireflyOf(q)), tools: ["mcp__firefly__enlighten"] }
    : { memoryDir: claudeMemory(q), tools: ["Read", "Glob", "Grep"] };
  const r = await claude({ prompt: RECALL_PROMPT(q), model: opt.model, ...memoryOpts, timeoutMs: 5 * 60_000 });
  results.answers[q.question_id] = { type: q.question_type, abs: isAbs(q), answer: r.text, error: r.error, tokens: r.tokens, cost_usd: r.cost_usd, turns: r.turns, ms: r.ms };
  saveResults();
}

// ------------------------------------------------------------------ marking
// LongMemEval's own marking prompts (src/evaluation/evaluate_qa.py), unchanged.
function markPrompt(q, response) {
  const type = q.question_type;
  if (isAbs(q))
    return `I will give you an unanswerable question, an explanation, and a response from a model. Please answer yes if the model correctly identifies the question as unanswerable. The model could say that the information is incomplete, or some other information is given but the asked information is not.\n\nQuestion: ${q.question}\n\nExplanation: ${q.answer}\n\nModel Response: ${response}\n\nDoes the model correctly identify the question as unanswerable? Answer yes or no only.`;
  if (type === "single-session-preference")
    return `I will give you a question, a rubric for desired personalized response, and a response from a model. Please answer yes if the response satisfies the desired response. Otherwise, answer no. The model does not need to reflect all the points in the rubric. The response is correct as long as it recalls and utilizes the user's personal information correctly.\n\nQuestion: ${q.question}\n\nRubric: ${q.answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
  if (type === "knowledge-update")
    return `I will give you a question, a correct answer, and a response from a model. Please answer yes if the response contains the correct answer. Otherwise, answer no. If the response contains some previous information along with an updated answer, the response should be considered as correct as long as the updated answer is the required answer.\n\nQuestion: ${q.question}\n\nCorrect Answer: ${q.answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
  const base = `I will give you a question, a correct answer, and a response from a model. Please answer yes if the response contains the correct answer. Otherwise, answer no. If the response is equivalent to the correct answer or contains all the intermediate steps to get the correct answer, you should also answer yes. If the response only contains a subset of the information required by the answer, answer no.`;
  const temporal = ` In addition, do not penalize off-by-one errors for the number of days. If the question asks for the number of days/weeks/months, etc., and the model makes off-by-one errors (e.g., predicting 19 days when the answer is 18), the model's response is still correct.`;
  return `${base}${type === "temporal-reasoning" ? temporal : ""} \n\nQuestion: ${q.question}\n\nCorrect Answer: ${q.answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
}

// Did saving keep what the answer needs? Asked of everything in the firefly.
function memoryText(q) {
  const root = system === "firefly" ? path.join(home, "fireflies", fireflyOf(q), "memory") : claudeMemory(q);
  const parts = [];
  (function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".md")) parts.push(`--- ${path.relative(root, p)} ---\n${fs.readFileSync(p, "utf8").trim()}`);
    }
  })(root);
  return parts.join("\n\n");
}
const SAVED_PROMPT = (q, memory) =>
  `Below is everything an assistant saved in its memory about past conversations with a user, then a question and its correct answer` +
  `${q.question_type === "single-session-preference" ? " (a rubric for a personalized response)" : ""}.\n\n` +
  `Does the memory hold the information needed to reach the correct answer (possibly by combining several memories or working from their dates)? Answer yes or no only.\n\n` +
  `<memory>\n${memory}\n</memory>\n\nQuestion (asked on ${q.question_date}): ${q.question}\n\nCorrect answer: ${q.answer}`;

const yes = (text) => /^\W*yes/i.test(text);
async function gradeOne(q) {
  const a = results.answers[q.question_id];
  if (!a) return;
  if (a.correct === undefined) {
    const r = await claude({ prompt: markPrompt(q, a.answer || "(no answer)"), model: opt.judge, timeoutMs: 3 * 60_000 });
    if (!r.error) a.correct = yes(r.text);
    a.judge_reply = r.text.slice(0, 40);
  }
  // Whether it was saved belongs to the save, not the run: kept with the save, asked once.
  const state = readState(q);
  if (!isAbs(q) && state.saved === undefined) {
    const memory = memoryText(q);
    state.memory_words = memory.split(/\s+/).length;
    const r = await claude({ prompt: SAVED_PROMPT(q, memory), model: opt.judge, timeoutMs: 5 * 60_000 });
    if (!r.error) state.saved = yes(r.text);
    writeState(q, state);
  }
  a.saved = isAbs(q) ? null : state.saved;
  saveResults();
}

// ------------------------------------------------------------------ report
function report() {
  const rows = [];
  const pct = (xs) => (xs.length ? `${Math.round((1000 * xs.filter(Boolean).length) / xs.length) / 10}%` : "–");
  const qs = questions.filter((q) => results.answers[q.question_id]?.correct !== undefined);
  const groups = [...new Set(qs.map((q) => q.question_type))].sort().map((t) => [t, qs.filter((q) => q.question_type === t)]);
  groups.push(["**All**", qs]);
  for (const [name, list] of groups) {
    const ans = list.map((q) => results.answers[q.question_id]);
    const answerable = ans.filter((a) => !a.abs);
    const savedOnes = answerable.filter((a) => a.saved);
    rows.push(`| ${name} | ${list.length} | ${pct(ans.map((a) => a.correct))} | ${pct(answerable.map((a) => a.saved))} | ${pct(savedOnes.map((a) => a.correct))} |`);
  }
  const states = questions.map(readState);
  const saveTokens = states.reduce((s, st) => s + st.batches.reduce((x, b) => x + b.tokens, 0), 0);
  const saveCost = states.reduce((s, st) => s + st.batches.reduce((x, b) => x + (b.cost_usd ?? 0), 0), 0);
  const saveMs = states.reduce((s, st) => s + st.batches.reduce((x, b) => x + b.ms, 0), 0);
  const ans = qs.map((q) => results.answers[q.question_id]);
  const recallTokens = ans.reduce((s, a) => s + a.tokens, 0);
  const recallCost = ans.reduce((s, a) => s + (a.cost_usd ?? 0), 0);
  const words = states.filter((s) => s.memory_words).map((s) => s.memory_words);
  const md = [
    results.system === "claude" ? "# LongMemEval: Claude Code's built-in memory" : `# LongMemEval: firefly ${results.firefly_version}`,
    "",
    `${qs.length} questions from LongMemEval-S (${path.relative(repo, subsetFile)}). Saving and answering: ${results.model}. Marking: ${results.judge} with LongMemEval's marking prompts. Save ${results.save_label}, run ${results.label}, ${results.started.slice(0, 10)}.`,
    "",
    "| Question type | Questions | Accuracy | Saved | Recalled when saved |",
    "|---|---|---|---|---|",
    ...rows,
    "",
    "- **Accuracy:** answers marked right (for questions that cannot be answered: the agent said so).",
    "- **Saved:** the memory holds what the answer needs, judged from everything saved. Answerable questions only.",
    "- **Recalled when saved:** accuracy on the questions whose answer was saved.",
    "",
    `Saving: ${Math.round(saveTokens / questions.length).toLocaleString("en-GB")} tokens per question (${(saveTokens / 1e6).toFixed(1)}M in all, about US$${saveCost.toFixed(2)} at API prices, ${Math.round(saveMs / 60000)} agent-minutes); ` +
      `memory kept: ${words.length ? Math.round(words.reduce((a, b) => a + b, 0) / words.length) : "–"} words per question on average.`,
    `Answering: ${ans.length ? Math.round(recallTokens / ans.length).toLocaleString("en-GB") : "–"} tokens per question (about US$${recallCost.toFixed(2)} in all), ` +
      `${ans.length ? Math.round(ans.reduce((s, a) => s + a.ms, 0) / ans.length / 100) / 10 : "–"} s per question.`,
    "",
  ].join("\n");
  fs.writeFileSync(resultFile.replace(/\.json$/, ".md"), md);
  console.log("\n" + md);
}

// ------------------------------------------------------------------ run
const concurrency = Number(opt.concurrency);
try {
  if (steps.includes("save") || steps.includes("recall")) {
    const existing = system === "firefly" ? await startFirefly() : new Set();
    if (steps.includes("save")) {
      const todo = questions.filter((q) => { const st = readState(q); return !st.done || st.batches.some((b) => b.error); });
      log(`saving: ${todo.length} of ${questions.length} questions left`);
      await pool(todo, concurrency, (q) => saveOne(q, existing));
    }
    if (steps.includes("recall")) {
      log(`answering ${questions.length} questions`);
      await pool(questions, concurrency, recallOne);
    }
  }
  if (steps.includes("grade")) {
    log(`marking`);
    await pool(questions, concurrency, gradeOne);
  }
} catch (e) {
  if (!(e instanceof LimitError)) throw e;
  log(`stopped, usage limit reached: ${e.message}. Run the same command again once it resets.`);
  process.exitCode = 2;
} finally {
  if (server) await server.close?.();
  results.finished = new Date().toISOString();
  saveResults();
}
report();
process.exit(process.exitCode ?? 0);
